//! Webhooks entrants d'un tableau (GLOSSARY, ADR 0032) : une adresse secrète où un autre outil crée,
//! met à jour et termine ses propres tâches. Elle ne donne rien à lire.

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post, put},
    Json, Router,
};
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64URL;
use base64::Engine;
use chrono::{DateTime, NaiveDate, Utc};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use uuid::Uuid;

use crate::access::{board_workspace_for, hash_token, level, require_perm, AuthUser};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const MAX_BODY: usize = 64 * 1024;
const MAX_TITLE: usize = 255;
const MAX_DESCRIPTION: usize = 10_000;
const MAX_KEY: usize = 200;
const MAX_HOOKS: i64 = 20;
const PER_MINUTE: u32 = 60;
/// Compte à part, au-dessus de `MAX_OPEN` : une avalanche d'alertes ne doit pas faire refuser leur fin.
const DONE_PER_MINUTE: u32 = 600;
const TOO_MANY: &str = "too_many_messages";
/// Un outil mal réglé ne remplit pas le tableau sans fin.
const MAX_OPEN: i64 = 500;
const KEPT_MESSAGES: i64 = 20;

pub fn public_routes() -> Router<AppState> {
    Router::new().route("/{secret}", post(receive)).layer(DefaultBodyLimit::max(MAX_BODY))
}

pub fn board_routes() -> Router<AppState> {
    Router::new().route("/", get(list).post(create)).route("/{id}", put(update).delete(remove)).route("/{id}/secret", post(renew)).route("/{id}/messages", get(messages)).route("/{id}/test", post(test))
}

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------

#[derive(Serialize, sqlx::FromRow)]
struct Hook {
    id: Uuid,
    name: String,
    column_id: Option<Uuid>,
    created_at: DateTime<Utc>,
    last_received_at: Option<DateTime<Utc>>,
}

async fn manage(pool: &PgPool, user: &AuthUser, board: Uuid) -> ApiResult<()> {
    let ws = board_workspace_for(pool, user, board).await?;
    require_perm(pool, user, ws, |p| p.boards >= level::MANAGE).await?;
    Ok(())
}

async fn list(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>) -> ApiResult<Json<Vec<Hook>>> {
    manage(&state.pool, &user, board).await?;
    Ok(Json(sqlx::query_as("SELECT id, name, column_id, created_at, last_received_at FROM board_hooks WHERE board_id = $1 ORDER BY created_at").bind(board).fetch_all(&state.pool).await?))
}

#[derive(Deserialize)]
struct HookReq {
    name: String,
    column_id: Option<Uuid>,
}

async fn check(pool: &PgPool, board: Uuid, p: &HookReq) -> ApiResult<String> {
    let name = p.name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(ApiError::bad_request("invalid_name"));
    }
    if let Some(c) = p.column_id {
        let ok: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM board_columns WHERE id = $1 AND board_id = $2)").bind(c).bind(board).fetch_one(pool).await?;
        if !ok {
            return Err(ApiError::NotFound);
        }
    }
    Ok(name.to_string())
}

fn new_secret() -> String {
    B64URL.encode(rand::random::<[u8; 32]>())
}

fn address(state: &AppState, secret: &str) -> String {
    format!("{}/api/hooks/board/{secret}", state.integrations_url)
}

async fn create(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>, Json(p): Json<HookReq>) -> ApiResult<Json<Value>> {
    let pool = &state.pool;
    manage(pool, &user, board).await?;
    if !crate::extensions::is_on(pool, board, crate::extensions::WEBHOOK).await? {
        return Err(ApiError::bad_request("extension_off"));
    }
    let name = check(pool, board, &p).await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM board_hooks WHERE board_id = $1").bind(board).fetch_one(pool).await?;
    if count >= MAX_HOOKS {
        return Err(ApiError::bad_request("too_many_hooks"));
    }
    let secret = new_secret();
    let id: Uuid = sqlx::query_scalar("INSERT INTO board_hooks (board_id, name, column_id, secret_hash) VALUES ($1, $2, $3, $4) RETURNING id")
        .bind(board)
        .bind(name)
        .bind(p.column_id)
        .bind(hash_token(&secret))
        .fetch_one(pool)
        .await?;
    Ok(Json(json!({ "id": id, "url": address(&state, &secret) })))
}

fn found(n: u64) -> ApiResult<StatusCode> {
    if n == 0 { Err(ApiError::NotFound) } else { Ok(StatusCode::NO_CONTENT) }
}

async fn update(State(state): State<AppState>, user: AuthUser, Path((board, id)): Path<(Uuid, Uuid)>, Json(p): Json<HookReq>) -> ApiResult<StatusCode> {
    let pool = &state.pool;
    manage(pool, &user, board).await?;
    let name = check(pool, board, &p).await?;
    found(sqlx::query("UPDATE board_hooks SET name = $3, column_id = $4 WHERE id = $1 AND board_id = $2").bind(id).bind(board).bind(name).bind(p.column_id).execute(pool).await?.rows_affected())
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path((board, id)): Path<(Uuid, Uuid)>) -> ApiResult<StatusCode> {
    manage(&state.pool, &user, board).await?;
    found(sqlx::query("DELETE FROM board_hooks WHERE id = $1 AND board_id = $2").bind(id).bind(board).execute(&state.pool).await?.rows_affected())
}

async fn renew(State(state): State<AppState>, user: AuthUser, Path((board, id)): Path<(Uuid, Uuid)>) -> ApiResult<Json<Value>> {
    manage(&state.pool, &user, board).await?;
    let secret = new_secret();
    found(sqlx::query("UPDATE board_hooks SET secret_hash = $3 WHERE id = $1 AND board_id = $2").bind(id).bind(board).bind(hash_token(&secret)).execute(&state.pool).await?.rows_affected())?;
    Ok(Json(json!({ "id": id, "url": address(&state, &secret) })))
}

