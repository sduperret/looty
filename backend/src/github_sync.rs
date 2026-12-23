//! Tableaux reliés à un dépôt GitHub : lien, import et synchronisation des issues (ADR 0026).
//!
//! - GitHub fait foi pour le titre, la description et l'état ouvert/fermé ; tout le reste (colonne, dates,
//!   personnes, commentaires) appartient à Looty et n'est pas envoyé.
//! - Looty vers GitHub : fermer et rouvrir seulement, avec le compte GitHub de la personne (`push_state`).
//! - GitHub vers Looty : un webhook signale l'issue à relire ; un rattrapage périodique couvre les messages perdus.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use chrono::{DateTime, Utc};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use uuid::Uuid;

use crate::access::{require_ws_admin, AuthUser};
use crate::error::{ApiError, ApiResult};
use crate::github::{self, GhError};
use crate::state::AppState;

const PER_PAGE: usize = 100;
/// Au plus 5 000 issues par passage ; seul le premier import ne reprend pas la suite.
const MAX_PAGES: usize = 50;
const MAX_TITLE: usize = 255;

#[derive(Serialize, sqlx::FromRow, Clone)]
pub struct IssueRef {
    #[serde(skip)]
    pub task_id: Uuid,
    pub number: i64,
    pub url: String,
    pub repo: String,
    /// Compte GitHub à l'origine du dernier changement d'état.
    pub state_by: Option<String>,
}

const ISSUE_REF: &str = "SELECT i.task_id, i.number, i.url, b.repo, i.state_by FROM github_issues i JOIN github_boards b ON b.board_id = i.board_id";

pub(crate) async fn issue_of(pool: &PgPool, task_id: Uuid) -> ApiResult<Option<IssueRef>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("{ISSUE_REF} WHERE i.task_id = $1"))).bind(task_id).fetch_optional(pool).await?)
}

pub(crate) async fn issues_of_board(pool: &PgPool, board_id: Uuid) -> ApiResult<Vec<IssueRef>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("{ISSUE_REF} WHERE i.board_id = $1 AND i.task_id IS NOT NULL"))).bind(board_id).fetch_all(pool).await?)
}

#[derive(Serialize, sqlx::FromRow, Clone)]
pub struct BoardLink {
    pub repo: String,
    pub private: bool,
    pub label: Option<String>,
    pub open_column_id: Option<Uuid>,
    pub imported: bool,
    pub last_sync_at: Option<DateTime<Utc>>,
    pub last_error: Option<String>,
}

pub(crate) async fn board_link(pool: &PgPool, board_id: Uuid) -> ApiResult<Option<BoardLink>> {
    Ok(sqlx::query_as("SELECT repo, private, label, open_column_id, synced_until IS NOT NULL AS imported, last_sync_at, last_error FROM github_boards WHERE board_id = $1")
        .bind(board_id)
        .fetch_optional(pool)
        .await?)
}

// ---------------------------------------------------------------------------
// Looty vers GitHub
// ---------------------------------------------------------------------------

/// Ferme ou rouvre l'issue de la tâche, au nom de `user`. À appeler **avant** de changer la tâche : si GitHub
/// refuse, la tâche ne bouge pas. Sans effet pour une tâche sans issue.
pub(crate) async fn push_state(state: &AppState, user: Uuid, task_id: Uuid, done: bool) -> ApiResult<()> {
    let Some(issue) = issue_of(&state.pool, task_id).await? else { return Ok(()) };
    let token = github::user_token(&state.pool, user).await?;
    let want = if done { "closed" } else { "open" };
    let body = json!({ "state": want, "state_reason": if done { "completed" } else { "reopened" } });
    let req = github::http().patch(format!("{}/repos/{}/issues/{}", github::api_base(), issue.repo, issue.number)).bearer_auth(&token).json(&body);
    let v = match github::send(req).await {
        Ok((v, _)) => v,
        Err(GhError::Unauthorized) => {
            github::mark_broken(&state.pool, user, &token).await;
            return Err(ApiError::bad_request("github_reconnect"));
        }
        // « Introuvable » : issue supprimée, ou personne sans accès au dépôt.
        Err(GhError::NotFound) => return if detach_if_gone(state, task_id).await? { Ok(()) } else { Err(GhError::Forbidden.into()) },
        Err(e) => return Err(e.into()),
    };
    if v["state"] != want {
        return Err(GhError::Forbidden.into());
    }
    let login = github::login_of(&state.pool, user).await?.map(|a| a.0);
    sqlx::query("UPDATE github_issues SET state = $2, state_by = $3 WHERE task_id = $1").bind(task_id).bind(want).bind(login).execute(&state.pool).await?;
    Ok(())
}

