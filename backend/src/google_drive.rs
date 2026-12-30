//! Fichiers choisis dans Google Drive (ADR 0033), par le sélecteur que Google ouvre dans sa propre fenêtre.
//!
//! Permission `drive.file` : Looty ne voit que les fichiers choisis. Le jeton d'accès, valable une heure, n'est pas
//! enregistré : le navigateur le garde chiffré, le temps d'insérer les liens ou les copies.

use axum::{
    extract::State,
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64URL;
use base64::Engine;
use chrono::{DateTime, Utc};
use dashmap::DashMap;
use futures::{stream, StreamExt, TryStreamExt};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;
use std::time::Duration;
use uuid::Uuid;

use crate::access::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::external_storage::{err, http, keep, read_text, within, Destination, ANSWER_TIMEOUT, DOWNLOAD_TIMEOUT};
use crate::state::AppState;
use crate::upload::MAX_FILE;

const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const FIELDS: &str = "id,name,mimeType,size,modifiedTime,webViewLink";
const CHOICE_MINUTES: i64 = 60;
/// Durée de validité d'un code chez Google.
const RETURN_MINUTES: i64 = 10;
const MAX_PICKED: usize = 50;

pub fn routes() -> Router<AppState> {
    Router::new().route("/start", post(start)).route("/return", post(returned)).route("/files", post(files)).route("/import", post(import))
}

pub fn admin_routes() -> Router<AppState> {
    Router::new().route("/", get(admin_status))
}

#[cfg(test)]
thread_local! {
    pub(crate) static TEST_BASE: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

fn api(path: &str) -> String {
    #[cfg(test)]
    if let Some(b) = TEST_BASE.with(|b| b.borrow().clone()) {
        return format!("{b}{path}");
    }
    match path {
        "/token" => "https://oauth2.googleapis.com/token".into(),
        _ => format!("https://www.googleapis.com{path}"),
    }
}

struct Client {
    id: String,
    secret: String,
}

/// Identifiant et secret du client, chacun absent s'il est vide.
fn settings() -> (Option<String>, Option<String>) {
    let set = |v: Result<String, std::env::VarError>| v.ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    (set(std::env::var("GOOGLE_DRIVE_CLIENT_ID")), set(std::env::var("GOOGLE_DRIVE_CLIENT_SECRET")))
}

fn client() -> Option<Client> {
    let (id, secret) = settings();
    Some(Client { id: id?, secret: secret? })
}

pub(crate) fn enabled() -> bool {
    client().is_some()
}

fn redirect_uri(base_url: &str) -> String {
    format!("{}/google-drive", base_url.trim_end_matches('/'))
}

// ---------------------------------------------------------------------------
// Réglage par l'administrateur
// ---------------------------------------------------------------------------

/// État du réglage, pour l'administration et le diagnostic : code du message et détail technique.
pub(crate) async fn diagnose(base_url: &str) -> (&'static str, String) {
    let (id, secret) = settings();
    diagnose_client(id, secret, &redirect_uri(base_url)).await
}

async fn diagnose_client(id: Option<String>, secret: Option<String>, redirect: &str) -> (&'static str, String) {
    let (id, secret) = match (id, secret) {
        (None, None) => return ("google_drive_off", String::new()),
        (None, _) => return ("google_drive_half", "GOOGLE_DRIVE_CLIENT_ID".into()),
        (_, None) => return ("google_drive_half", "GOOGLE_DRIVE_CLIENT_SECRET".into()),
        (Some(id), Some(secret)) => (id, secret),
    };
    // Google vérifie le client avant le code : avec un faux code, `invalid_grant` veut dire que le client est accepté.
    let form = [("grant_type", "authorization_code"), ("code", "looty-check"), ("client_id", &id), ("client_secret", &secret), ("redirect_uri", redirect)];
    let answer = within(Duration::from_secs(10), async { read_text(http().post(api("/token")).form(&form).send().await.map_err(|_| err("unreachable"))?).await }).await;
    let reason = answer.ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["error"].as_str().map(String::from));
    match reason.as_deref() {
        Some("invalid_grant") => ("google_drive_ok", redirect.into()),
        Some("invalid_client" | "unauthorized_client" | "deleted_client" | "disabled_client") => ("google_drive_refused", reason.unwrap_or_default()),
        _ => ("google_drive_unreachable", reason.unwrap_or_default()),
    }
}

async fn admin_status(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    crate::admin::require_super_admin(&user)?;
    let (code, detail) = diagnose(&state.base_url).await;
    Ok(Json(json!({ "code": code, "detail": detail, "redirect_uri": redirect_uri(&state.base_url) })))
}

/// Donnée confiée au navigateur, lisible par le serveur seul.
fn seal(value: &impl Serialize) -> ApiResult<String> {
    Ok(crate::crypto::encrypt(&serde_json::to_string(value).map_err(|e| ApiError::Internal(e.to_string()))?))
}

fn unseal<T: serde::de::DeserializeOwned>(sealed: &str) -> ApiResult<T> {
    crate::crypto::decrypt(sealed).and_then(|t| serde_json::from_str(&t).ok()).ok_or_else(|| err("google_expired"))
}

fn random_token() -> String {
    B64URL.encode(rand::random::<[u8; 32]>())
}

// ---------------------------------------------------------------------------
// Choix dans la fenêtre de Google
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize)]
struct Flow {
    user: Uuid,
    state: String,
    verifier: String,
    expires: i64,
}

