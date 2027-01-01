//! Calls to the instance's HTTP API.

use std::time::Duration;

use serde_json::Value;
use ureq::tls::{RootCerts, TlsConfig};

use crate::config::Instance;
use crate::Res;

pub struct Api {
    agent: ureq::Agent,
    pub url: String,
    token: String,
}

impl Api {
    pub fn new(instance: &Instance) -> Api {
        // Marked deprecated for its lack of post-quantum algorithms; aws-lc would need a C toolchain on every target.
        #[allow(deprecated)]
        // Fails only if a provider is already installed, which is as good.
        let _ = rustls::crypto::ring::default_provider().install_default();
        // The system's certificates, so that an instance signed by a private authority works.
        let tls = TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build();
        let config = ureq::Agent::config_builder()
            .tls_config(tls)
            .timeout_global(Some(Duration::from_secs(60)))
            .timeout_connect(Some(Duration::from_secs(10)))
            .user_agent(concat!("looty-cli/", env!("CARGO_PKG_VERSION")))
            .http_status_as_error(false)
            .max_redirects(0)
            .max_redirects_will_error(false)
            .build();
        Api {
            agent: config.into(),
            url: instance.url.clone(),
            token: instance.token.clone(),
        }
    }

    /// Whether a Looty instance answers at this address, asked without the token.
    pub fn check(&self) -> Res<()> {
        let res = self.agent.get(format!("{}/api/auth/providers", self.url)).call();
        // This route is public: a refusal comes from another site, or from a sign-in page placed in front of the instance.
        let refused = res.as_ref().is_ok_and(|r| r.status().is_client_error());
        if !refused && self.read(res)?.is_array() {
            return Ok(());
        }
        Err(format!("{} does not answer like a Looty instance", self.url).into())
    }

    pub fn get(&self, path: &str) -> Res<Value> {
        self.query(path, &[])
    }

    pub fn query(&self, path: &str, query: &[(&str, &str)]) -> Res<Value> {
        let mut req = self.agent.get(format!("{}{path}", self.url));
        for (k, v) in query {
            req = req.query(k, v);
        }
        self.read(req.header("Authorization", self.bearer()).call())
    }

    pub fn post(&self, path: &str, body: &Value) -> Res<Value> {
        let req = self.agent.post(format!("{}{path}", self.url));
        self.read(req.header("Authorization", self.bearer()).send_json(body))
    }

    pub fn put(&self, path: &str, body: Option<&Value>) -> Res<Value> {
        let req = self.agent.put(format!("{}{path}", self.url)).header("Authorization", self.bearer());
        self.read(match body {
            Some(b) => req.send_json(b),
            None => req.send_empty(),
        })
    }

    fn bearer(&self) -> String {
        format!("Bearer {}", self.token)
    }

    fn read(&self, res: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Res<Value> {
        let mut res = res.map_err(|e| format!("cannot reach {}: {e}", self.url))?;
        let status = res.status().as_u16();
        if (300..400).contains(&status) {
            let to = res.headers().get("location").and_then(|l| l.to_str().ok()).unwrap_or("another address");
            return Err(format!("{} redirects to {to}; sign in with the final address", self.url).into());
        }
        let text = res
            .body_mut()
            .with_config()
            .limit(64 * 1024 * 1024)
            .read_to_string()
            .map_err(|e| format!("the answer of {} was cut short: {e}", self.url))?;
        let json: Option<Value> = serde_json::from_str(&text).ok();
        if (200..300).contains(&status) {
            return match json {
                Some(v) => Ok(v),
                None if text.is_empty() => Ok(Value::Null),
                None => Err(format!("{} does not answer like a Looty instance", self.url).into()),
            };
        }
        let code = json.as_ref().and_then(|v| v["error"].as_str()).unwrap_or("");
        Err(explain(status, code).into())
    }
}

fn explain(status: u16, code: &str) -> String {
    let login = format!("{} login", crate::program());
    match code {
        "token_expired" => return format!("this token has expired; create another one and run: {login}"),
        "token_read_only" => return format!("this token is read-only; create one that can write and run: {login}"),
        _ => {}
    }
    let known = match code {
        "token_workspace_scope" => "this token does not reach that workspace",
        "open_subtasks" => "complete its sub-tasks first",
        "page_has_more_than_text" => {
            "not written: this page holds images, embeds, colours or comments that Markdown would lose; use --append, or edit it in Looty"
        }
        "page_is_a_presentation" => "this page is a presentation: it has no text of its own",
        "page_is_a_portal" => "this page is a portal: it has no text of its own",
        "markdown_too_large" => "this text is too long for a page (500 kB at most)",
        c if c.starts_with("page_not_convertible") => "not written: this old page holds more than text; open it once in Looty, then try again",
        c if c.starts_with("page_changed_meanwhile") => "not written: someone changed the page at the same time; try again",
        _ => "",
    };
    if !known.is_empty() {
        return known.into();
    }
    match (status, code) {
        (401, _) => format!("the instance refuses this token (revoked?); run: {login}"),
        (403, _) => "you do not have the right to do this".into(),
        (404, _) => "not found, or not shared with you (is the instance up to date?)".into(),
        (429, _) => "too many requests; wait a moment".into(),
        (_, "") => format!("the instance answered with an error ({status})"),
        _ => format!("refused by the instance: {code}"),
    }
}
