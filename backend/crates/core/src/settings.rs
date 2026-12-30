//! Réglages d'instance lus dans l'environnement au démarrage, gardés dans `AppState`.

/// Mode démo (`LOOTY_DEMO`).
pub fn demo_enabled() -> bool {
    std::env::var("LOOTY_DEMO").as_deref() == Ok("true")
}

fn env_i64(name: &str, default: i64) -> i64 {
    std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

/// Limites de la démo : copies simultanées, copies par adresse et par heure, taille des envois.
#[derive(Clone, Debug)]
pub struct DemoLimits {
    pub max_copies: i64,
    pub copies_per_ip_hour: i64,
    pub max_file_bytes: i64,
    pub max_copy_bytes: i64,
}

impl Default for DemoLimits {
    fn default() -> Self {
        DemoLimits { max_copies: 30, copies_per_ip_hour: 5, max_file_bytes: 2 * 1024 * 1024, max_copy_bytes: 20 * 1024 * 1024 }
    }
}

impl DemoLimits {
    /// `LOOTY_DEMO_MAX_COPIES`, `LOOTY_DEMO_COPIES_PER_IP_HOUR`, `LOOTY_DEMO_MAX_FILE_MB`, `LOOTY_DEMO_MAX_COPY_MB`.
    pub fn from_env() -> Self {
        let d = DemoLimits::default();
        let mb = |name: &str, default: i64| env_i64(name, default / (1024 * 1024)) * 1024 * 1024;
        DemoLimits {
            max_copies: env_i64("LOOTY_DEMO_MAX_COPIES", d.max_copies),
            copies_per_ip_hour: env_i64("LOOTY_DEMO_COPIES_PER_IP_HOUR", d.copies_per_ip_hour),
            max_file_bytes: mb("LOOTY_DEMO_MAX_FILE_MB", d.max_file_bytes),
            max_copy_bytes: mb("LOOTY_DEMO_MAX_COPY_MB", d.max_copy_bytes),
        }
    }
}

/// Comptes locaux (`LOOTY_LOCAL_ACCOUNTS`), jamais dans la démo.
pub fn local_accounts_enabled() -> bool {
    !demo_enabled() && std::env::var("LOOTY_LOCAL_ACCOUNTS").is_ok_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
}

/// Inscription ouverte (`LOOTY_LOCAL_SIGNUP=open`).
pub fn local_signup_open() -> bool {
    std::env::var("LOOTY_LOCAL_SIGNUP").is_ok_and(|v| v.trim().eq_ignore_ascii_case("open"))
}

/// Code à saisir pour créer le premier compte : aléatoire à chaque démarrage, lisible dans les journaux du serveur.
pub fn new_setup_code() -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let raw: [u8; 8] = rand::random();
    let c: String = raw.iter().map(|b| ALPHABET[*b as usize % ALPHABET.len()] as char).collect();
    format!("{}-{}", &c[..4], &c[4..])
}

/// Valeur de `INTEGRATIONS_BASE_URL` ; vide compte comme absente.
pub fn integrations_url() -> Option<String> {
    std::env::var("INTEGRATIONS_BASE_URL").ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

/// Adresse sans chemin, en http ou https. L'analyseur d'URL répare ce qu'on affiche tel quel (`https:exemple.org`).
pub fn valid_integrations_url(url: &str) -> bool {
    let written = url.split_once("://").is_some_and(|(_, host)| !host.trim_end_matches('/').contains(['/', '\\']) && !url.contains(char::is_whitespace));
    written && reqwest::Url::parse(url).is_ok_and(|u| {
        matches!(u.scheme(), "http" | "https") && u.host_str().is_some() && u.path() == "/" && u.query().is_none() && u.fragment().is_none() && u.username().is_empty() && u.password().is_none()
    })
}

/// Une valeur mal formée est ignorée ; le diagnostic la signale.
pub fn resolve_integrations_url(configured: Option<&str>, base_url: &str) -> String {
    configured.filter(|v| valid_integrations_url(v)).unwrap_or(base_url).trim_end_matches('/').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_separate_address_replaces_the_base_url_only_when_it_is_valid() {
        let base = "https://looty.example.org/";
        assert_eq!(resolve_integrations_url(None, base), "https://looty.example.org");
        assert_eq!(resolve_integrations_url(Some("https://hooks.example.org/"), base), "https://hooks.example.org");
        assert_eq!(resolve_integrations_url(Some("https://hooks.example.org:8443"), base), "https://hooks.example.org:8443");
        for bad in ["hooks.example.org", "https://hooks.example.org/looty", "ftp://hooks.example.org", "https://a:b@hooks.example.org", "https://hooks.example.org/?a=1", "https:hooks.example.org", "https:///hooks.example.org", "https:\\\\hooks.example.org", "https://hooks.example.org/.", "https://hooks.exa\nmple.org"] {
            assert_eq!(resolve_integrations_url(Some(bad), base), "https://looty.example.org", "{bad}");
        }
    }
}
