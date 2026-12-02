//! Official release catalogue. Only versions supported by our vanilla launcher are offered.
use std::{collections::HashSet, io::Read, sync::mpsc, thread, time::Duration};

const MANIFEST_URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const MAX_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug)]
pub struct Catalogue {
    pub latest: String,
    pub releases: Vec<String>,
}

fn parse(bytes: &[u8]) -> Result<Catalogue, String> {
    let value: serde_json::Value = serde_json::from_slice(bytes).map_err(|e| format!("Некорректный список версий: {e}"))?;
    let entries = value.get("versions").and_then(|v| v.as_array()).ok_or("В ответе Mojang нет списка версий")?;
    let mut seen = HashSet::new();
    let releases: Vec<String> = entries.iter().filter(|v| v.get("type").and_then(|v| v.as_str()) == Some("release"))
        .filter_map(|v| v.get("id").and_then(|v| v.as_str()))
        .filter(|id| crate::launch::valid_version(id) && seen.insert((*id).to_owned()))
        .map(str::to_owned).collect();
    if releases.is_empty() { return Err("Mojang не вернул поддерживаемых релизов".into()); }
    let latest = value.pointer("/latest/release").and_then(|v| v.as_str())
        .filter(|id| releases.iter().any(|v| v == id)).unwrap_or(&releases[0]).to_owned();
    Ok(Catalogue { latest, releases })
}

fn fetch(url: &str) -> Result<Catalogue, String> {
    let client = reqwest::blocking::Client::builder().user_agent("AlternateLauncher-Native/0.1")
        .connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::limited(3)).build().map_err(|e| format!("HTTP: {e}"))?;
    let response = client.get(url).send().and_then(|r| r.error_for_status()).map_err(|e| format!("Не удалось загрузить список Mojang: {e}"))?;
    if response.content_length().is_some_and(|n| n > MAX_BYTES) { return Err("Список версий слишком велик".into()); }
    let mut bytes = Vec::new();
    response.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(|e| format!("Ошибка чтения списка: {e}"))?;
    if bytes.len() as u64 > MAX_BYTES { return Err("Список версий слишком велик".into()); }
    parse(&bytes)
}

pub fn refresh() -> Result<mpsc::Receiver<Result<Catalogue, String>>, String> {
    let (tx, rx) = mpsc::channel();
    thread::Builder::new().name("version-catalogue".into()).spawn(move || {
        let result = std::panic::catch_unwind(|| fetch(MANIFEST_URL)).unwrap_or_else(|_| Err("Ошибка потока загрузки списка версий".into()));
        let _ = tx.send(result);
    }).map_err(|e| format!("Не удалось загрузить список: {e}"))?;
    Ok(rx)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn catalogue_filters_unsupported_and_duplicate_versions() {
        let c = parse(br#"{"latest":{"release":"1.21.1"},"versions":[{"id":"1.21.1","type":"release"},{"id":"1.21.1","type":"release"},{"id":"24w10a","type":"snapshot"},{"id":"1.12.2","type":"release"},{"id":"../oops","type":"release"},{"id":"1.20.4","type":"release"}]}"#).unwrap();
        assert_eq!(c.latest, "1.21.1");
        assert_eq!(c.releases, ["1.21.1", "1.20.4"]);
        assert!(parse(br#"{"versions":[]}"#).is_err());
    }
    #[test]
    fn fetch_handles_http_and_json_without_external_network() {
        use std::{io::{Read, Write}, net::TcpListener};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut input = [0; 4096]; let _ = s.read(&mut input);
            let body = r#"{"latest":{"release":"1.20.4"},"versions":[{"id":"1.20.4","type":"release"}]}"#;
            write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
        });
        let result = fetch(&format!("http://{address}/manifest")).unwrap();
        assert_eq!(result.latest, "1.20.4"); server.join().unwrap();
    }
}