/// Délie la tâche si l'application, elle, a accès au dépôt et n'y trouve plus l'issue.
async fn detach_if_gone(state: &AppState, task_id: Uuid) -> ApiResult<bool> {
    let Some((board, number)) = sqlx::query_as::<_, (Uuid, i64)>("SELECT board_id, number FROM github_issues WHERE task_id = $1").bind(task_id).fetch_optional(&state.pool).await? else { return Ok(true) };
    let Some(link) = load_link(&state.pool, board).await? else { return Ok(true) };
    let Ok(token) = github::repo_token(&state.pool, link.repo_id, &link.repo).await else { return Ok(false) };
    if !matches!(github::get_json(&format!("/repos/{}/issues/{number}", link.repo), &token).await, Err(GhError::NotFound)) {
        return Ok(false);
    }
    detach(state, &link, number).await?;
    Ok(true)
}

// ---------------------------------------------------------------------------
// Lien d'un tableau (administrateurs de l'espace)
// ---------------------------------------------------------------------------

pub fn board_routes() -> Router<AppState> {
    Router::new().route("/", get(status).put(link).delete(unlink)).route("/repos", get(repos)).route("/sync", post(sync_now))
}

async fn require_board_admin(state: &AppState, user: &AuthUser, board: Uuid) -> ApiResult<Uuid> {
    let ws = crate::access::board_workspace_for(&state.pool, user, board).await?;
    require_ws_admin(&state.pool, user, ws).await?;
    Ok(ws)
}

pub(crate) async fn announce(state: &AppState, ws: Uuid, board: Uuid) {
    state.emit(ws, json!({ "type": "BOARD_GITHUB_UPDATED", "board_id": board })).await;
}

async fn status(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>) -> ApiResult<Json<Value>> {
    require_board_admin(&state, &user, board).await?;
    let app = github::app(&state.pool).await?;
    let account = github::login_of(&state.pool, user.id).await?;
    Ok(Json(json!({
        "available": app.is_some(),
        "install_url": app.map(|a| format!("{}/installations/new", a.html_url)),
        "account": account.map(|(login, broken)| json!({ "login": login, "broken": broken })),
        "link": board_link(&state.pool, board).await?,
    })))
}

fn can_write(repo: &Value) -> bool {
    ["push", "maintain", "admin"].iter().any(|p| repo["permissions"][p] == true)
}

async fn repos(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>) -> ApiResult<Json<Vec<Value>>> {
    require_board_admin(&state, &user, board).await?;
    let token = github::user_token(&state.pool, user.id).await?;
    let installs = as_user(&state, user.id, &token, github::get_json("/user/installations?per_page=100", &token).await).await?;
    let mut out = Vec::new();
    for i in installs["installations"].as_array().into_iter().flatten() {
        let Some(id) = i["id"].as_i64() else { continue };
        for page in 1..=10 {
            let v = as_user(&state, user.id, &token, github::get_json(&format!("/user/installations/{id}/repositories?per_page=100&page={page}"), &token).await).await?;
            let list = v["repositories"].as_array().cloned().unwrap_or_default();
            out.extend(list.iter().filter(|r| can_write(r)).map(|r| json!({ "repo": r["full_name"], "private": r["private"], "issues": r["has_issues"] != false })));
            if list.len() < 100 {
                break;
            }
        }
    }
    out.sort_by_key(|r| r["repo"].as_str().unwrap_or_default().to_lowercase());
    Ok(Json(out))
}

async fn as_user<T>(state: &AppState, user: Uuid, token: &str, r: Result<T, GhError>) -> ApiResult<T> {
    match r {
        Err(GhError::Unauthorized) => {
            github::mark_broken(&state.pool, user, token).await;
            Err(ApiError::bad_request("github_reconnect"))
        }
        r => Ok(r?),
    }
}

