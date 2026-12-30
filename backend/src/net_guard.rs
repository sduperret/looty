//! Requêtes vers une adresse choisie par un utilisateur (CalDAV, Jupyter, IA, Moodle, push, e-mail).
//!
//! Vérifier l'adresse avant l'envoi ne suffit pas : le client HTTP résout le nom une seconde fois, et un DNS malveillant
//! peut alors répondre une adresse du réseau interne. Le contrôle est donc fait sur les adresses réellement utilisées.

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

pub(crate) fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let o = v.octets();
            v.is_private() || v.is_loopback() || v.is_link_local() || v.is_multicast()
                || o[0] == 0 || o[0] >= 240 // « ce réseau », réservé et diffusion
                || o[0] == 100 && (o[1] & 0xC0) == 64 // CGNAT
                || o[0] == 192 && o[1] == 0 && o[2] == 0
                || o[0] == 198 && (o[1] & 0xFE) == 18 // bancs d'essai
        }
        IpAddr::V6(v) => {
            let s = v.segments();
            let embedded = |a: u16, b: u16| is_private(IpAddr::V4(std::net::Ipv4Addr::from((a as u32) << 16 | b as u32)));
            v.is_loopback() || v.is_unspecified() || v.is_multicast() || (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80
                // Adresse IPv4 dans une IPv6 : ::a.b.c.d, ::ffff:a.b.c.d, NAT64 (64:ff9b::/96) et 6to4 (2002::/16).
                || s[..5] == [0; 5] && (s[5] == 0 || s[5] == 0xffff) && embedded(s[6], s[7])
                || s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] && embedded(s[6], s[7])
                || s[0] == 0x2002 && embedded(s[1], s[2])
        }
    }
}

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
    fn internal_addresses_are_recognised() {
        for ko in ["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.17.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "0.1.2.3", "224.0.0.1", "255.255.255.255", "198.18.0.1",
            "::1", "::", "fd00::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::127.0.0.1", "64:ff9b::a00:1", "2002:7f00:1::"] {
            assert!(is_private(ko.parse().unwrap()), "{ko}");
        }
        for ok in ["8.8.8.8", "1.1.1.1", "192.0.2.1", "100.128.0.1", "2001:4860:4860::8888", "2606:4700:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808"] {
            assert!(!is_private(ok.parse().unwrap()), "{ok}");
        }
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