async fn start(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let client = client().ok_or_else(|| err("google_off"))?;
    let flow = Flow { user: user.id, state: random_token(), verifier: random_token(), expires: Utc::now().timestamp() + CHOICE_MINUTES * 60 };
    let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth").map_err(|e| ApiError::Internal(e.to_string()))?;
    url.query_pairs_mut().extend_pairs([
        ("client_id", client.id.as_str()),
        ("redirect_uri", &redirect_uri(&state.base_url)),
        ("response_type", "code"),
        ("scope", SCOPE),
        ("access_type", "online"),
        ("prompt", "consent"),
        ("trigger_onepick", "true"),
        ("allow_multiple", "true"),
        ("state", &flow.state),
        ("code_challenge", &B64URL.encode(Sha256::digest(flow.verifier.as_bytes()))),
        ("code_challenge_method", "S256"),
    ]);
    Ok(Json(json!({ "url": url.as_str(), "flow": seal(&flow)? })))
}

/// Retour de Google, en attente de la fenêtre qui a lancé le choix.
struct Return {
    state: String,
    expires: i64,
    code: Option<String>,
    picked: Vec<String>,
}

/// Un seul retour par personne. Classer par personne empêche de recevoir les fichiers de quelqu'un à qui on aurait
/// envoyé une adresse de choix.
static RETURNS: LazyLock<DashMap<Uuid, Return>> = LazyLock::new(DashMap::new);

#[derive(Deserialize)]
struct ReturnReq {
    state: String,
    code: Option<String>,
    #[serde(default)]
    picked: Vec<String>,
}

async fn returned(user: AuthUser, Json(b): Json<ReturnReq>) -> ApiResult<StatusCode> {
    if b.state.len() > 64 || b.code.as_ref().is_some_and(|c| c.len() > 2048) || !b.picked.iter().all(|id| is_id(id)) {
        return Err(err("unexpected"));
    }
    if b.picked.len() > MAX_PICKED {
        return Err(err("google_too_many"));
    }
    let now = Utc::now().timestamp();
    RETURNS.retain(|_, r| r.expires > now);
    RETURNS.insert(user.id, Return { state: b.state, expires: now + RETURN_MINUTES * 60, code: b.code, picked: b.picked });
    Ok(StatusCode::NO_CONTENT)
}

fn is_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

// ---------------------------------------------------------------------------
// Fichiers choisis
// ---------------------------------------------------------------------------

/// Accès aux fichiers choisis, confié chiffré au navigateur.
#[derive(Serialize, Deserialize)]
struct Grant {
    user: Uuid,
    token: String,
    expires: i64,
}

#[derive(Deserialize)]
struct Token {
    access_token: String,
    expires_in: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DriveFile {
    id: String,
    name: String,
    mime_type: String,
    /// Absent pour les documents Google.
    size: Option<String>,
    modified_time: Option<DateTime<Utc>>,
    web_view_link: Option<String>,
}

/// Comment copier un fichier dans Looty.
#[derive(Debug, PartialEq)]
enum Copy {
    AsIs,
    /// Un document Google n'a pas de contenu à télécharger : type et extension de sa conversion.
    Convert(&'static str, &'static str),
    No,
}

fn copy_of(mime: &str) -> Copy {
    match mime.strip_prefix("application/vnd.google-apps.") {
        None => Copy::AsIs,
        Some("document" | "presentation" | "drawing") => Copy::Convert("application/pdf", "pdf"),
        Some("spreadsheet") => Copy::Convert("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"),
        Some(_) => Copy::No,
    }
}

impl DriveFile {
    fn bytes(&self) -> Option<i64> {
        self.size.as_ref().and_then(|s| s.parse().ok())
    }

