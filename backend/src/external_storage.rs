//! Stockages externes (GLOSSARY, ADR 0033) : chaque personne connecte son propre compte de fichiers en WebDAV
//! (Nextcloud, OpenCloud, ownCloud, Seafile…), le parcourt, puis en tire un lien ou une copie dans Looty.
//! Google Drive, sans compte à connecter, est dans `google_drive.rs`.
//!
//! Personne d'autre ne lit ce compte : toutes les routes filtrent sur la personne connectée.

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{delete, get, post},
    Json, Router,
};
use chrono::{DateTime, Utc};
use reqwest::{header, Method, Response, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

use crate::access::AuthUser;
use crate::caldav::{check_url_as, parse_multistatus, MsResponse};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;
use crate::text::percent_decode;
use crate::upload::{SavedFile, UploadCtx, UploadResponse, MAX_FILE};

const MAX_ACCOUNTS: i64 = 10;
/// Éléments renvoyés pour un dossier.
const MAX_ITEMS: usize = 2000;
const MAX_ANSWER: usize = 16 * 1024 * 1024;
pub(crate) const ANSWER_TIMEOUT: Duration = Duration::from_secs(30);
pub(crate) const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);
/// Durée pendant laquelle Nextcloud garde une demande de connexion.
const FLOW_MINUTES: i64 = 20;
const PROPS: &str = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:current-user-principal/><oc:fileid/><oc:privatelink/></d:prop></d:propfind>"#;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(list_accounts))
        .route("/webdav", post(connect_webdav))
        .route("/nextcloud/start", post(nextcloud_start))
        .route("/nextcloud/poll", post(nextcloud_poll))
        .nest("/google", crate::google_drive::routes())
        .route("/{id}", delete(disconnect))
        .route("/{id}/files", get(list_files))
        .route("/{id}/import", post(import))
}

pub(crate) fn err(code: &str) -> ApiError {
    ApiError::BadRequest(format!("ext_storage_{code}"))
}

// ---------------------------------------------------------------------------
// Requêtes
// ---------------------------------------------------------------------------

fn allow_private() -> bool {
    std::env::var("STORAGE_ALLOW_PRIVATE").as_deref() == Ok("true")
}

async fn check(raw: &str) -> ApiResult<Url> {
    check_url_as(raw, allow_private(), "ext_storage").await
}

pub(crate) fn http() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| {
        crate::net_guard::client_builder(allow_private)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(8))
            .read_timeout(Duration::from_secs(30))
            // Nextcloud donne ce nom au mot de passe d'application.
            .user_agent("Looty")
            .build()
            .expect("http client")
    })
}

struct Login {
    user: String,
    pass: String,
}

/// Le mot de passe ne suit une redirection que sur le même serveur.
fn same_server(from: &Url, to: &Url) -> bool {
    from.host_str() == to.host_str()
        && (from.scheme() == to.scheme() && from.port_or_known_default() == to.port_or_known_default() || from.scheme() == "http" && to.scheme() == "https")
}

async fn send(method: &str, url: &Url, login: Option<&Login>, depth: Option<&str>, body: Option<(&'static str, String)>) -> ApiResult<Response> {
    let method = Method::from_bytes(method.as_bytes()).map_err(|e| ApiError::Internal(e.to_string()))?;
    let mut target = url.clone();
    for _ in 0..4 {
        let mut req = http().request(method.clone(), target.clone()).header("OCS-APIRequest", "true");
        if let Some(l) = login {
            req = req.basic_auth(&l.user, Some(&l.pass));
        }
        if let Some(d) = depth {
            req = req.header("Depth", d);
        }
        if let Some((kind, text)) = &body {
            req = req.header(header::CONTENT_TYPE, *kind).body(text.clone());
        }
        let resp = req.send().await.map_err(|_| err("unreachable"))?;
        let location = resp.headers().get(header::LOCATION).and_then(|l| l.to_str().ok());
        if let (true, Some(location)) = (resp.status().is_redirection(), location) {
            let next = target.join(location).map_err(|_| err("redirected"))?;
            if !same_server(&target, &next) {
                return Err(err("redirected"));
            }
            target = check(next.as_str()).await?;
            continue;
        }
        return match resp.status().as_u16() {
            401 => Err(err("auth_failed")),
            403 => Err(err("forbidden")),
            429 => Err(err("busy")),
            _ => Ok(resp),
        };
    }
    Err(err("redirected"))
}

pub(crate) async fn within<T>(limit: Duration, work: impl Future<Output = ApiResult<T>>) -> ApiResult<T> {
    tokio::time::timeout(limit, work).await.unwrap_or_else(|_| Err(err("unreachable")))
}

pub(crate) async fn read_text(mut resp: Response) -> ApiResult<String> {
    let mut out = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|_| err("unreachable"))? {
        if out.len() + chunk.len() > MAX_ANSWER {
            return Err(err("folder_too_large"));
        }
        out.extend_from_slice(&chunk);
    }
    String::from_utf8(out).map_err(|_| err("unexpected"))
}