#[derive(Serialize, sqlx::FromRow)]
struct Received {
    status: String,
    reason: Option<String>,
    /// Absente si la tâche a été supprimée ou est devenue l'élément personnel de quelqu'un.
    task_id: Option<Uuid>,
    task_title: Option<String>,
    received_at: DateTime<Utc>,
}

async fn messages(State(state): State<AppState>, user: AuthUser, Path((board, id)): Path<(Uuid, Uuid)>) -> ApiResult<Json<Vec<Received>>> {
    manage(&state.pool, &user, board).await?;
    Ok(Json(
        sqlx::query_as(
            "SELECT m.status, m.reason, t.id AS task_id, t.title AS task_title, m.received_at
             FROM board_hook_messages m JOIN board_hooks h ON h.id = m.hook_id JOIN boards b ON b.id = h.board_id
             LEFT JOIN (tasks t JOIN board_columns c ON c.id = t.column_id) ON t.id = m.task_id AND c.board_id = h.board_id AND t.private_to IS NOT DISTINCT FROM b.private_to
             WHERE m.hook_id = $1 AND h.board_id = $2 ORDER BY m.id DESC LIMIT $3",
        )
        .bind(id)
        .bind(board)
        .bind(KEPT_MESSAGES)
        .fetch_all(&state.pool)
        .await?,
    ))
}

/// Webhooks d'où viennent les tâches d'un tableau.
pub(crate) async fn sources_of_board(pool: &PgPool, board: Uuid) -> ApiResult<Vec<(Uuid, String)>> {
    Ok(sqlx::query_as(
        "SELECT k.task_id, COALESCE(h.name, k.hook_name) FROM board_hook_tasks k LEFT JOIN board_hooks h ON h.id = k.hook_id
         JOIN tasks t ON t.id = k.task_id JOIN board_columns c ON c.id = t.column_id WHERE c.board_id = $1",
    )
    .bind(board)
    .fetch_all(pool)
    .await?)
}

pub(crate) async fn source_of(pool: &PgPool, task: Uuid) -> ApiResult<Option<String>> {
    Ok(sqlx::query_scalar("SELECT COALESCE(h.name, k.hook_name) FROM board_hook_tasks k LEFT JOIN board_hooks h ON h.id = k.hook_id WHERE k.task_id = $1").bind(task).fetch_optional(pool).await?)
}

// ---------------------------------------------------------------------------
// Messages reçus
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq, Default)]
struct Message {
    title: String,
    description: Option<String>,
    priority: Option<i32>,
    due_date: Option<DateTime<Utc>>,
    key: Option<String>,
    done: bool,
}

fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

fn text(v: &Value, name: &str, code: &'static str) -> Result<Option<String>, &'static str> {
    match &v[name] {
        Value::Null => Ok(None),
        // Un octet nul ferait échouer PostgreSQL.
        Value::String(s) => Ok(Some(s.replace('\0', "").trim().to_string()).filter(|s| !s.is_empty())),
        _ => Err(code),
    }
}

/// Jour seul : midi UTC, le même jour dans presque tous les fuseaux.
fn date(s: &str) -> Option<DateTime<Utc>> {
    if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return d.and_hms_opt(12, 0, 0).map(|d| d.and_utc());
    }
    DateTime::parse_from_rfc3339(s).ok().map(|d| d.with_timezone(&Utc))
}

fn parse(body: &[u8]) -> Result<Message, &'static str> {
    let v: Value = serde_json::from_slice(body).map_err(|_| "invalid_json")?;
    if !v.is_object() {
        return Err("invalid_json");
    }
    let key = match &v["key"] {
        Value::Number(n) => Some(n.to_string()),
        _ => text(&v, "key", "invalid_key")?,
    };
    if key.as_ref().is_some_and(|k| k.chars().count() > MAX_KEY) {
        return Err("invalid_key");
    }
    let done = match &v["done"] {
        Value::Null => false,
        Value::Bool(b) => *b,
        _ => return Err("invalid_done"),
    };
    if done {
        // Le reste ne sert pas : le même modèle de message peut annoncer la panne et le retour à la normale.
        return if key.is_some() { Ok(Message { key, done, ..Default::default() }) } else { Err("key_required") };
    }
    let title = text(&v, "title", "invalid_title")?.ok_or("title_required")?;
    let priority = match &v["priority"] {
        Value::Null => None,
        p => Some(p.as_i64().filter(|p| (0..=4).contains(p)).ok_or("invalid_priority")? as i32),
    };
    let due_date = match text(&v, "due_date", "invalid_due_date")? {
        None => None,
        Some(s) => Some(date(&s).filter(|d| (1970..=9999).contains(&chrono::Datelike::year(d))).ok_or("invalid_due_date")?),
    };
    let description = text(&v, "description", "invalid_description")?.map(|d| crate::board::sanitize_rich_text(&crate::mail_task::text_to_html(&cut(&d, MAX_DESCRIPTION))));
    let title = cut(&title.split_whitespace().collect::<Vec<_>>().join(" "), MAX_TITLE);
    Ok(Message { title, description, priority, due_date, key, done })
}

/// Rang du message dans la minute en cours, les `done` étant comptés à part.
fn hit(hook: Uuid, done: bool) -> u32 {
    static SEEN: OnceLock<DashMap<(Uuid, bool), (Instant, u32)>> = OnceLock::new();
    let mut e = SEEN.get_or_init(DashMap::new).entry((hook, done)).or_insert((Instant::now(), 0));
    if e.0.elapsed() >= Duration::from_secs(60) {
        *e = (Instant::now(), 0);
    }
    e.1 = e.1.saturating_add(1);
    e.1
}

fn lock_of(hook: Uuid) -> Arc<tokio::sync::Mutex<()>> {
    static L: OnceLock<DashMap<Uuid, Arc<tokio::sync::Mutex<()>>>> = OnceLock::new();
    L.get_or_init(DashMap::new).entry(hook).or_default().clone()
}