    fn dto(&self) -> Value {
        let link = self.web_view_link.as_ref().filter(|l| l.starts_with("https://")).cloned().unwrap_or_else(|| format!("https://drive.google.com/open?id={}", self.id));
        let (copyable, converted) = match copy_of(&self.mime_type) {
            Copy::AsIs => (true, None),
            Copy::Convert(_, ext) => (true, Some(ext)),
            Copy::No => (false, None),
        };
        json!({ "id": self.id, "name": self.name, "size": self.bytes(), "modified": self.modified_time, "link": link, "copyable": copyable, "converted": converted })
    }
}

async fn ask(req: reqwest::RequestBuilder) -> ApiResult<reqwest::Response> {
    let resp = req.send().await.map_err(|_| err("unreachable"))?;
    match resp.status().as_u16() {
        200 => Ok(resp),
        401 => Err(err("google_expired")),
        403 => Err(err("forbidden")),
        404 => Err(err("not_found")),
        429 => Err(err("busy")),
        status => {
            tracing::warn!("google drive: answer {status}");
            Err(err("unexpected"))
        }
    }
}

async fn details(token: &str, id: &str) -> ApiResult<DriveFile> {
    let req = http().get(api(&format!("/drive/v3/files/{id}"))).query(&[("fields", FIELDS), ("supportsAllDrives", "true")]).bearer_auth(token);
    let text = within(ANSWER_TIMEOUT, async { read_text(ask(req).await?).await }).await?;
    serde_json::from_str(&text).map_err(|_| err("unexpected"))
}

async fn exchange(state: &AppState, client: &Client, code: &str, verifier: &str) -> ApiResult<Token> {
    let redirect = redirect_uri(&state.base_url);
    let form = [("grant_type", "authorization_code"), ("code", code), ("client_id", &client.id), ("client_secret", &client.secret), ("redirect_uri", &redirect), ("code_verifier", verifier)];
    let text = within(ANSWER_TIMEOUT, async {
        let resp = http().post(api("/token")).form(&form).send().await.map_err(|_| err("unreachable"))?;
        let status = resp.status();
        let text = read_text(resp).await?;
        if !status.is_success() {
            // `invalid_client`, `redirect_uri_mismatch`… : utile à l'administrateur, sans rien de secret.
            let reason = serde_json::from_str::<Value>(&text).ok().and_then(|v| v["error"].as_str().map(String::from)).unwrap_or_default();
            tracing::warn!("google drive: token refused ({status}, {reason})");
            return Err(err("google_refused"));
        }
        Ok(text)
    })
    .await?;
    serde_json::from_str(&text).map_err(|_| err("unexpected"))
}

#[derive(Deserialize)]
struct FilesReq {
    flow: String,
}

/// `files: null` tant que la personne n'a pas fini ; liste vide si elle a renoncé.
async fn files(State(state): State<AppState>, user: AuthUser, Json(b): Json<FilesReq>) -> ApiResult<Json<Value>> {
    let client = client().ok_or_else(|| err("google_off"))?;
    let flow: Flow = unseal(&b.flow)?;
    let now = Utc::now().timestamp();
    if flow.user != user.id || flow.expires < now {
        return Err(err("google_expired"));
    }
    let Some((_, back)) = RETURNS.remove_if(&user.id, |_, r| r.state == flow.state && r.expires > now) else {
        return Ok(Json(json!({ "files": null })));
    };
    let Some(code) = back.code.filter(|_| !back.picked.is_empty()) else {
        return Ok(Json(json!({ "files": [] })));
    };
    let token = exchange(&state, &client, &code, &flow.verifier).await?;
    let files: Vec<DriveFile> = stream::iter(back.picked).map(|id| { let token = &token.access_token; async move { details(token, &id).await } }).buffered(6).try_collect().await?;
    let grant = seal(&Grant { user: user.id, token: token.access_token, expires: now + token.expires_in })?;
    Ok(Json(json!({ "files": files.iter().map(DriveFile::dto).collect::<Vec<_>>(), "grant": grant })))
}

#[derive(Deserialize)]
struct ImportReq {
    grant: String,
    id: String,
    #[serde(flatten)]
    to: Destination,
}

async fn import(State(state): State<AppState>, user: AuthUser, Json(b): Json<ImportReq>) -> ApiResult<Json<Value>> {
    let place = b.to.check(&state, &user).await?;
    let grant: Grant = unseal(&b.grant)?;
    if grant.user != user.id || grant.expires < Utc::now().timestamp() {
        return Err(err("google_expired"));
    }
    if !is_id(&b.id) {
        return Err(err("not_found"));
    }
    let file = details(&grant.token, &b.id).await?;
    if file.bytes().is_some_and(|s| s > MAX_FILE as i64) {
        return Err(err("too_large"));
    }
    let base = api(&format!("/drive/v3/files/{}", b.id));
    let (name, req, converted) = match copy_of(&file.mime_type) {
        Copy::AsIs => (file.name, http().get(base).query(&[("alt", "media"), ("supportsAllDrives", "true")]), false),
        Copy::Convert(mime, ext) => (format!("{}.{ext}", file.name), http().get(format!("{base}/export")).query(&[("mimeType", mime)]), true),
        Copy::No => return Err(err("google_link_only")),
    };
    let saved = within(DOWNLOAD_TIMEOUT, async {
        let resp = ask(req.bearer_auth(&grant.token)).await.map_err(|e| match e {
            // Google ne convertit pas au-delà de 10 Mo.
            ApiError::BadRequest(m) if converted && m == "ext_storage_forbidden" => err("google_link_only"),
            e => e,
        })?;
        crate::external_storage::download(&name, resp).await
    })
    .await?;
    keep(&state, &user, place, saved).await
}

#[cfg(test)]
#[path = "google_drive_tests.rs"]
mod tests;
