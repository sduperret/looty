//! Requêtes vers une adresse choisie par un utilisateur (CalDAV, Jupyter, IA, Moodle, push, e-mail).
//!
//! Vérifier l'adresse avant l'envoi ne suffit pas : le client HTTP résout le nom une seconde fois, et un DNS malveillant
//! peut alors répondre une adresse du réseau interne. Le contrôle est donc fait sur les adresses réellement utilisées.

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

use crate::caldav::is_private;

/// Résolution DNS qui refuse un nom menant au réseau interne, sauf si `allow_private` l'autorise.
struct PublicOnly {
    allow_private: fn() -> bool,
}

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        let private_ok = (self.allow_private)();
        Box::pin(async move {
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            if !private_ok && addrs.iter().any(|a| is_private(a.ip())) {
                return Err(Box::new(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "private address")) as _);
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

/// Client HTTP pour les adresses des utilisateurs. Derrière un proxy sortant (`HTTPS_PROXY`…), c'est lui qui résout les noms :
/// son adresse, souvent interne, ne doit pas être refusée.
pub(crate) fn client_builder(allow_private: fn() -> bool) -> reqwest::ClientBuilder {
    let proxied = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"].iter().any(|v| std::env::var_os(v).is_some_and(|p| !p.is_empty()));
    let builder = reqwest::Client::builder();
    if proxied {
        builder
    } else {
        builder.dns_resolver(Arc::new(PublicOnly { allow_private }))
    }
}

/// Redirections suivies (`max` au plus) sans quitter https ni viser une adresse interne écrite en chiffres
/// (un nom passe par `PublicOnly`).
pub(crate) fn redirects(max: usize, allow_private: fn() -> bool) -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() > max {
            return attempt.error("too many redirects");
        }
        if allow_private() || redirect_allowed(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("redirect refused")
        }
    })
}

fn redirect_allowed(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or_default().trim_start_matches('[').trim_end_matches(']');
    url.scheme() == "https" && !host.is_empty() && !host.parse::<IpAddr>().is_ok_and(is_private)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_name_of_the_internal_network_is_refused_when_connecting() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let url = format!("http://localhost:{port}/");
        let err = client_builder(|| false).no_proxy().build().unwrap().get(&url).send().await.unwrap_err();
        assert!(err.is_connect(), "{err:?}");
        let reached = tokio::spawn(async move { listener.accept().await.is_ok() });
        let _ = client_builder(|| true).no_proxy().timeout(std::time::Duration::from_secs(2)).build().unwrap().get(&url).send().await;
        reached.abort();
        assert!(reached.await.is_ok_and(|ok| ok), "allowed: the server is reached");
    }

    #[test]
    fn redirects_stay_public_and_encrypted() {
        let ok = |u: &str| redirect_allowed(&reqwest::Url::parse(u).unwrap());
        assert!(ok("https://moodle.example.org/login") && ok("https://8.8.8.8/"));
        for ko in ["http://moodle.example.org/", "https://127.0.0.1/", "https://169.254.169.254/latest", "https://[::1]/", "https://[::ffff:10.0.0.1]/"] {
            assert!(!ok(ko), "{ko}");
        }
    }
}