#[derive(sqlx::FromRow)]
struct Target {
    id: Uuid,
    name: String,
    column_id: Option<Uuid>,
    board_id: Uuid,
    workspace_id: Uuid,
    private_to: Option<Uuid>,
}

async fn record(pool: &PgPool, hook: Uuid, status: &str, reason: Option<&str>, task: Option<Uuid>) -> ApiResult<()> {
    sqlx::query("INSERT INTO board_hook_messages (hook_id, status, reason, task_id) VALUES ($1, $2, $3, $4)").bind(hook).bind(status).bind(reason).bind(task).execute(pool).await?;
    sqlx::query("DELETE FROM board_hook_messages WHERE hook_id = $1 AND id NOT IN (SELECT id FROM board_hook_messages WHERE hook_id = $1 ORDER BY id DESC LIMIT $2)").bind(hook).bind(KEPT_MESSAGES).execute(pool).await?;
    sqlx::query("UPDATE board_hooks SET last_received_at = NOW() WHERE id = $1").bind(hook).execute(pool).await?;
    Ok(())
}

/// Webhook dont l'extension est active, par son identifiant ou par son adresse.
async fn target(pool: &PgPool, id: Option<Uuid>, secret: Option<&str>) -> ApiResult<Target> {
    sqlx::query_as(
        "SELECT h.id, h.name, h.column_id, h.board_id, b.workspace_id, b.private_to FROM board_hooks h JOIN boards b ON b.id = h.board_id
         WHERE (h.id = $1 OR h.secret_hash = $2) AND $3 = ANY(b.extensions)",
    )
    .bind(id)
    .bind(secret.map(hash_token))
    .bind(crate::extensions::WEBHOOK)
    .fetch_optional(pool)
    .await?
    .ok_or(ApiError::NotFound)
}

async fn receive(State(state): State<AppState>, Path(secret): Path<String>, body: Bytes) -> ApiResult<Response> {
    // Adresse inconnue ou extension inactive : même réponse.
    let hook = target(&state.pool, None, Some(&secret)).await?;
    match deliver(&state, &hook, &body).await? {
        ("refused", Some(TOO_MANY)) => Ok((StatusCode::TOO_MANY_REQUESTS, [(header::RETRY_AFTER, "60")], Json(json!({ "error": TOO_MANY }))).into_response()),
        ("refused", Some(code)) => Err(ApiError::bad_request(code)),
        (status, _) => Ok(Json(json!({ "status": status })).into_response()),
    }
}

#[derive(Deserialize)]
struct TestReq {
    title: String,
}

/// Essai depuis les réglages : le même chemin qu'un message reçu, sans passer par l'adresse.
async fn test(State(state): State<AppState>, user: AuthUser, Path((board, id)): Path<(Uuid, Uuid)>, Json(p): Json<TestReq>) -> ApiResult<Json<Value>> {
    manage(&state.pool, &user, board).await?;
    let hook = target(&state.pool, Some(id), None).await?;
    if hook.board_id != board {
        return Err(ApiError::NotFound);
    }
    // Clé fixe : des essais répétés gardent une seule tâche.
    let (status, reason) = deliver(&state, &hook, json!({ "title": p.title, "key": "looty-test" }).to_string().as_bytes()).await?;
    Ok(Json(json!({ "status": status, "reason": reason })))
}

/// Traite un message et l'inscrit au journal ; renvoie son résultat et la raison.
async fn deliver(state: &AppState, hook: &Target, body: &[u8]) -> ApiResult<(&'static str, Option<&'static str>)> {
    let pool = &state.pool;
    let message = parse(body);
    let done = message.as_ref().is_ok_and(|m| m.done);
    let limit = if done { DONE_PER_MINUTE } else { PER_MINUTE };
    let rank = hit(hook.id, done);
    if rank > limit {
        if rank == limit + 1 {
            record(pool, hook.id, "refused", Some(TOO_MANY), None).await?;
        }
        return Ok(("refused", Some(TOO_MANY)));
    }
    // Deux messages de même clé reçus ensemble créeraient deux tâches.
    let lock = lock_of(hook.id);
    let _one = lock.lock().await;
    let result = match message {
        Ok(m) => apply(state, hook, &m).await?,
        Err(code) => Err(code),
    };
    let (status, reason, task) = result.unwrap_or_else(|code| ("refused", Some(code), None));
    record(pool, hook.id, status, reason, task).await?;
    Ok((status, reason))
}

type Outcome = Result<(&'static str, Option<&'static str>, Option<Uuid>), &'static str>;

async fn apply(state: &AppState, hook: &Target, m: &Message) -> ApiResult<Outcome> {
    let pool = &state.pool;
    // Une tâche partie dans un autre tableau, ou devenue l'élément personnel de quelqu'un, n'est plus au webhook.
    let open: Option<(Uuid, bool)> = match &m.key {
        None => None,
        Some(k) => {
            sqlx::query_as(
                "SELECT t.id, EXISTS(SELECT 1 FROM github_issues g WHERE g.task_id = t.id) FROM board_hook_tasks k JOIN tasks t ON t.id = k.task_id JOIN board_columns c ON c.id = t.column_id
                 WHERE k.hook_id = $1 AND k.key = $2 AND NOT t.is_completed AND c.board_id = $3 AND t.private_to IS NOT DISTINCT FROM $4 ORDER BY t.created_at DESC LIMIT 1",
            )
            .bind(hook.id)
            .bind(k)
            .bind(hook.board_id)
            .bind(hook.private_to)
            .fetch_optional(pool)
            .await?
        }
    };
    match open {
        // Son texte et son état se décident sur GitHub, au nom d'une personne (ADR 0026).
        Some((task, true)) => Ok(Ok(("ignored", Some("linked_to_issue"), Some(task)))),
        // Comme pour une personne : ce qui reste à faire n'est pas déclaré fait.
        Some((task, false)) if m.done && has_open_subtasks(pool, task).await? => Ok(Ok(("ignored", Some("open_subtasks"), Some(task)))),
        Some((task, false)) if m.done => {
            crate::board::set_completed_externally(state, hook.board_id, task, true, None, Some(&hook.name), None).await?;
            crate::board::emit_task(state, hook.workspace_id, "TASK_UPDATED", task).await;
            Ok(Ok(("completed", None, Some(task))))
        }
        Some((task, false)) => {
            if rewrite(pool, task, m).await? {
                crate::board::emit_task(state, hook.workspace_id, "TASK_UPDATED", task).await;
            }
            Ok(Ok(("updated", None, Some(task))))
        }
        None if m.done => Ok(Ok(("ignored", Some("nothing_to_complete"), None))),
        None => add(state, hook, m).await,
    }
}