fn valid_repo(repo: &str) -> bool {
    let ok = |s: &str| !s.is_empty() && s.len() <= 100 && s != "." && s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    matches!(repo.split('/').collect::<Vec<_>>().as_slice(), [owner, name] if ok(owner) && ok(name))
}

#[derive(Deserialize)]
struct LinkReq {
    repo: String,
    label: Option<String>,
    open_column_id: Uuid,
    done_column_id: Uuid,
}

async fn link(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>, Json(p): Json<LinkReq>) -> ApiResult<Json<BoardLink>> {
    let ws = require_board_admin(&state, &user, board).await?;
    let pool = &state.pool;
    let (private_to, columns): (Option<Uuid>, i64) =
        sqlx::query_as("SELECT b.private_to, (SELECT count(*) FROM board_columns c WHERE c.board_id = b.id AND c.id IN ($2, $3)) FROM boards b WHERE b.id = $1")
            .bind(board)
            .bind(p.open_column_id)
            .bind(p.done_column_id)
            .fetch_one(pool)
            .await?;
    if private_to.is_some() {
        return Err(ApiError::bad_request("personal_item"));
    }
    if columns != 2 {
        return Err(ApiError::bad_request("invalid_column"));
    }
    if !valid_repo(&p.repo) {
        return Err(ApiError::bad_request("github_not_found"));
    }
    let label = p.label.as_deref().map(str::trim).filter(|l| !l.is_empty());
    if label.is_some_and(|l| l.chars().count() > 100) {
        return Err(ApiError::bad_request("invalid_name"));
    }
    // L'application est commune à l'instance : c'est l'accès de la personne qui compte, pas celui de l'application,
    // sinon un espace pourrait lire les dépôts privés d'un autre.
    let token = github::user_token(pool, user.id).await?;
    let repo = as_user(&state, user.id, &token, github::get_json(&format!("/repos/{}", p.repo), &token).await).await?;
    if !can_write(&repo) {
        return Err(GhError::Forbidden.into());
    }
    if repo["has_issues"] == false {
        return Err(ApiError::bad_request("github_issues_disabled"));
    }
    let (Some(repo_id), Some(name)) = (repo["id"].as_i64(), repo["full_name"].as_str()) else { return Err(GhError::Other(200).into()) };
    github::new_repo_token(pool, repo_id, name).await?;

    let mut tx = pool.begin().await?;
    let n = sqlx::query(
        "INSERT INTO github_boards (board_id, repo_id, repo, private, label, open_column_id, linked_by) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING",
    )
    .bind(board)
    .bind(repo_id)
    .bind(name)
    .bind(repo["private"] != false)
    .bind(label)
    .bind(p.open_column_id)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(ApiError::Conflict("github_already_linked".into()));
    }
    let auto = json!({ "on_complete_move_to": p.done_column_id.to_string(), "auto_validate_on_move": true });
    let (bname, automations): (String, Value) =
        sqlx::query_as("UPDATE boards SET automations = automations || $2, updated_at = NOW() WHERE id = $1 RETURNING name, automations").bind(board).bind(auto).fetch_one(&mut *tx).await?;
    tx.commit().await?;
    state.emit(ws, json!({ "type": "BOARD_UPDATED", "board": { "id": board, "name": bname, "automations": automations } })).await;
    announce(&state, ws, board).await;
    spawn_sync(state.clone(), board);
    board_link(pool, board).await?.map(Json).ok_or(ApiError::NotFound)
}

async fn unlink(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = require_board_admin(&state, &user, board).await?;
    sqlx::query("DELETE FROM github_boards WHERE board_id = $1").bind(board).execute(&state.pool).await?;
    announce(&state, ws, board).await;
    Ok(StatusCode::NO_CONTENT)
}

async fn sync_now(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>) -> ApiResult<Json<BoardLink>> {
    let ws = crate::access::board_workspace_for(&state.pool, &user, board).await?;
    crate::access::require_perm(&state.pool, &user, ws, |p| p.boards >= crate::access::level::EDIT).await?;
    sync_board(&state, board).await?;
    board_link(&state.pool, board).await?.map(Json).ok_or(ApiError::NotFound)
}