async fn propfind(url: &Url, login: &Login, depth: &str) -> ApiResult<Vec<MsResponse>> {
    within(ANSWER_TIMEOUT, async {
        let resp = send("PROPFIND", url, Some(login), Some(depth), Some(("application/xml; charset=utf-8", PROPS.into()))).await?;
        match resp.status().as_u16() {
            207 => parse_multistatus(&read_text(resp).await?).map_err(|_| err("unexpected")),
            404 => Err(err("not_found")),
            _ => Err(err("unexpected")),
        }
    })
    .await
}

// ---------------------------------------------------------------------------
// Fichiers
// ---------------------------------------------------------------------------

#[derive(Serialize, Debug)]
struct Item {
    name: String,
    /// Depuis la racine du compte, sans barre au début.
    path: String,
    is_dir: bool,
    size: Option<i64>,
    modified: Option<DateTime<Utc>>,
    /// Page web du fichier ; à défaut, son adresse WebDAV.
    link: String,
}

fn segments(path: &str) -> ApiResult<Vec<&str>> {
    let out: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    if path.len() > 4096 || out.iter().any(|s| matches!(*s, "." | "..")) {
        return Err(err("not_found"));
    }
    Ok(out)
}

fn url_of(root: &Url, segments: &[&str], dir: bool) -> ApiResult<Url> {
    let mut url = root.clone();
    {
        let mut path = url.path_segments_mut().map_err(|_| err("invalid_url"))?;
        path.pop_if_empty().extend(segments);
        if dir {
            path.push("");
        }
    }
    Ok(url)
}

/// Adresse du serveur Nextcloud ou ownCloud, sans la partie WebDAV.
fn server_of(root: &Url) -> Option<&str> {
    root.as_str().split_once("/remote.php/").map(|(server, _)| server)
}

/// Une adresse WebDAV ne s'ouvre pas bien dans un navigateur : les serveurs de la famille ownCloud ont une page par fichier.
fn web_link(root: &Url, file: &Url, props: &HashMap<String, String>) -> String {
    if let Some(link) = props.get("privatelink").and_then(|l| Url::parse(l).ok()).filter(|l| matches!(l.scheme(), "http" | "https")) {
        return link.into();
    }
    let id = props.get("fileid").filter(|i| !i.is_empty() && i.bytes().all(|b| b.is_ascii_digit()));
    match (server_of(root), id) {
        (Some(server), Some(id)) => format!("{server}/index.php/f/{id}"),
        _ => file.to_string(),
    }
}

/// Élément décrit par le serveur ; `None` pour la racine et ce qui n'est pas dans le compte.
fn item_of(root: &Url, r: &MsResponse) -> Option<Item> {
    let full = percent_decode(root.join(&r.href).ok()?.path());
    let base = percent_decode(root.path());
    let path = full.strip_prefix(base.trim_end_matches('/'))?.strip_prefix('/')?.trim_end_matches('/').to_string();
    let parts = segments(&path).ok()?;
    let name = parts.last()?.to_string();
    let is_dir = r.types.iter().any(|t| t == "collection");
    let link = web_link(root, &url_of(root, &parts, is_dir).ok()?, &r.props);
    Some(Item {
        name,
        is_dir,
        size: r.props.get("getcontentlength").and_then(|s| s.parse().ok()).filter(|_| !is_dir),
        modified: r.props.get("getlastmodified").and_then(|d| DateTime::parse_from_rfc2822(d).ok()).map(|d| d.with_timezone(&Utc)),
        link,
        path,
    })
}

/// Contenu direct d'un dossier : dossiers d'abord, puis par nom.
fn folder_items(root: &Url, folder: &str, answers: &[MsResponse]) -> Vec<Item> {
    let mut items: Vec<Item> = answers.iter().filter_map(|r| item_of(root, r)).filter(|i| i.path.rsplit_once('/').map_or("", |(parent, _)| parent) == folder).collect();
    items.sort_by_cached_key(|i| (!i.is_dir, crate::classes::fold(&i.name)));
    items
}

