//! Adresses que des services extérieurs appellent : webhooks reçus et MCP (ADR 0032).

use axum::{routing::post, Router};

use crate::state::AppState;

pub const GITHUB: &str = "/api/hooks/github";
pub const MCP: &str = "/api/mcp";

pub fn routes() -> Router<AppState> {
    Router::new().route("/github", post(crate::github::webhook)).nest("/board", crate::board_hooks::public_routes())
}

/// Valeur de `INTEGRATIONS_BASE_URL` ; vide compte comme absente.
pub fn configured() -> Option<String> {
    std::env::var("INTEGRATIONS_BASE_URL").ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

/// Adresse sans chemin, en http ou https. L'analyseur d'URL répare ce qu'on affiche tel quel (`https:exemple.org`).
pub fn valid(url: &str) -> bool {
    let written = url.split_once("://").is_some_and(|(_, host)| !host.trim_end_matches('/').contains(['/', '\\']) && !url.contains(char::is_whitespace));
    written && reqwest::Url::parse(url).is_ok_and(|u| {
        matches!(u.scheme(), "http" | "https") && u.host_str().is_some() && u.path() == "/" && u.query().is_none() && u.fragment().is_none() && u.username().is_empty() && u.password().is_none()
    })
}

/// Une valeur mal formée est ignorée ; le diagnostic la signale.
pub fn resolve(configured: Option<&str>, base_url: &str) -> String {
    configured.filter(|v| valid(v)).unwrap_or(base_url).trim_end_matches('/').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_separate_address_replaces_the_base_url_only_when_it_is_valid() {
        let base = "https://looty.example.org/";
        assert_eq!(resolve(None, base), "https://looty.example.org");
        assert_eq!(resolve(Some("https://hooks.example.org/"), base), "https://hooks.example.org");
        assert_eq!(resolve(Some("https://hooks.example.org:8443"), base), "https://hooks.example.org:8443");
        for bad in ["hooks.example.org", "https://hooks.example.org/looty", "ftp://hooks.example.org", "https://a:b@hooks.example.org", "https://hooks.example.org/?a=1", "https:hooks.example.org", "https:///hooks.example.org", "https:\\\\hooks.example.org", "https://hooks.example.org/.", "https://hooks.exa\nmple.org"] {
            assert_eq!(resolve(Some(bad), base), "https://looty.example.org", "{bad}");
        }
    }
}