// ---------------------------------------------------------------------------
// GitHub vers Looty
// ---------------------------------------------------------------------------

#[derive(sqlx::FromRow)]
struct Link {
    board_id: Uuid,
    workspace_id: Uuid,
    repo_id: i64,
    repo: String,
    label: Option<String>,
    open_column_id: Option<Uuid>,
    synced_until: Option<DateTime<Utc>>,
}

const LINK: &str = "SELECT g.board_id, b.workspace_id, g.repo_id, g.repo, g.label, g.open_column_id, g.synced_until FROM github_boards g JOIN boards b ON b.id = g.board_id";

async fn load_link(pool: &PgPool, board: Uuid) -> ApiResult<Option<Link>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("{LINK} WHERE g.board_id = $1"))).bind(board).fetch_optional(pool).await?)
}

/// Un passage à la fois par tableau, pour ne jamais créer deux fois la même tâche.
fn lock_of(board: Uuid) -> Arc<tokio::sync::Mutex<()>> {
    static L: OnceLock<DashMap<Uuid, Arc<tokio::sync::Mutex<()>>>> = OnceLock::new();
    L.get_or_init(DashMap::new).entry(board).or_default().clone()
}

struct Actor {
    id: i64,
    login: String,
}

fn actor_from(v: &Value) -> Option<Actor> {
    Some(Actor { id: v["id"].as_i64()?, login: v["login"].as_str()?.to_string() })
}

fn has_label(issue: &Value, label: Option<&str>) -> bool {
    let Some(want) = label else { return true };
    issue["labels"].as_array().into_iter().flatten().any(|l| l["name"].as_str().or(l.as_str()).is_some_and(|n| n.eq_ignore_ascii_case(want)))
}

fn spawn_sync(state: AppState, board: Uuid) {
    tokio::spawn(async move {
        // Deux passages : le second rattrape ce qui a changé pendant l'import.
        for _ in 0..2 {
            crate::bg::guard_result("github", sync_board(&state, board)).await;
        }
    });
}

/// Images : GitHub signe leur adresse pour cinq minutes, on remet la durable. Cases à cocher : le nettoyage les
/// retirerait avec leur état.
fn stable_html(html: &str) -> String {
    const SIGNED: &str = "https://private-user-images.githubusercontent.com/";
    let mut parts = html.split(SIGNED);
    let mut out = parts.next().unwrap_or_default().to_string();
    for part in parts {
        let (url, rest) = part.split_at(part.find(['"', '\'', '<', ' ']).unwrap_or(part.len()));
        let file = url.split('?').next().unwrap_or_default();
        let stem = file.rsplit_once('.').map_or(file, |f| f.0);
        match stem.len().checked_sub(36).and_then(|i| stem.get(i..)).and_then(|u| Uuid::parse_str(u).ok()) {
            Some(id) => out.push_str(&format!("https://github.com/user-attachments/assets/{id}")),
            None => out.push_str(&format!("{SIGNED}{url}")),
        }
        out.push_str(rest);
    }
    let mut parts = out.split("<input ");
    let mut text = parts.next().unwrap_or_default().to_string();
    for part in parts {
        let (tag, rest) = part.split_once('>').unwrap_or((part, ""));
        if tag.contains("checkbox") {
            text.push(if tag.contains("checked") { '☑' } else { '☐' });
        }
        text.push_str(rest);
    }
    text
}

/// Premier import (issues ouvertes), puis issues modifiées depuis le dernier passage.
pub(crate) async fn sync_board(state: &AppState, board: Uuid) -> ApiResult<()> {
    let lock = lock_of(board);
    let _one = lock.lock().await;
    let Some(link) = load_link(&state.pool, board).await? else { return Ok(()) };
    let r = pull(state, &link).await;
    let error = match &r {
        Ok(()) => None,
        Err(ApiError::BadRequest(m)) => Some(m.clone()),
        Err(e) => {
            tracing::error!("github: sync of {board}: {e:?}");
            Some("github_error".to_string())
        }
    };
    if error.as_deref() == Some("github_unauthorized") {
        github::forget_repo_token(link.repo_id);
    }
    let before: Option<Option<String>> =
        sqlx::query_scalar("WITH old AS (SELECT last_error FROM github_boards WHERE board_id = $1) UPDATE github_boards SET last_sync_at = NOW(), last_error = $2 WHERE board_id = $1 RETURNING (SELECT last_error FROM old)")
            .bind(board)
            .bind(&error)
            .fetch_optional(&state.pool)
            .await?;
    if link.synced_until.is_none() || before.flatten() != error {
        announce(state, link.workspace_id, board).await;
    }
    r
}