// ---------------------------------------------------------------------------
// Comptes
// ---------------------------------------------------------------------------

#[derive(Serialize, sqlx::FromRow)]
struct AccountDto {
    id: Uuid,
    kind: String,
    name: String,
    /// Dossier WebDAV du compte : préremplit la reconnexion et reconnaît les liens sans page web.
    url: String,
    username: String,
}

const DTO: &str = "id, kind, name, root_url AS url, username";

async fn list_accounts(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let sql = format!("SELECT {DTO} FROM external_storages WHERE user_id = $1 ORDER BY created_at");
    let accounts: Vec<AccountDto> = sqlx::query_as(sqlx::AssertSqlSafe(sql)).bind(user.id).fetch_all(&state.pool).await?;
    Ok(Json(json!({ "accounts": accounts, "google": crate::google_drive::enabled() })))
}

struct Account {
    kind: String,
    root: Url,
    login: Login,
}

async fn account_of(state: &AppState, user: &AuthUser, id: Uuid) -> ApiResult<Account> {
    let (kind, root, username, pass): (String, String, String, String) =
        sqlx::query_as("SELECT kind, root_url, username, password_enc FROM external_storages WHERE id = $1 AND user_id = $2").bind(id).bind(user.id).fetch_optional(&state.pool).await?.ok_or(ApiError::NotFound)?;
    let pass = crate::crypto::decrypt(&pass).ok_or_else(|| err("secret_unreadable"))?;
    Ok(Account { kind, root: Url::parse(&root).map_err(|_| err("invalid_url"))?, login: Login { user: username, pass } })
}

async fn require_room(state: &AppState, user: &AuthUser) -> ApiResult<()> {
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM external_storages WHERE user_id = $1").bind(user.id).fetch_one(&state.pool).await?;
    if count >= MAX_ACCOUNTS { Err(err("too_many")) } else { Ok(()) }
}

/// Reconnecter le même compte remplace son mot de passe.
async fn save_account(state: &AppState, user: &AuthUser, kind: &str, root: &Url, login: &Login) -> ApiResult<AccountDto> {
    let known: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM external_storages WHERE user_id = $1 AND root_url = $2 AND username = $3)").bind(user.id).bind(root.as_str()).bind(&login.user).fetch_one(&state.pool).await?;
    if !known {
        require_room(state, user).await?;
    }
    let sql = format!(
        "INSERT INTO external_storages (user_id, kind, name, root_url, username, password_enc) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, root_url, username) DO UPDATE SET kind = EXCLUDED.kind, password_enc = EXCLUDED.password_enc RETURNING {DTO}"
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(user.id)
        .bind(kind)
        .bind(root.host_str().unwrap_or_default())
        .bind(root.as_str())
        .bind(&login.user)
        .bind(crate::crypto::encrypt(&login.pass))
        .fetch_one(&state.pool)
        .await?)
}

/// Adresse saisie : https par défaut, sans paramètres.
fn typed_url(raw: &str) -> ApiResult<Url> {
    let raw = raw.trim();
    let full = if raw.contains("://") { raw.to_string() } else { format!("https://{raw}") };
    let mut url = Url::parse(&full).map_err(|_| err("invalid_url"))?;
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

/// Services connectés par une adresse WebDAV, un identifiant et un mot de passe.
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Service {
    OpenCloud,
    OwnCloud,
    Seafile,
    Other,
}

impl Service {
    fn kind(&self) -> &'static str {
        match self {
            Service::OpenCloud => "opencloud",
            Service::OwnCloud => "owncloud",
            Service::Seafile => "seafile",
            Service::Other => "other",
        }
    }
}

#[derive(Deserialize)]
struct WebdavReq {
    service: Service,
    url: String,
    username: String,
    password: String,
}

/// Emplacements habituels de WebDAV : ownCloud et OpenCloud, Seafile, puis les serveurs simples et les NAS.
const USUAL_FOLDERS: [&str; 4] = ["remote.php/webdav/", "seafdav/", "webdav/", "dav/"];

