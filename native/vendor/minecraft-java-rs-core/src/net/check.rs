use std::time::Duration;

/// Returns `true` if an outgoing HTTP connection can be established.
///
/// Makes a GET request to the official Mojang version manifest, rather than relying on Google connectivity.
/// Falls back to `false` on any error including timeout.
pub async fn check_internet() -> bool {
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };

    client
        .get("https://launchermeta.mojang.com/mc/game/version_manifest_v2.json")
        .send()
        .await
        .map(|response| response.status().is_success())
        .unwrap_or(false)
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn unreachable_host_returns_false() {
        // A syntactically valid but unreachable URL: should return false quickly.
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(200))
            .build()
            .unwrap();
        let result = client
            .get("http://192.0.2.1/generate_204") // TEST-NET-1, RFC 5737
            .send()
            .await;
        assert!(result.is_err());
    }
}