async fn pull(state: &AppState, link: &Link) -> ApiResult<()> {
    let token = github::repo_token(&state.pool, link.repo_id, &link.repo).await?;
    let started = Utc::now();
    let first = link.synced_until.is_none();
    let query = match link.synced_until {
        None => "state=open&sort=created&direction=asc".to_string(),
        Some(t) => format!("state=all&sort=updated&direction=asc&since={}", t.format("%Y-%m-%dT%H:%M:%SZ")),
    };
    // Une minute de marge pour les horloges : relire une issue est sans effet.
    let mut until = started - chrono::Duration::minutes(1);
    for page in 1..=MAX_PAGES {
        let v = github::get_json(&format!("/repos/{}/issues?{query}&per_page={PER_PAGE}&page={page}", link.repo), &token).await?;
        let list = v.as_array().cloned().unwrap_or_default();
        for issue in &list {
            apply_issue(state, link, &token, issue, None, first).await?;
        }
        if list.len() < PER_PAGE {
            break;
        }
        if page == MAX_PAGES && !first {
            until = list.last().and_then(|i| i["updated_at"].as_str()).and_then(|s| s.parse().ok()).unwrap_or(until);
        }
    }
    sqlx::query("UPDATE github_boards SET synced_until = $2 WHERE board_id = $1").bind(link.board_id).bind(until).execute(&state.pool).await?;
    Ok(())
}

async fn last_state_actor(repo: &str, token: &str, issue: &Value, closed: bool) -> Option<Actor> {
    if closed {
        if let Some(a) = actor_from(&issue["closed_by"]) {
            return Some(a);
        }
    }
    let url = format!("/repos/{repo}/issues/{}/events?per_page=100", issue["number"].as_i64()?);
    let (mut events, headers) = github::send(github::http().get(format!("{}{url}", github::api_base())).bearer_auth(token)).await.ok()?;
    // Les plus récents sont sur la dernière page.
    if let Some(n) = headers.get("link").and_then(|l| l.to_str().ok()).and_then(last_page) {
        events = github::get_json(&format!("{url}&page={n}"), token).await.ok()?;
    }
    let kind = if closed { "closed" } else { "reopened" };
    events.as_array()?.iter().rev().find(|e| e["event"] == kind).and_then(|e| actor_from(&e["actor"]))
}

fn last_page(link: &str) -> Option<u32> {
    let url = link.split(',').find(|p| p.contains("rel=\"last\""))?.split(['<', '>']).nth(1)?;
    reqwest::Url::parse(url).ok()?.query_pairs().find(|(k, _)| k == "page")?.1.parse().ok()
}