async fn has_open_subtasks(pool: &PgPool, task: Uuid) -> ApiResult<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tasks s WHERE s.parent_id = $1 AND NOT s.is_completed AND NOT EXISTS(SELECT 1 FROM github_issues g WHERE g.task_id = s.id))").bind(task).fetch_one(pool).await?)
}

/// Reporte le message sur la tâche, sauf dans les champs que quelqu'un a modifiés. Renvoie si la tâche a changé.
async fn rewrite(pool: &PgPool, task: Uuid, m: &Message) -> ApiResult<bool> {
    let mut tx = pool.begin().await?;
    let changed = sqlx::query(
        "UPDATE tasks t SET title = n.title, description = n.description, priority = n.priority, due_date = n.due_date, updated_at = NOW()
         FROM (SELECT o.id,
                      CASE WHEN o.title = k.sent_title THEN $2 ELSE o.title END AS title,
                      CASE WHEN $3::text IS NOT NULL AND o.description IS NOT DISTINCT FROM k.sent_description THEN $3 ELSE o.description END AS description,
                      CASE WHEN $4::int IS NOT NULL AND o.priority = k.sent_priority THEN $4 ELSE o.priority END AS priority,
                      CASE WHEN $5::timestamptz IS NOT NULL AND o.due_date IS NOT DISTINCT FROM k.sent_due_date THEN $5 ELSE o.due_date END AS due_date
               FROM tasks o JOIN board_hook_tasks k ON k.task_id = o.id WHERE o.id = $1) n
         WHERE t.id = n.id AND (t.title, t.description, t.priority, t.due_date) IS DISTINCT FROM (n.title, n.description, n.priority, n.due_date)",
    )
    .bind(task)
    .bind(&m.title)
    .bind(&m.description)
    .bind(m.priority)
    .bind(m.due_date)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        > 0;
    // Un champ gardé conserve l'ancienne valeur envoyée : le webhook le reprend si la personne y revient.
    sqlx::query(
        "UPDATE board_hook_tasks k SET
             sent_title = CASE WHEN t.title = $2 THEN $2 ELSE k.sent_title END,
             sent_description = CASE WHEN t.description = $3 THEN $3 ELSE k.sent_description END,
             sent_priority = CASE WHEN t.priority = $4 THEN $4 ELSE k.sent_priority END,
             sent_due_date = CASE WHEN t.due_date = $5 THEN $5 ELSE k.sent_due_date END
         FROM tasks t WHERE k.task_id = $1 AND t.id = k.task_id",
    )
    .bind(task)
    .bind(&m.title)
    .bind(&m.description)
    .bind(m.priority)
    .bind(m.due_date)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(changed)
}

