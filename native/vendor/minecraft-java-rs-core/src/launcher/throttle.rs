//! Progress coalescing between the launcher internals and the caller's channel.
//!
//! Downloads report every file (thousands for assets) and the bundle check
//! every entry. A UI that renders each event (a WebView, an egui frame…) falls
//! behind, and since the caller's channel is bounded, a slow receiver used to
//! slow the download itself. The launcher now sends its events to an internal
//! channel drained by a task that forwards them to the caller, keeping only the
//! newest progress per kind and sending it at most once per interval.

use std::time::Duration;

use tokio::sync::mpsc::{self, Receiver, Sender};
use tokio::time::Instant;

use super::events::LaunchEvent;

/// Default for [`super::Launcher::with_progress_interval`].
pub const DEFAULT_PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

/// Internal buffer: the forwarder drains it right away, so producers almost
/// never wait on it.
const INTERNAL_BUFFER: usize = 1024;

/// Which stream of progress an event belongs to: newer values replace older
/// ones of the same key.
#[derive(Clone, PartialEq, Eq)]
enum Key {
    Progress(String),
    Check(String),
    Speed,
    Estimated,
}

impl Key {
    fn of(event: &LaunchEvent) -> Option<Self> {
        Some(match event {
            LaunchEvent::Progress { kind, .. } => Key::Progress(kind.clone()),
            LaunchEvent::Check { kind, .. } => Key::Check(kind.clone()),
            LaunchEvent::Speed(_) => Key::Speed,
            LaunchEvent::Estimated(_) => Key::Estimated,
            _ => return None,
        })
    }
}

/// A finished stage always goes out at once, so the caller sees 100 %.
fn is_complete(event: &LaunchEvent) -> bool {
    match event {
        LaunchEvent::Progress {
            downloaded, total, ..
        } => downloaded >= total,
        LaunchEvent::Check { current, total, .. } => current >= total,
        _ => false,
    }
}

struct Stream {
    key: Key,
    last_sent: Option<Instant>,
    pending: Option<LaunchEvent>,
}

/// Returns the sender the internals should use. With `interval: None` it is
/// `out` itself: every event goes through untouched.
pub(crate) fn throttled(
    out: Sender<LaunchEvent>,
    interval: Option<Duration>,
) -> Sender<LaunchEvent> {
    let Some(interval) = interval.filter(|interval| !interval.is_zero()) else {
        return out;
    };
    let (tx, rx) = mpsc::channel(INTERNAL_BUFFER);
    tokio::spawn(forward(rx, out, interval));
    tx
}

async fn forward(mut rx: Receiver<LaunchEvent>, out: Sender<LaunchEvent>, interval: Duration) {
    // In arrival order, so flushing keeps the original interleaving.
    let mut streams: Vec<Stream> = Vec::new();

    loop {
        let next_due = streams
            .iter()
            .filter(|stream| stream.pending.is_some())
            .filter_map(|stream| stream.last_sent.map(|at| at + interval))
            .min();

        let event = match next_due {
            Some(due) => tokio::select! {
                event = rx.recv() => event,
                _ = tokio::time::sleep_until(due) => {
                    if !flush(&mut streams, &out, Some(interval)).await {
                        return;
                    }
                    continue;
                }
            },
            None => rx.recv().await,
        };

        let Some(event) = event else {
            // Every internal sender is gone: deliver what's left and stop.
            flush(&mut streams, &out, None).await;
            return;
        };

        let Some(key) = Key::of(&event) else {
            // Not progress: earlier progress goes first, then the event.
            if !flush(&mut streams, &out, None).await || out.send(event).await.is_err() {
                return;
            }
            continue;
        };

        let now = Instant::now();
        let index = match streams.iter().position(|stream| stream.key == key) {
            Some(index) => index,
            None => {
                streams.push(Stream {
                    key,
                    last_sent: None,
                    pending: None,
                });
                streams.len() - 1
            }
        };
        let stream = &mut streams[index];
        let due = !matches!(stream.last_sent, Some(at) if now.duration_since(at) < interval);
        if due || is_complete(&event) {
            stream.pending = None;
            stream.last_sent = Some(now);
            if out.send(event).await.is_err() {
                return;
            }
        } else {
            stream.pending = Some(event);
        }
    }
}