/// Dossier WebDAV à l'adresse donnée ou, si elle n'est que celle du serveur, à un emplacement habituel.
async fn find_webdav(typed: Url, login: &Login) -> ApiResult<Url> {
    let mut places = vec![typed.clone()];
    if typed.path() == "/" {
        places.extend(USUAL_FOLDERS.iter().filter_map(|f| typed.join(f).ok()));
    }
    for place in places {
        match propfind(&place, login, "0").await {
            Ok(answers) if answers.iter().any(|r| r.types.iter().any(|t| t == "collection")) => return Ok(place),
            Ok(_) => {}
            Err(ApiError::BadRequest(m)) if ["ext_storage_unexpected", "ext_storage_not_found", "ext_storage_forbidden"].contains(&m.as_str()) => {}
            Err(e) => return Err(e),
        }
    }
    Err(err("not_webdav"))
}

async fn connect_webdav(State(state): State<AppState>, user: AuthUser, Json(b): Json<WebdavReq>) -> ApiResult<Json<AccountDto>> {
    let mut root = typed_url(&b.url)?;
    if !root.path().ends_with('/') {
        root.set_path(&format!("{}/", root.path()));
    }
    let root = check(root.as_str()).await?;
    let login = Login { user: b.username.trim().to_string(), pass: b.password };
    if login.user.is_empty() || login.pass.is_empty() {
        return Err(err("auth_failed"));
    }
    let root = find_webdav(root, &login).await?;
    Ok(Json(save_account(&state, &user, b.service.kind(), &root, &login).await?))
}

async fn disconnect(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    // Un compte illisible (clé du serveur changée) doit rester supprimable.
    match account_of(&state, &user, id).await {
        Ok(a) if a.kind == "nextcloud" => revoke(&a.root, &a.login).await,
        Err(ApiError::NotFound) => return Err(ApiError::NotFound),
        _ => {}
    }
    sqlx::query("DELETE FROM external_storages WHERE id = $1 AND user_id = $2").bind(id).bind(user.id).execute(&state.pool).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------
// Nextcloud : Login Flow v2
// ---------------------------------------------------------------------------

/// Adresse du serveur, même copiée depuis une page ouverte (`/index.php/apps/files`, `/login`…).
fn nextcloud_server(raw: &str) -> ApiResult<String> {
    let mut url = typed_url(raw)?;
    let mut path = url.path().to_string();
    for page in ["/index.php", "/remote.php", "/apps/", "/login", "/settings/"] {
        if let Some(i) = path.find(page) {
            path.truncate(i);
        }
    }
    url.set_path(path.trim_end_matches('/'));
    Ok(url.as_str().trim_end_matches('/').to_string())
}

#[derive(Deserialize)]
struct FlowStart {
    poll: FlowPoll,
    login: String,
}

#[derive(Deserialize)]
struct FlowPoll {
    token: String,
    endpoint: String,
}

/// Demande en cours, rendue chiffrée au navigateur : rien à garder sur le serveur.
#[derive(Serialize, Deserialize)]
struct Flow {
    user: Uuid,
    endpoint: String,
    token: String,
    expires: i64,
}

#[derive(Deserialize)]
struct StartReq {
    server: String,
}

async fn nextcloud_start(State(state): State<AppState>, user: AuthUser, Json(b): Json<StartReq>) -> ApiResult<Json<Value>> {
    let server = nextcloud_server(&b.server)?;
    // Refuser avant l'accord dans Nextcloud, sauf pour reconnecter un compte de ce serveur.
    let known: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM external_storages WHERE user_id = $1 AND starts_with(root_url, $2))").bind(user.id).bind(format!("{server}/")).fetch_one(&state.pool).await?;
    if !known {
        require_room(&state, &user).await?;
    }
    let url = check(&format!("{server}/index.php/login/v2")).await?;
    let text = within(ANSWER_TIMEOUT, async {
        // Aucun identifiant n'est envoyé : un refus vient d'un autre service.
        let resp = send("POST", &url, None, None, None).await.map_err(|e| match e {
            ApiError::BadRequest(m) if m == "ext_storage_auth_failed" || m == "ext_storage_forbidden" => err("not_nextcloud"),
            e => e,
        })?;
        if !resp.status().is_success() {
            return Err(err("not_nextcloud"));
        }
        read_text(resp).await
    })
    .await?;
    let start: FlowStart = serde_json::from_str(&text).map_err(|_| err("not_nextcloud"))?;
    let endpoint = check(&start.poll.endpoint).await?;
    // Ouverte par le navigateur : jamais autre chose qu'une adresse web.
    let login = Url::parse(&start.login).ok().filter(|u| matches!(u.scheme(), "http" | "https")).ok_or_else(|| err("not_nextcloud"))?;
    let flow = Flow { user: user.id, endpoint: endpoint.into(), token: start.poll.token, expires: Utc::now().timestamp() + FLOW_MINUTES * 60 };
    let flow = crate::crypto::encrypt(&serde_json::to_string(&flow).map_err(|e| ApiError::Internal(e.to_string()))?);
    Ok(Json(json!({ "login": login.as_str(), "flow": flow })))
}