async fn add(state: &AppState, hook: &Target, m: &Message) -> ApiResult<Outcome> {
    let pool = &state.pool;
    let open: i64 = sqlx::query_scalar("SELECT count(*) FROM board_hook_tasks k JOIN tasks t ON t.id = k.task_id WHERE k.hook_id = $1 AND NOT t.is_completed").bind(hook.id).fetch_one(pool).await?;
    if open >= MAX_OPEN {
        return Ok(Err("too_many_open_tasks"));
    }
    let column: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM board_columns WHERE board_id = $1 ORDER BY (id = $2) IS TRUE DESC, position LIMIT 1").bind(hook.board_id).bind(hook.column_id).fetch_optional(pool).await?;
    let Some(column) = column else { return Ok(Err("board_has_no_column")) };
    let position = crate::board::next_task_position(pool, column).await?;
    let mut tx = pool.begin().await?;
    let task: Uuid = sqlx::query_scalar("INSERT INTO tasks (column_id, title, description, position, priority, due_date, private_to) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id")
        .bind(column)
        .bind(&m.title)
        .bind(&m.description)
        .bind(position)
        .bind(m.priority.unwrap_or(0))
        .bind(m.due_date)
        .bind(hook.private_to)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO board_hook_tasks (task_id, hook_id, hook_name, key, sent_title, sent_description, sent_priority, sent_due_date)
         SELECT id, $2, $3, $4, title, description, priority, due_date FROM tasks WHERE id = $1",
    )
    .bind(task)
    .bind(hook.id)
    .bind(&hook.name)
    .bind(&m.key)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    crate::board::emit_task(state, hook.workspace_id, "TASK_CREATED", task).await;
    Ok(Ok(("created", None, Some(task))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use std::collections::HashMap;
    use tower::ServiceExt;
    use tower_sessions::{
        cookie::time::{Duration as Span, OffsetDateTime},
        session::{Id, Record},
        SessionStore,
    };

    struct W {
        pool: PgPool,
        app: Router,
        ana: Uuid,
        ben: Uuid,
        board: Uuid,
        cols: Vec<Uuid>,
    }

    impl W {
        async fn new(pool: PgPool) -> W {
            crate::session_store::PgSessionStore::new(pool.clone()).migrate().await.unwrap();
            let mut state = AppState::new(pool.clone(), "https://looty.example.org".into());
            state.integrations_url = "https://hooks.example.org".into();
            let ws: Uuid = sqlx::query_scalar("INSERT INTO workspaces (name) VALUES ('Team') RETURNING id").fetch_one(&pool).await.unwrap();
            let mut people = Vec::new();
            for (n, role) in [("ana", "owner"), ("ben", "viewer")] {
                let u: Uuid = sqlx::query_scalar("INSERT INTO users (email, name) VALUES ($1 || '@example.org', $1) RETURNING id").bind(n).fetch_one(&pool).await.unwrap();
                sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)").bind(ws).bind(u.to_string()).bind(role).execute(&pool).await.unwrap();
                people.push(u);
            }
            let board: Uuid = sqlx::query_scalar("INSERT INTO boards (workspace_id, name) VALUES ($1, 'B') RETURNING id").bind(ws).fetch_one(&pool).await.unwrap();
            let mut cols = Vec::new();
            for (i, c) in ["Todo", "Alerts", "Done"].iter().enumerate() {
                cols.push(sqlx::query_scalar("INSERT INTO board_columns (board_id, name, position) VALUES ($1, $2, $3) RETURNING id").bind(board).bind(c).bind(i as f64 + 1.0).fetch_one(&pool).await.unwrap());
            }
            W { app: crate::app(state), pool, ana: people[0], ben: people[1], board, cols }
        }

        async fn api(&self, user: Uuid, method: &str, path: &str, body: Value) -> (u16, Value) {
            let mut r = Record { id: Id::default(), data: HashMap::from([(crate::access::SESSION_USER_KEY.to_string(), json!(user))]), expiry_date: OffsetDateTime::now_utc() + Span::days(1) };
            crate::session_store::PgSessionStore::new(self.pool.clone()).create(&mut r).await.unwrap();
            let req = Request::builder().method(method).uri(format!("/api/boards/{}{path}", self.board)).header("cookie", format!("looty_session={}", r.id)).header("content-type", "application/json");
            self.read(req.body(Body::from(body.to_string())).unwrap()).await
        }

        async fn read(&self, req: Request<Body>) -> (u16, Value) {
            let res = self.app.clone().oneshot(req).await.unwrap();
            let status = res.status().as_u16();
            let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
            (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
        }

        /// Webhook prêt à servir : son identifiant et le chemin de son adresse.
        async fn hook(&self, column: Option<Uuid>) -> (String, String) {
            assert_eq!(self.api(self.ana, "PUT", "/extensions/webhook", json!({ "active": true })).await.0, 200);
            let (s, v) = self.api(self.ana, "POST", "/hooks", json!({ "name": "Kuma", "column_id": column })).await;
            assert_eq!(s, 200, "{v}");
            (v["id"].as_str().unwrap().into(), v["url"].as_str().unwrap().strip_prefix("https://hooks.example.org").unwrap().into())
        }

        async fn send(&self, path: &str, body: impl ToString) -> (u16, Value) {
            // Uptime Kuma envoie son JSON avec ce type.
            self.read(Request::builder().method("POST").uri(path).header("content-type", "application/x-www-form-urlencoded").body(Body::from(body.to_string())).unwrap()).await
        }

        async fn tasks(&self) -> Vec<(String, bool, Uuid)> {
            sqlx::query_as("SELECT title, is_completed, column_id FROM tasks ORDER BY created_at").fetch_all(&self.pool).await.unwrap()
        }
    }

    #[test]
    fn messages_are_read_strictly() {
        let ok = |v: Value| parse(v.to_string().as_bytes()).unwrap();
        let m = ok(json!({ "title": "  Site\n down ", "description": "See https://a.test/<b>\u{0}", "priority": 4, "due_date": "2027-01-31", "key": 12 }));
        assert_eq!((m.title.as_str(), m.key.as_deref(), m.priority), ("Site down", Some("12"), Some(4)));
        assert_eq!(m.due_date.unwrap().to_rfc3339(), "2027-01-31T12:00:00+00:00");
        let html = m.description.unwrap();
        assert!(html.contains("href=\"https://a.test/") && !html.contains("<b>"), "{html}");
        assert_eq!(ok(json!({ "title": "é".repeat(400) })).title.chars().count(), 255);
        assert_eq!(ok(json!({ "title": "x", "key": "  " })).key, None);
        assert!(ok(json!({ "done": true, "key": "a", "priority": "whatever" })).done);
        for (v, code) in [
            (json!([]), "invalid_json"),
            (json!({}), "title_required"),
            (json!({ "title": " " }), "title_required"),
            (json!({ "title": 3 }), "invalid_title"),
            (json!({ "title": "x", "priority": 5 }), "invalid_priority"),
            (json!({ "title": "x", "due_date": "tomorrow" }), "invalid_due_date"),
            (json!({ "title": "x", "done": "yes" }), "invalid_done"),
            (json!({ "done": true }), "key_required"),
            (json!({ "title": "x", "key": "k".repeat(201) }), "invalid_key"),
        ] {
            assert_eq!(parse(v.to_string().as_bytes()), Err(code), "{v}");
        }
        assert_eq!(parse(b"title=x"), Err("invalid_json"));
    }

    #[sqlx::test]
    async fn an_alert_is_created_once_then_completed_then_starts_again(pool: PgPool) {
        let w = W::new(pool).await;
        let (id, url) = w.hook(Some(w.cols[1])).await;
        assert_eq!(w.send(&url, json!({ "title": "Site down", "key": 7, "done": false })).await, (200, json!({ "status": "created" })));
        assert_eq!(w.send(&url, json!({ "title": "Site down for 5 min", "key": 7, "priority": 3 })).await.1["status"], "updated");
        assert_eq!(w.tasks().await, [("Site down for 5 min".to_string(), false, w.cols[1])]);
        assert_eq!(w.send(&url, json!({ "title": "Site up", "key": 7, "done": true })).await.1["status"], "completed");
        assert_eq!(w.send(&url, json!({ "title": "Site up", "key": 7, "done": true })).await.1["status"], "ignored");
        assert_eq!(w.tasks().await, [("Site down for 5 min".to_string(), true, w.cols[1])]);
        assert_eq!(w.send(&url, json!({ "title": "Down again", "key": 7 })).await.1["status"], "created");
        assert_eq!(w.send(&url, json!({ "title": "No key" })).await.1["status"], "created");
        assert_eq!(w.send(&url, json!({ "title": "No key" })).await.1["status"], "created");
        assert_eq!(w.tasks().await.len(), 4);

        assert_eq!(w.send(&url, "not json").await, (400, json!({ "error": "invalid_json" })));
        let (_, log) = w.api(w.ana, "GET", &format!("/hooks/{id}/messages"), Value::Null).await;
        assert_eq!((&log[0]["status"], &log[0]["reason"]), (&json!("refused"), &json!("invalid_json")));
        assert_eq!((&log[1]["status"], &log[1]["task_title"]), (&json!("created"), &json!("No key")));

        let (_, board) = w.api(w.ana, "GET", "", Value::Null).await;
        assert_eq!(board["columns"][1]["tasks"][0]["webhook"], "Kuma");
        assert_eq!(w.api(w.ana, "DELETE", &format!("/hooks/{id}"), Value::Null).await.0, 204);
        assert_eq!(w.send(&url, json!({ "title": "x" })).await.0, 404);
        let (_, board) = w.api(w.ana, "GET", "", Value::Null).await;
        assert_eq!(board["columns"][1]["tasks"][0]["webhook"], "Kuma", "the task still says where it came from");
    }

    #[sqlx::test]
    async fn messages_received_together_make_one_task(pool: PgPool) {
        let w = W::new(pool).await;
        let (_, url) = w.hook(None).await;
        futures::future::join_all((0..6).map(|_| w.send(&url, json!({ "title": "Down", "key": "a" })))).await;
        assert_eq!(w.tasks().await, [("Down".to_string(), false, w.cols[0])]);
    }

    #[sqlx::test]
    async fn a_hook_never_reaches_beyond_its_own_tasks(pool: PgPool) {
        let w = W::new(pool).await;
        let (_, one) = w.hook(None).await;
        let (_, two) = w.hook(None).await;
        w.send(&one, json!({ "title": "One", "key": "k" })).await;
        assert_eq!(w.send(&two, json!({ "key": "k", "done": true })).await.1["status"], "ignored");
        // Déplacée dans un autre tableau : elle n'est plus à portée.
        let other: Uuid = sqlx::query_scalar("INSERT INTO boards (workspace_id, name) SELECT workspace_id, 'Other' FROM boards WHERE id = $1 RETURNING id").bind(w.board).fetch_one(&w.pool).await.unwrap();
        let col: Uuid = sqlx::query_scalar("INSERT INTO board_columns (board_id, name, position) VALUES ($1, 'X', 1) RETURNING id").bind(other).fetch_one(&w.pool).await.unwrap();
        sqlx::query("UPDATE tasks SET column_id = $1").bind(col).execute(&w.pool).await.unwrap();
        assert_eq!(w.send(&one, json!({ "key": "k", "done": true })).await.1["status"], "ignored");
        assert_eq!(w.send(&one, json!({ "title": "Again", "key": "k" })).await.1["status"], "created");
        assert_eq!(w.tasks().await[0], ("One".to_string(), false, col));
    }

    async fn edit(w: &W, sql: &str) {
        sqlx::query(sqlx::AssertSqlSafe(sql.to_string())).execute(&w.pool).await.unwrap();
    }

    #[sqlx::test]
    async fn what_someone_wrote_survives_the_next_message(pool: PgPool) {
        let w = W::new(pool).await;
        let (_, url) = w.hook(None).await;
        let now = || async { sqlx::query_as::<_, (String, Option<String>, i32, Option<NaiveDate>)>("SELECT title, description, priority, due_date::date FROM tasks").fetch_one(&w.pool).await.unwrap() };
        let day = |d| NaiveDate::from_ymd_opt(2027, 1, d);
        w.send(&url, json!({ "title": "Down", "key": "a", "priority": 3 })).await;
        edit(&w, "UPDATE tasks SET description = '<p>My notes</p>', priority = 1").await;
        assert_eq!(w.send(&url, json!({ "title": "Down 5 min", "description": "auto", "priority": 2, "due_date": "2027-01-05", "key": "a" })).await.1["status"], "updated");
        assert_eq!(now().await, ("Down 5 min".into(), Some("<p>My notes</p>".into()), 1, day(5)), "untouched fields still follow the messages");

        edit(&w, "UPDATE tasks SET title = 'Disk of the NAS', due_date = NULL").await;
        for _ in 0..2 {
            w.send(&url, json!({ "title": "Down 9 min", "due_date": "2027-01-09", "key": "a" })).await;
        }
        assert_eq!(now().await, ("Disk of the NAS".into(), Some("<p>My notes</p>".into()), 1, None));
        edit(&w, "UPDATE tasks SET title = 'Down 5 min'").await;
        w.send(&url, json!({ "title": "Down 12 min", "key": "a" })).await;
        assert_eq!(now().await.0, "Down 12 min", "back to the text sent: the messages apply again");
    }

    #[sqlx::test]
    async fn open_subtasks_keep_the_task_open(pool: PgPool) {
        let w = W::new(pool).await;
        let (id, url) = w.hook(None).await;
        w.send(&url, json!({ "title": "Down", "key": "a" })).await;
        edit(&w, "INSERT INTO tasks (column_id, parent_id, title, position) SELECT column_id, id, 'Write the report', 1 FROM tasks").await;
        assert_eq!(w.send(&url, json!({ "key": "a", "done": true })).await, (200, json!({ "status": "ignored" })));
        let (_, log) = w.api(w.ana, "GET", &format!("/hooks/{id}/messages"), Value::Null).await;
        assert_eq!((&log[0]["reason"], &log[0]["task_title"]), (&json!("open_subtasks"), &json!("Down")));
        edit(&w, "UPDATE tasks SET is_completed = true WHERE parent_id IS NOT NULL").await;
        assert_eq!(w.send(&url, json!({ "key": "a", "done": true })).await.1["status"], "completed");
    }

    #[sqlx::test]
    async fn a_repeating_task_comes_back_after_done(pool: PgPool) {
        let w = W::new(pool).await;
        let (_, url) = w.hook(None).await;
        w.send(&url, json!({ "title": "Backup", "key": "b", "due_date": "2026-01-01" })).await;
        edit(&w, "UPDATE tasks SET repeat = 'weekly'").await;
        assert_eq!(w.send(&url, json!({ "key": "b", "done": true })).await.1["status"], "completed");
        assert_eq!(w.tasks().await.iter().map(|t| t.1).collect::<Vec<_>>(), [true, false]);
        let next: DateTime<Utc> = sqlx::query_scalar("SELECT due_date FROM tasks WHERE NOT is_completed").fetch_one(&w.pool).await.unwrap();
        assert!(next > Utc::now(), "{next}");
    }

    #[sqlx::test]
    async fn a_task_that_became_an_issue_is_left_alone(pool: PgPool) {
        let w = W::new(pool).await;
        let (id, url) = w.hook(None).await;
        w.send(&url, json!({ "title": "Down", "key": "a" })).await;
        edit(&w, "INSERT INTO github_boards (board_id, repo_id, repo, private) SELECT id, 7, 'o/r', false FROM boards").await;
        edit(&w, "INSERT INTO github_issues (board_id, repo_id, number, task_id, url, state, content_hash) SELECT b.id, 7, 1, t.id, 'https://github.com/o/r/issues/1', 'open', '' FROM boards b, tasks t").await;
        for m in [json!({ "title": "Other", "key": "a" }), json!({ "key": "a", "done": true })] {
            assert_eq!(w.send(&url, m).await.1["status"], "ignored");
        }
        assert_eq!(w.tasks().await, [("Down".to_string(), false, w.cols[0])]);
        assert_eq!(w.api(w.ana, "GET", &format!("/hooks/{id}/messages"), Value::Null).await.1[0]["reason"], "linked_to_issue");
    }

    #[sqlx::test]
    async fn trash_missing_columns_and_too_many_tasks(pool: PgPool) {
        let w = W::new(pool).await;
        let (_, url) = w.hook(Some(w.cols[1])).await;
        w.send(&url, json!({ "title": "Down", "key": "a" })).await;
        edit(&w, "UPDATE tasks_all SET deleted_at = NOW()").await;
        assert_eq!(w.send(&url, json!({ "key": "a", "done": true })).await.1["status"], "ignored");
        assert_eq!(w.send(&url, json!({ "title": "Down again", "key": "a" })).await.1["status"], "created");
        edit(&w, "WITH n AS (INSERT INTO tasks_all (column_id, title, position) SELECT (SELECT id FROM board_columns WHERE name = 'Todo'), 'f', g FROM generate_series(1, 499) g RETURNING id)
                  INSERT INTO board_hook_tasks (task_id, hook_id, hook_name) SELECT id, (SELECT id FROM board_hooks), 'x' FROM n").await;
        assert_eq!(w.send(&url, json!({ "title": "x" })).await, (400, json!({ "error": "too_many_open_tasks" })));
        assert_eq!(w.send(&url, json!({ "key": "a", "done": true })).await.1["status"], "completed", "what is open can still be completed");
        edit(&w, "DELETE FROM board_columns WHERE name = 'Alerts'").await;
        assert_eq!(w.send(&url, json!({ "title": "x" })).await.1["status"], "created", "first column instead of the deleted one");
        edit(&w, "DELETE FROM board_columns").await;
        assert_eq!(w.send(&url, json!({ "title": "x" })).await, (400, json!({ "error": "board_has_no_column" })));
    }

    #[sqlx::test]
    async fn an_inactive_extension_answers_like_an_unknown_address(pool: PgPool) {
        let w = W::new(pool).await;
        let (id, url) = w.hook(None).await;
        w.api(w.ana, "PUT", "/extensions/webhook", json!({ "active": false })).await;
        let off = w.send(&url, json!({ "title": "x" })).await;
        assert_eq!(off, w.send("/api/hooks/board/unknown", json!({ "title": "x" })).await);
        assert_eq!(off.0, 404);
        assert_eq!(w.api(w.ana, "POST", "/hooks", json!({ "name": "n" })).await.1["error"], "extension_off");
        w.api(w.ana, "PUT", "/extensions/webhook", json!({ "active": true })).await;
        assert_eq!(w.send(&url, json!({ "title": "x" })).await.0, 200, "the address comes back unchanged");

        let (_, v) = w.api(w.ana, "POST", &format!("/hooks/{id}/secret"), Value::Null).await;
        let new = v["url"].as_str().unwrap().strip_prefix("https://hooks.example.org").unwrap();
        assert_eq!((w.send(&url, json!({ "title": "x" })).await.0, w.send(new, json!({ "title": "x" })).await.0), (404, 200));
    }

    #[sqlx::test]
    async fn only_board_managers_see_the_hooks(pool: PgPool) {
        let w = W::new(pool).await;
        let (id, _) = w.hook(None).await;
        for (m, p) in [("GET", "/hooks".to_string()), ("POST", "/hooks".into()), ("PUT", format!("/hooks/{id}")), ("DELETE", format!("/hooks/{id}")), ("POST", format!("/hooks/{id}/secret")), ("GET", format!("/hooks/{id}/messages")), ("POST", format!("/hooks/{id}/test"))] {
            assert_eq!(w.api(w.ben, m, &p, json!({ "name": "n", "title": "x" })).await.0, 403, "{m} {p}");
        }
        let (_, v) = w.api(w.ana, "GET", "/hooks", Value::Null).await;
        assert!(v[0].get("secret_hash").is_none() && v[0].get("url").is_none(), "{v}");
        assert_eq!(w.api(w.ana, "PUT", &format!("/hooks/{id}"), json!({ "name": "n", "column_id": Uuid::new_v4() })).await.0, 404);
    }

    #[sqlx::test]
    async fn floods_and_large_messages_are_refused(pool: PgPool) {
        let w = W::new(pool).await;
        let (id, url) = w.hook(None).await;
        assert_eq!(w.send(&url, "x".repeat(MAX_BODY + 1)).await.0, 413);
        for _ in 0..PER_MINUTE {
            assert_eq!(w.send(&url, json!({ "title": "x", "key": "k" })).await.0, 200);
        }
        assert_eq!((w.send(&url, json!({ "title": "x" })).await.0, w.send(&url, json!({ "title": "x" })).await.0), (429, 429));
        let (_, log) = w.api(w.ana, "GET", &format!("/hooks/{id}/messages"), Value::Null).await;
        let reasons: Vec<_> = log.as_array().unwrap().iter().filter(|m| m["reason"] == "too_many_messages").collect();
        assert_eq!((log.as_array().unwrap().len(), reasons.len()), (KEPT_MESSAGES as usize, 1));

        assert_eq!(w.send(&url, json!({ "key": "k", "done": true })).await, (200, json!({ "status": "completed" })), "the end of an alert still gets through");
        for _ in 1..DONE_PER_MINUTE {
            hit(id.parse().unwrap(), true);
        }
        assert_eq!(w.send(&url, json!({ "key": "k", "done": true })).await.0, 429);
    }

    #[sqlx::test]
    async fn a_test_from_the_settings_follows_the_path_of_a_message(pool: PgPool) {
        let w = W::new(pool).await;
        let (id, _) = w.hook(Some(w.cols[1])).await;
        let path = format!("/hooks/{id}/test");
        assert_eq!(w.api(w.ana, "POST", &path, json!({ "title": "Test" })).await, (200, json!({ "status": "created", "reason": null })));
        assert_eq!(w.api(w.ana, "POST", &path, json!({ "title": "Test" })).await.1["status"], "updated");
        assert_eq!(w.tasks().await, [("Test".to_string(), false, w.cols[1])]);
        let (_, log) = w.api(w.ana, "GET", &format!("/hooks/{id}/messages"), Value::Null).await;
        assert_eq!((&log[0]["status"], &log[1]["status"]), (&json!("updated"), &json!("created")));

        let other: Uuid = sqlx::query_scalar("INSERT INTO boards (workspace_id, name) SELECT workspace_id, 'Other' FROM boards RETURNING id").fetch_one(&w.pool).await.unwrap();
        edit(&w, &format!("UPDATE board_hooks SET board_id = '{other}'")).await;
        edit(&w, "UPDATE boards SET extensions = '{webhook}'").await;
        assert_eq!(w.api(w.ana, "POST", &path, json!({ "title": "x" })).await.0, 404, "a hook of another board");
        edit(&w, &format!("UPDATE board_hooks SET board_id = '{}'", w.board)).await;
        edit(&w, "DELETE FROM board_columns").await;
        assert_eq!(w.api(w.ana, "POST", &path, json!({ "title": "x" })).await, (200, json!({ "status": "refused", "reason": "board_has_no_column" })));
        w.api(w.ana, "PUT", "/extensions/webhook", json!({ "active": false })).await;
        assert_eq!(w.api(w.ana, "POST", &path, json!({ "title": "x" })).await.0, 404);
    }

    #[sqlx::test]
    async fn the_list_of_extensions_says_how_the_webhooks_are_doing(pool: PgPool) {
        let w = W::new(pool).await;
        let state = async || {
            let (_, v) = w.api(w.ana, "GET", "/extensions", Value::Null).await;
            v.as_array().unwrap().iter().find(|e| e["key"] == "webhook").unwrap().clone()
        };
        assert_eq!(state().await, json!({ "key": "webhook", "active": false }));

        let (_, one) = w.hook(None).await;
        let (_, two) = w.hook(None).await;
        assert_eq!(state().await, json!({ "key": "webhook", "active": true, "count": 2 }), "nothing received yet");

        w.send(&one, json!({})).await;
        w.send(&two, json!({ "title": "x" })).await;
        let v = state().await;
        assert_eq!(v["error"], "title_required", "another webhook that works does not hide it");
        assert!(v["last_activity_at"].is_string(), "{v}");
        w.send(&one, json!({ "title": "x" })).await;
        assert!(state().await.get("error").is_none(), "its next message went through");

        w.send(&one, json!({})).await;
        edit(&w, "UPDATE board_hook_messages SET received_at = NOW() - interval '25 hours'").await;
        assert!(state().await.get("error").is_none(), "too old to matter");

        w.send(&one, json!({})).await;
        w.api(w.ana, "PUT", "/extensions/webhook", json!({ "active": false })).await;
        assert_eq!(state().await, json!({ "key": "webhook", "active": false, "count": 2 }), "the webhooks are kept");
    }

    #[sqlx::test]
    async fn on_a_personal_board_the_task_stays_personal(pool: PgPool) {
        let w = W::new(pool).await;
        sqlx::query("UPDATE boards SET private_to = $1").bind(w.ana).execute(&w.pool).await.unwrap();
        let (_, url) = w.hook(None).await;
        w.send(&url, json!({ "title": "Mine" })).await;
        assert_eq!(sqlx::query_scalar::<_, Option<Uuid>>("SELECT private_to FROM tasks").fetch_one(&w.pool).await.unwrap(), Some(w.ana));
    }
}