/// Sends pending progress: all of it (`None`), or only what is due. Returns
/// `false` once the caller dropped its receiver.
async fn flush(
    streams: &mut [Stream],
    out: &Sender<LaunchEvent>,
    only_due: Option<Duration>,
) -> bool {
    let now = Instant::now();
    for stream in streams.iter_mut() {
        let due = match only_due {
            None => true,
            Some(interval) => {
                !matches!(stream.last_sent, Some(at) if now.duration_since(at) < interval)
            }
        };
        if !due {
            continue;
        }
        if let Some(event) = stream.pending.take() {
            stream.last_sent = Some(now);
            if out.send(event).await.is_err() {
                return false;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn progress(downloaded: u64, total: u64) -> LaunchEvent {
        LaunchEvent::Progress {
            downloaded,
            total,
            kind: "assets".into(),
        }
    }

    async fn collect(mut rx: Receiver<LaunchEvent>) -> Vec<LaunchEvent> {
        let mut events = Vec::new();
        while let Some(event) = rx.recv().await {
            events.push(event);
        }
        events
    }

    #[tokio::test]
    async fn coalesces_a_burst_and_keeps_the_final_value() {
        let (out, rx) = mpsc::channel(16);
        let tx = throttled(out, Some(Duration::from_millis(50)));
        for i in 1..=5_000 {
            tx.send(progress(i, 5_000)).await.unwrap();
        }
        drop(tx);
        let events = collect(rx).await;
        assert!(events.len() < 10, "{} events got through", events.len());
        assert!(matches!(
            events.last(),
            Some(LaunchEvent::Progress {
                downloaded: 5_000,
                total: 5_000,
                ..
            })
        ));
    }

    #[tokio::test]
    async fn flushes_progress_before_other_events() {
        let (out, rx) = mpsc::channel(16);
        let tx = throttled(out, Some(Duration::from_secs(60)));
        tx.send(progress(1, 10)).await.unwrap();
        tx.send(progress(5, 10)).await.unwrap();
        tx.send(LaunchEvent::Extract("natives.jar".into()))
            .await
            .unwrap();
        drop(tx);
        let events = collect(rx).await;
        assert!(matches!(
            events[0],
            LaunchEvent::Progress { downloaded: 1, .. }
        ));
        assert!(matches!(
            events[1],
            LaunchEvent::Progress { downloaded: 5, .. }
        ));
        assert!(matches!(events[2], LaunchEvent::Extract(_)));
        assert_eq!(events.len(), 3);
    }

    #[tokio::test]
    async fn sends_a_stalled_value_once_its_interval_passes() {
        let (out, mut rx) = mpsc::channel(16);
        let tx = throttled(out, Some(Duration::from_millis(30)));
        tx.send(progress(1, 10)).await.unwrap();
        tx.send(progress(2, 10)).await.unwrap();
        // No more events: the held value must still arrive, without closing.
        assert!(matches!(
            rx.recv().await,
            Some(LaunchEvent::Progress { downloaded: 1, .. })
        ));
        let held = tokio::time::timeout(Duration::from_secs(1), rx.recv()).await;
        assert!(matches!(
            held,
            Ok(Some(LaunchEvent::Progress { downloaded: 2, .. }))
        ));
        drop(tx);
    }

    #[tokio::test]
    async fn none_passes_every_event_through() {
        let (out, rx) = mpsc::channel(256);
        let tx = throttled(out, None);
        for i in 1..=100 {
            tx.send(progress(i, 100)).await.unwrap();
        }
        drop(tx);
        assert_eq!(collect(rx).await.len(), 100);
    }
}