#[derive(Deserialize)]
struct PollReq {
    flow: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Granted {
    server: String,
    login_name: String,
    app_password: String,
}

async fn nextcloud_poll(State(state): State<AppState>, user: AuthUser, Json(b): Json<PollReq>) -> ApiResult<Json<Value>> {
    let flow: Flow = crate::crypto::decrypt(&b.flow).and_then(|f| serde_json::from_str(&f).ok()).ok_or_else(|| err("flow_expired"))?;
    if flow.user != user.id || flow.expires < Utc::now().timestamp() {
        return Err(err("flow_expired"));
    }
    let endpoint = check(&flow.endpoint).await?;
    let form = format!("token={}", crate::mailclient::pct(&flow.token));
    let text = within(ANSWER_TIMEOUT, async {
        let resp = send("POST", &endpoint, None, None, Some(("application/x-www-form-urlencoded", form))).await?;
        match resp.status().as_u16() {
            404 => Ok(None),
            200 => Ok(Some(read_text(resp).await?)),
            _ => Err(err("unexpected")),
        }
    })
    .await?;
    let Some(text) = text else { return Ok(Json(json!({ "account": null }))) };
    let granted: Granted = serde_json::from_str(&text).map_err(|_| err("unexpected"))?;
    let login = Login { user: granted.login_name, pass: granted.app_password };
    let dav = check(&format!("{}/remote.php/dav/", granted.server.trim_end_matches('/'))).await?;
    let saved = async {
        let root = nextcloud_root(&dav, &login).await?;
        let replaced: Option<String> = sqlx::query_scalar("SELECT password_enc FROM external_storages WHERE user_id = $1 AND root_url = $2 AND username = $3 AND kind = 'nextcloud'").bind(user.id).bind(root.as_str()).bind(&login.user).fetch_optional(&state.pool).await?;
        let account = save_account(&state, &user, "nextcloud", &root, &login).await?;
        if let Some(pass) = replaced.and_then(|p| crate::crypto::decrypt(&p)).filter(|p| *p != login.pass) {
            revoke(&dav, &Login { user: login.user.clone(), pass }).await;
        }
        Ok::<_, ApiError>(account)
    }
    .await;
    match saved {
        Ok(account) => Ok(Json(json!({ "account": account }))),
        Err(e) => {
            // Nextcloud ne donne ce mot de passe qu'une fois : non enregistré, il resterait valable sans servir.
            revoke(&dav, &login).await;
            Err(e)
        }
    }
}

/// Dossier des fichiers. Il porte l'identifiant de la personne, qui peut différer de ce qu'elle tape pour se connecter (e-mail).
async fn nextcloud_root(dav: &Url, login: &Login) -> ApiResult<Url> {
    let answers = propfind(dav, login, "0").await?;
    let principal = answers.iter().find_map(|r| r.hrefs.get("current-user-principal")?.first());
    let uid = principal.and_then(|p| percent_decode(p).trim_end_matches('/').rsplit('/').next().map(String::from)).filter(|u| !u.is_empty());
    let uid = uid.unwrap_or_else(|| login.user.clone());
    url_of(dav, &["files", &uid], true)
}

/// Supprime le mot de passe d'application sur Nextcloud, si possible.
async fn revoke(root: &Url, login: &Login) {
    let Some(url) = server_of(root).and_then(|s| Url::parse(&format!("{s}/ocs/v2.php/core/apppassword")).ok()) else { return };
    let done = within(Duration::from_secs(10), send("DELETE", &url, Some(login), None, None)).await;
    if !done.is_ok_and(|r| r.status().is_success()) {
        tracing::info!("external storage: app password not revoked on {}", url.host_str().unwrap_or_default());
    }
}

// ---------------------------------------------------------------------------
// Parcourir et importer
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct ListQuery {
    #[serde(default)]
    path: String,
}

async fn list_files(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Query(q): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let folder = segments(&q.path)?;
    let account = account_of(&state, &user, id).await?;
    let url = check(url_of(&account.root, &folder, true)?.as_str()).await?;
    let folder = folder.join("/");
    let mut items = folder_items(&account.root, &folder, &propfind(&url, &account.login, "1").await?);
    let truncated = items.len() > MAX_ITEMS;
    items.truncate(MAX_ITEMS);
    Ok(Json(json!({ "path": folder, "items": items, "truncated": truncated })))
}

/// Où va une copie : une tâche ; sinon la page ou l'espace, comme pour un envoi.
#[derive(Deserialize)]
pub(crate) struct Destination {
    task_id: Option<Uuid>,
    #[serde(flatten)]
    ctx: UploadCtx,
}

pub(crate) enum Place {
    Task(Uuid),
    Upload(crate::file_access::Binding),
}

impl Destination {
    /// À vérifier avant de contacter le stockage : la personne doit pouvoir déposer un fichier ici.
    pub(crate) async fn check(&self, state: &AppState, user: &AuthUser) -> ApiResult<Place> {
        let Some(task) = self.task_id else {
            return Ok(Place::Upload(crate::upload::binding_of(&state.pool, user, &self.ctx).await?));
        };
        crate::board::require_task_edit(&state.pool, user, task).await?;
        Ok(Place::Task(task))
    }
}

pub(crate) async fn keep(state: &AppState, user: &AuthUser, place: Place, saved: SavedFile) -> ApiResult<Json<Value>> {
    match place {
        Place::Task(task) => Ok(Json(json!(crate::board::attach_saved(state, user, task, saved).await?))),
        Place::Upload(binding) => {
            crate::file_access::register(&state.pool, saved.name(), user.id, "upload", binding).await?;
            Ok(Json(json!(UploadResponse { url: saved.url, name: saved.original_name, mime: saved.mime, size: saved.size })))
        }
    }
}

#[derive(Deserialize)]
struct ImportReq {
    path: String,
    #[serde(flatten)]
    to: Destination,
}

async fn import(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Json(b): Json<ImportReq>) -> ApiResult<Json<Value>> {
    let place = b.to.check(&state, &user).await?;
    let parts = segments(&b.path)?;
    let account = account_of(&state, &user, id).await?;
    let url = check(url_of(&account.root, &parts, false)?.as_str()).await?;
    // Le PROPFIND passe d'abord : une adresse qui ne parle pas WebDAV n'est jamais téléchargée.
    let path = parts.join("/");
    let item = propfind(&url, &account.login, "0").await?.iter().filter_map(|r| item_of(&account.root, r)).find(|i| i.path == path && !i.is_dir).ok_or_else(|| err("not_found"))?;
    if item.size.is_some_and(|s| s > MAX_FILE as i64) {
        return Err(err("too_large"));
    }
    let saved = within(DOWNLOAD_TIMEOUT, async {
        let resp = send("GET", &url, Some(&account.login), None, None).await?;
        match resp.status().as_u16() {
            200 => download(&item.name, resp).await,
            404 => Err(err("not_found")),
            _ => Err(err("unexpected")),
        }
    })
    .await?;
    keep(&state, &user, place, saved).await
}

/// Efface le fichier s'il n'a pas été reçu en entier, délai dépassé et requête abandonnée compris.
struct Partial(Option<String>);

impl Drop for Partial {
    fn drop(&mut self) {
        if let Some(path) = self.0.take() {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub(crate) async fn download(name: &str, mut resp: Response) -> ApiResult<SavedFile> {
    let internal = |e: std::io::Error| ApiError::Internal(e.to_string());
    let (mut file, mut saved) = crate::upload::create(name).await?;
    let mut partial = Partial(Some(saved.path.clone()));
    while let Some(chunk) = resp.chunk().await.map_err(|_| err("unreachable"))? {
        saved.size += chunk.len();
        // La taille annoncée peut être fausse ou absente.
        if saved.size > MAX_FILE {
            return Err(err("too_large"));
        }
        file.write_all(&chunk).await.map_err(internal)?;
    }
    if saved.size == 0 {
        return Err(ApiError::bad_request("empty_file"));
    }
    file.flush().await.map_err(internal)?;
    partial.0 = None;
    Ok(saved)
}

#[cfg(test)]
#[path = "external_storage_tests.rs"]
pub(crate) mod tests;