/// Met la tâche en accord avec l'issue ; la crée si elle est ouverte et n'a pas encore été importée.
async fn apply_issue(state: &AppState, link: &Link, token: &str, issue: &Value, actor: Option<Actor>, first: bool) -> ApiResult<()> {
    // L'API des issues renvoie aussi les pull requests.
    if issue.get("pull_request").is_some_and(|p| !p.is_null()) {
        return Ok(());
    }
    let pool = &state.pool;
    let (Some(number), Some(url)) = (issue["number"].as_i64(), issue["html_url"].as_str()) else { return Ok(()) };
    let closed = issue["state"] == "closed";
    let title: String = issue["title"].as_str().unwrap_or_default().trim().chars().take(MAX_TITLE).collect();
    let title = if title.is_empty() { format!("#{number}") } else { title };
    let html = crate::board::sanitize_rich_text(&stable_html(issue["body_html"].as_str().unwrap_or_default()));
    let description = Some(html.trim()).filter(|h| !h.is_empty());
    // Sur le texte d'origine : le HTML de GitHub contient des liens d'images signés, différents à chaque lecture.
    let hash = crate::access::hash_token(&format!("{title}\n{}", issue["body"].as_str().unwrap_or_default()));

    let known: Option<(Option<Uuid>, String)> =
        sqlx::query_as("SELECT task_id, content_hash FROM github_issues WHERE board_id = $1 AND number = $2").bind(link.board_id).bind(number).fetch_optional(pool).await?;
    let (task_id, old_hash) = match known {
        Some((Some(t), h)) => (t, h),
        Some((None, _)) => return Ok(()),
        None if closed || !has_label(issue, link.label.as_deref()) => return Ok(()),
        None => return create_task(state, link, number, url, &title, description, &hash, first).await,
    };

    // Table complète, corbeille comprise : une tâche restaurée est ainsi à jour.
    let (trashed, done, old_title, old_description): (bool, bool, String, Option<String>) =
        sqlx::query_as("SELECT deleted_at IS NOT NULL, is_completed, title, description FROM tasks_all WHERE id = $1").bind(task_id).fetch_one(pool).await?;
    let mut changed = false;
    if hash != old_hash {
        sqlx::query("UPDATE tasks_all SET title = $2, description = $3, updated_at = NOW() WHERE id = $1").bind(task_id).bind(&title).bind(description).execute(pool).await?;
        sqlx::query("UPDATE github_issues SET content_hash = $2, url = $3 WHERE task_id = $1").bind(task_id).bind(&hash).bind(url).execute(pool).await?;
        changed = old_title != title || old_description.as_deref() != description;
    }
    // Une liste a pu être lue avant qu'une personne termine la tâche dans Looty : on vérifie l'état du moment.
    let differs = done != closed && (actor.is_some() || (github::get_json(&format!("/repos/{}/issues/{number}", link.repo), token).await?["state"] == "closed") == closed);
    if differs {
        let actor = match actor {
            Some(a) => Some(a),
            None => last_state_actor(&link.repo, token, issue, closed).await,
        };
        let member: Option<Uuid> = match &actor {
            // Dans cet espace seulement : ailleurs, on ne révèle pas à qui est ce compte GitHub.
            Some(a) => sqlx::query_scalar("SELECT g.user_id FROM github_accounts g JOIN workspace_members m ON m.user_id = g.user_id::text WHERE g.github_id = $1 AND m.workspace_id = $2").bind(a.id).bind(link.workspace_id).fetch_optional(pool).await?,
            None => None,
        };
        sqlx::query("UPDATE github_issues SET state = $2, state_by = $3 WHERE task_id = $1")
            .bind(task_id)
            .bind(if closed { "closed" } else { "open" })
            .bind(actor.map(|a| a.login))
            .execute(pool)
            .await?;
        if trashed {
            sqlx::query("UPDATE tasks_all SET is_completed = $2 WHERE id = $1").bind(task_id).bind(closed).execute(pool).await?;
        } else {
            crate::board::set_completed_externally(state, link.board_id, task_id, closed, member, link.open_column_id).await?;
        }
        changed = true;
    }
    if changed && !trashed {
        crate::board::emit_task(state, link.workspace_id, "TASK_UPDATED", task_id).await;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn create_task(state: &AppState, link: &Link, number: i64, url: &str, title: &str, description: Option<&str>, hash: &str, first: bool) -> ApiResult<()> {
    let pool = &state.pool;
    let column: Option<Uuid> = sqlx::query_scalar("SELECT id FROM board_columns WHERE board_id = $1 ORDER BY (id = $2) IS TRUE DESC, position LIMIT 1")
        .bind(link.board_id)
        .bind(link.open_column_id)
        .fetch_optional(pool)
        .await?;
    let column = column.ok_or_else(|| ApiError::bad_request("board_has_no_column"))?;
    let position = crate::board::next_task_position(pool, column).await?;
    let mut tx = pool.begin().await?;
    let task: Uuid = sqlx::query_scalar("INSERT INTO tasks (column_id, title, description, position) VALUES ($1, $2, $3, $4) RETURNING id")
        .bind(column)
        .bind(title)
        .bind(description)
        .bind(position)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO github_issues (board_id, number, task_id, url, state, content_hash) VALUES ($1, $2, $3, $4, 'open', $5)")
        .bind(link.board_id)
        .bind(number)
        .bind(task)
        .bind(url)
        .bind(hash)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    // Premier import : un seul message à la fin, pas un par issue (ni autant de webhooks sortants).
    if !first {
        crate::board::emit_task(state, link.workspace_id, "TASK_CREATED", task).await;
    }
    Ok(())
}

pub(crate) fn on_issue_event(state: AppState, event: Value) {
    tokio::spawn(async move {
        // Laisse finir l'action de Looty dont ce message est peut-être l'écho : il n'y a alors plus rien à changer.
        tokio::time::sleep(Duration::from_secs(if cfg!(test) { 0 } else { 2 })).await;
        crate::bg::guard_result("github", issue_event(&state, &event)).await;
    });
}

pub(crate) async fn issue_event(state: &AppState, event: &Value) -> ApiResult<()> {
    let (Some(repo_id), Some(repo), Some(number)) = (event["repository"]["id"].as_i64(), event["repository"]["full_name"].as_str(), event["issue"]["number"].as_i64()) else {
        return Ok(());
    };
    sqlx::query("UPDATE github_boards SET repo = $2, private = COALESCE($3, private) WHERE repo_id = $1 AND (repo <> $2 OR private <> COALESCE($3, private))")
        .bind(repo_id)
        .bind(repo)
        .bind(event["repository"]["private"].as_bool())
        .execute(&state.pool)
        .await?;
    let links: Vec<Link> = sqlx::query_as(sqlx::AssertSqlSafe(format!("{LINK} WHERE g.repo_id = $1 AND g.synced_until IS NOT NULL"))).bind(repo_id).fetch_all(&state.pool).await?;
    for link in links {
        let lock = lock_of(link.board_id);
        let _one = lock.lock().await;
        if matches!(event["action"].as_str(), Some("deleted" | "transferred")) {
            detach(state, &link, number).await?;
            continue;
        }
        let token = github::repo_token(&state.pool, link.repo_id, &link.repo).await?;
        let issue = match github::get_json(&format!("/repos/{}/issues/{number}", link.repo), &token).await {
            Ok(i) => i,
            Err(GhError::NotFound) => {
                detach(state, &link, number).await?;
                continue;
            }
            Err(e) => return Err(e.into()),
        };
        // L'auteur du message n'est celui de l'état que si le message parle de l'état.
        let actor = matches!(event["action"].as_str(), Some("closed" | "reopened")).then(|| actor_from(&event["sender"])).flatten();
        apply_issue(state, &link, &token, &issue, actor, false).await?;
    }
    Ok(())
}

async fn detach(state: &AppState, link: &Link, number: i64) -> ApiResult<()> {
    let task: Option<Uuid> = sqlx::query_scalar(
        "UPDATE github_issues i SET task_id = NULL FROM github_issues old
         WHERE i.board_id = $1 AND i.number = $2 AND old.board_id = i.board_id AND old.number = i.number AND old.task_id IS NOT NULL RETURNING old.task_id",
    )
    .bind(link.board_id)
    .bind(number)
    .fetch_optional(&state.pool)
    .await?;
    if let Some(t) = task {
        crate::board::emit_task(state, link.workspace_id, "TASK_UPDATED", t).await;
    }
    Ok(())
}

/// Rattrapage : toutes les heures si un webhook est arrivé dans la semaine, sinon toutes les cinq minutes.
pub fn start_worker(state: AppState) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            crate::bg::tick("github");
            let Ok(Some(app)) = github::app(&state.pool).await else { continue };
            let minutes = if app.last_webhook_at.is_some_and(|t| t > Utc::now() - chrono::Duration::days(7)) { 60 } else { 5 };
            let due: Vec<Uuid> = sqlx::query_scalar("SELECT board_id FROM github_boards WHERE last_sync_at IS NULL OR last_sync_at < NOW() - make_interval(mins => $1) ORDER BY last_sync_at NULLS FIRST LIMIT 50")
                .bind(minutes)
                .fetch_all(&state.pool)
                .await
                .unwrap_or_default();
            for board in due {
                crate::bg::guard_result("github", sync_board(&state, board)).await;
            }
        }
    });
}
