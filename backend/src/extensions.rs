//! Extensions d'un tableau (GLOSSARY, ADR 0031) : modules fournis par Looty, actifs seulement là où on le choisit.

use axum::{
    extract::{Path, State},
    routing::{get, put},
    Json, Router,
};
use chrono::{DateTime, Utc};
use std::collections::HashMap;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

use crate::access::{board_workspace_for, level, require_perm, require_ws_admin, AuthUser};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

pub const GITHUB: &str = "github";
pub const EMAIL: &str = "email";
pub const WEBHOOK: &str = "webhook";
pub const WORKFLOW: &str = "workflow";
const ALL: [&str; 4] = [GITHUB, EMAIL, WEBHOOK, WORKFLOW];

/// Extensions qu'un modèle peut transmettre : un dépôt GitHub appartient à son tableau.
pub fn for_template(list: &[String]) -> Vec<String> {
    list.iter().filter(|k| k.as_str() != GITHUB && ALL.contains(&k.as_str())).cloned().collect()
}

pub async fn is_on(pool: &PgPool, board: Uuid, key: &str) -> ApiResult<bool> {
    Ok(sqlx::query_scalar("SELECT $2 = ANY(extensions) FROM boards WHERE id = $1").bind(board).bind(key).fetch_optional(pool).await?.unwrap_or(false))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/", get(list)).route("/{key}", put(set))
}

#[derive(Serialize, Debug, PartialEq)]
struct Extension {
    key: &'static str,
    active: bool,
    /// Pourquoi on ne peut pas l'activer.
    #[serde(skip_serializing_if = "Option::is_none")]
    blocked: Option<&'static str>,
    /// Nombre d'éléments configurés (dépôts GitHub reliés, webhooks entrants).
    #[serde(skip_serializing_if = "Option::is_none")]
    count: Option<i64>,
    /// Dernière activité connue (synchro GitHub, mail créé, webhook reçu).
    #[serde(skip_serializing_if = "Option::is_none")]
    last_activity_at: Option<DateTime<Utc>>,
    /// Ce qui ne marche pas en ce moment : synchro GitHub en échec, ou webhook dont le dernier message (24 h) a été refusé.
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

struct Ctx {
    board: Uuid,
    ws: Uuid,
    name: String,
    personal: bool,
    active: Vec<String>,
}

async fn board_ctx(pool: &PgPool, user: &AuthUser, board: Uuid) -> ApiResult<Ctx> {
    let ws = board_workspace_for(pool, user, board).await?;
    require_perm(pool, user, ws, |p| p.boards >= level::MANAGE).await?;
    let (name, personal, active) = sqlx::query_as("SELECT name, private_to IS NOT NULL, extensions FROM boards WHERE id = $1").bind(board).fetch_one(pool).await?;
    Ok(Ctx { board, ws, name, personal, active })
}

pub(crate) async fn status_of(pool: &PgPool, board: Uuid, key: &str, active: bool) -> ApiResult<(Option<i64>, Option<DateTime<Utc>>, Option<String>)> {
    match key {
        GITHUB if active => {
            let (count, last): (i64, Option<DateTime<Utc>>) = sqlx::query_as("SELECT count(*), MAX(last_sync_at) FROM github_boards WHERE board_id = $1").bind(board).fetch_one(pool).await?;
            let err: Option<String> = sqlx::query_scalar("SELECT last_error FROM github_boards WHERE board_id = $1 AND last_error IS NOT NULL LIMIT 1").bind(board).fetch_optional(pool).await?;
            Ok((Some(count), last, err))
        }
        EMAIL if active => {
            let last: Option<DateTime<Utc>> = sqlx::query_scalar("SELECT MAX(created_at) FROM mail_intake_messages WHERE board_id = $1 AND status = 'created'").bind(board).fetch_one(pool).await?;
            Ok((None, last, None))
        }
        WEBHOOK => {
            let (count, last): (i64, Option<DateTime<Utc>>) = sqlx::query_as("SELECT count(*), MAX(last_received_at) FROM board_hooks WHERE board_id = $1").bind(board).fetch_one(pool).await?;
            let err: Option<String> = if active {
                sqlx::query_scalar(
                    "SELECT m.reason FROM board_hooks h
                     CROSS JOIN LATERAL (SELECT id, status, reason, received_at FROM board_hook_messages WHERE hook_id = h.id ORDER BY id DESC LIMIT 1) m
                     WHERE h.board_id = $1 AND m.status = 'refused' AND m.reason IS NOT NULL AND m.received_at > NOW() - interval '24 hours'
                     ORDER BY m.id DESC LIMIT 1",
                )
                .bind(board)
                .fetch_optional(pool)
                .await?
            } else {
                None
            };
            Ok(((active || count > 0).then_some(count), active.then_some(last).flatten(), err))
        }
        WORKFLOW if active => {
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM board_columns WHERE board_id = $1 AND wip_limit IS NOT NULL").bind(board).fetch_one(pool).await?;
            Ok((Some(count), None, None))
        }
        _ => Ok((None, None, None)),
    }
}

async fn describe(pool: &PgPool, user: &AuthUser, ctx: &Ctx) -> ApiResult<Vec<Extension>> {
    let mut out = Vec::new();
    for key in ALL {
        let active = ctx.active.iter().any(|a| a == key);
        let blocked = match key {
            // Un tableau personnel ne se relie pas à un dépôt.
            GITHUB if ctx.personal => continue,
            GITHUB => match require_ws_admin(pool, user, ctx.ws).await {
                Ok(_) => crate::github::app(pool).await?.is_none().then_some("not_configured"),
                Err(ApiError::Forbidden) => Some("admins_only"),
                Err(e) => return Err(e),
            },
            WEBHOOK | WORKFLOW => None,
            _ => (!crate::mail_intake::config(pool).await?.is_some_and(|c| c.active())).then_some("not_configured"),
        };
        let (count, last_activity_at, error) = status_of(pool, ctx.board, key, active).await?;
        out.push(Extension { key, active, blocked, count, last_activity_at, error });
    }
    Ok(out)
}

async fn list(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>) -> ApiResult<Json<Vec<Extension>>> {
    let ctx = board_ctx(&state.pool, &user, board).await?;
    Ok(Json(describe(&state.pool, &user, &ctx).await?))
}

#[derive(Deserialize)]
struct SetReq {
    active: bool,
}

async fn set(State(state): State<AppState>, user: AuthUser, Path((board, key)): Path<(Uuid, String)>, Json(p): Json<SetReq>) -> ApiResult<Json<Vec<Extension>>> {
    let pool = &state.pool;
    let mut ctx = board_ctx(pool, &user, board).await?;
    let known = describe(pool, &user, &ctx).await?;
    let ext = known.iter().find(|e| e.key == key).ok_or(ApiError::NotFound)?;
    match ext.blocked {
        Some("admins_only") => return Err(ApiError::Forbidden),
        // Désactiver reste possible quand l'instance n'est plus configurée.
        Some(_) if p.active => return Err(ApiError::bad_request("extension_unavailable")),
        _ => {}
    }
    let mut tx = pool.begin().await?;
    let sql = if p.active {
        "UPDATE boards SET extensions = array_append(array_remove(extensions, $2), $2), updated_at = NOW() WHERE id = $1 RETURNING extensions, automations, stale_days"
    } else {
        "UPDATE boards SET extensions = array_remove(extensions, $2), updated_at = NOW() WHERE id = $1 RETURNING extensions, automations, stale_days"
    };
    // Cette ligne verrouillée, aucun dépôt ne peut être relié entre-temps (voir `github_sync::attach`).
    let (active, automations, stale_days): (Vec<String>, serde_json::Value, Option<i32>) = sqlx::query_as(sql).bind(board).bind(&key).fetch_one(&mut *tx).await?;
    let unlink = key == GITHUB && !p.active;
    if unlink {
        sqlx::query("DELETE FROM github_boards WHERE board_id = $1").bind(board).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    ctx.active = active;
    state.emit(ctx.ws, json!({ "type": "BOARD_UPDATED", "board": { "id": board, "name": ctx.name, "automations": automations, "extensions": ctx.active, "stale_days": stale_days } })).await;
    if unlink {
        crate::github_sync::announce(&state, ctx.ws, board).await;
    }
    Ok(Json(describe(pool, &user, &ctx).await?))
}

#[derive(Deserialize)]
pub struct WorkflowReq {
    pub stale_days: Option<i32>,
    #[serde(default)]
    pub limits: HashMap<Uuid, Option<i32>>,
}

fn validate_stale_days(v: Option<i32>) -> ApiResult<Option<i32>> {
    match v {
        Some(n) if !(1..=365).contains(&n) => Err(ApiError::bad_request("invalid_stale_days")),
        other => Ok(other),
    }
}

fn validate_wip_limit(v: Option<i32>) -> ApiResult<Option<i32>> {
    match v {
        Some(n) if !(1..=999).contains(&n) => Err(ApiError::bad_request("invalid_wip_limit")),
        other => Ok(other),
    }
}

/// Règle les seuils de l'extension « Flux de travail » (tâches dormantes et limites de colonnes).
pub async fn set_workflow(
    State(state): State<AppState>,
    user: AuthUser,
    Path(board_id): Path<Uuid>,
    Json(req): Json<WorkflowReq>,
) -> ApiResult<Json<serde_json::Value>> {
    let pool = &state.pool;
    let ctx = board_ctx(pool, &user, board_id).await?;
    let stale_days = validate_stale_days(req.stale_days)?;
    for &limit in req.limits.values() {
        validate_wip_limit(limit)?;
    }

    let mut tx = pool.begin().await?;
    let (exts, automations): (Vec<String>, serde_json::Value) = sqlx::query_as("SELECT extensions, automations FROM boards WHERE id = $1 FOR UPDATE")
        .bind(board_id)
        .fetch_one(&mut *tx)
        .await?;
    if !exts.iter().any(|k| k == WORKFLOW) {
        return Err(ApiError::bad_request("extension_off"));
    }
    let done_col = automations["on_complete_move_to"].as_str().and_then(|s| Uuid::parse_str(s).ok());
    if let Some(done) = done_col {
        if matches!(req.limits.get(&done), Some(Some(_))) {
            return Err(ApiError::bad_request("done_column_no_limit"));
        }
    }

    let board: crate::board::Board = sqlx::query_as(
        "UPDATE boards SET stale_days = $1, updated_at = NOW()
         WHERE id = $2 RETURNING id, workspace_id, name, automations, created_at, updated_at, private_to, extensions, stale_days",
    )
    .bind(stale_days)
    .bind(board_id)
    .fetch_one(&mut *tx)
    .await?;

    let mut changed_cols: Vec<crate::board::BoardColumn> = Vec::new();
    for (col_id, limit) in req.limits {
        let updated: Option<crate::board::BoardColumn> = sqlx::query_as(
            "UPDATE board_columns SET wip_limit = $1, updated_at = NOW()
             WHERE id = $2 AND board_id = $3 AND wip_limit IS DISTINCT FROM $1
             RETURNING id, board_id, name, position, created_at, updated_at, wip_limit",
        )
        .bind(limit)
        .bind(col_id)
        .bind(board_id)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(c) = updated {
            changed_cols.push(c);
        }
    }
    tx.commit().await?;

    state.emit(ctx.ws, json!({ "type": "BOARD_UPDATED", "board": &board })).await;
    for c in &changed_cols {
        state.emit(ctx.ws, json!({ "type": "COLUMN_UPDATED", "column": c })).await;
    }
    Ok(Json(json!({ "stale_days": board.stale_days, "updated_columns": changed_cols.len() })))
}

#[cfg(test)]
mod workflow_validation_tests {
    use super::*;

    #[test]
    fn validates_stale_days_and_wip_limit_bounds() {
        assert_eq!(validate_stale_days(None).unwrap(), None);
        assert_eq!(validate_stale_days(Some(1)).unwrap(), Some(1));
        assert_eq!(validate_stale_days(Some(14)).unwrap(), Some(14));
        assert_eq!(validate_stale_days(Some(365)).unwrap(), Some(365));
        assert!(validate_stale_days(Some(0)).is_err());
        assert!(validate_stale_days(Some(-3)).is_err());
        assert!(validate_stale_days(Some(366)).is_err());

        assert_eq!(validate_wip_limit(None).unwrap(), None);
        assert_eq!(validate_wip_limit(Some(1)).unwrap(), Some(1));
        assert_eq!(validate_wip_limit(Some(999)).unwrap(), Some(999));
        assert!(validate_wip_limit(Some(0)).is_err());
        assert!(validate_wip_limit(Some(-1)).is_err());
        assert!(validate_wip_limit(Some(1000)).is_err());
    }

    #[test]
    fn template_keeps_workflow_but_drops_github() {
        let kept = for_template(&[GITHUB.into(), EMAIL.into(), WEBHOOK.into(), WORKFLOW.into(), "unknown".into()]);
        assert_eq!(kept, vec![EMAIL, WEBHOOK, WORKFLOW]);
    }
}

#[cfg(test)]
mod workflow_db_tests {
    use super::*;
    use axum::{
        body::Body,
        http::Request,
        Router,
    };
    use serde_json::Value;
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
        ws: Uuid,
        board: Uuid,
        cols: Vec<Uuid>,
    }

    impl W {
        async fn new(pool: PgPool) -> W {
            crate::session_store::PgSessionStore::new(pool.clone()).migrate().await.unwrap();
            let state = AppState::new(pool.clone(), "https://looty.example.org".into());
            let ws: Uuid = sqlx::query_scalar("INSERT INTO workspaces (name) VALUES ('Team') RETURNING id").fetch_one(&pool).await.unwrap();
            let ana: Uuid = sqlx::query_scalar("INSERT INTO users (email, name) VALUES ('ana@example.org', 'ana') RETURNING id").fetch_one(&pool).await.unwrap();
            sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')").bind(ws).bind(ana.to_string()).execute(&pool).await.unwrap();
            let board: Uuid = sqlx::query_scalar("INSERT INTO boards (workspace_id, name) VALUES ($1, 'B') RETURNING id").bind(ws).fetch_one(&pool).await.unwrap();
            let mut cols = Vec::<Uuid>::new();
            for (i, c) in ["Todo", "Doing", "Done"].iter().enumerate() {
                cols.push(sqlx::query_scalar("INSERT INTO board_columns (board_id, name, position) VALUES ($1, $2, $3) RETURNING id").bind(board).bind(c).bind((i as f64 + 1.0) * 65536.0).fetch_one(&pool).await.unwrap());
            }
            let automations = json!({ "on_complete_move_to": cols[2].to_string() });
            sqlx::query("UPDATE boards SET automations = $1 WHERE id = $2").bind(&automations).bind(board).execute(&pool).await.unwrap();
            W { app: crate::app(state), pool, ana, ws, board, cols }
        }

        async fn call(&self, method: &str, uri: &str, body: Value) -> (u16, Value) {
            let mut r = Record { id: Id::default(), data: HashMap::from([(crate::access::SESSION_USER_KEY.to_string(), json!(self.ana))]), expiry_date: OffsetDateTime::now_utc() + Span::days(1) };
            crate::session_store::PgSessionStore::new(self.pool.clone()).create(&mut r).await.unwrap();
            let req = Request::builder()
                .method(method)
                .uri(uri)
                .header("cookie", format!("looty_session={}", r.id))
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap();
            let res = self.app.clone().oneshot(req).await.unwrap();
            let status = res.status().as_u16();
            let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
            (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
        }
    }

    #[sqlx::test]
    async fn completed_at_follows_completion_and_reaches_the_client(pool: PgPool) {
        let w = W::new(pool).await;
        let task: Uuid = sqlx::query_scalar("INSERT INTO tasks_all (column_id, title, position) VALUES ($1, 'T', 1.0) RETURNING id").bind(w.cols[0]).fetch_one(&w.pool).await.unwrap();
        let toggle = format!("/api/boards/tasks/{task}/toggle_validation");
        let (s, v) = w.call("PUT", &toggle, json!({})).await;
        assert_eq!(s, 200, "{v}");
        assert!(v["completed_at"].is_string(), "{v}");
        let (s, v) = w.call("PUT", &toggle, json!({})).await;
        assert_eq!(s, 200, "{v}");
        assert!(v["completed_at"].is_null(), "{v}");
    }

    #[sqlx::test]
    async fn trigger_resets_entered_column_at_only_on_column_change(pool: PgPool) {
        let w = W::new(pool).await;
        let past = Utc::now() - chrono::Duration::days(10);
        let task: Uuid = sqlx::query_scalar("INSERT INTO tasks_all (column_id, title, position, entered_column_at) VALUES ($1, 'T', 1.0, $2) RETURNING id")
            .bind(w.cols[0])
            .bind(past)
            .fetch_one(&w.pool)
            .await
            .unwrap();

        // Reordering within the same column preserves entered_column_at.
        sqlx::query("UPDATE tasks_all SET position = 2.0, column_id = $1 WHERE id = $2").bind(w.cols[0]).bind(task).execute(&w.pool).await.unwrap();
        let after_reorder: DateTime<Utc> = sqlx::query_scalar("SELECT entered_column_at FROM tasks WHERE id = $1").bind(task).fetch_one(&w.pool).await.unwrap();
        assert!((after_reorder - past).num_seconds().abs() < 1);

        // Moving to another column resets entered_column_at to NOW().
        sqlx::query("UPDATE tasks_all SET column_id = $1 WHERE id = $2").bind(w.cols[1]).bind(task).execute(&w.pool).await.unwrap();
        let after_move: DateTime<Utc> = sqlx::query_scalar("SELECT entered_column_at FROM tasks WHERE id = $1").bind(task).fetch_one(&w.pool).await.unwrap();
        assert!(after_move > past + chrono::Duration::days(9));
    }

    #[sqlx::test]
    async fn workflow_route_enforces_extension_state_done_column_and_preserves_settings(pool: PgPool) {
        let w = W::new(pool).await;
        let wf_uri = format!("/api/boards/{}/workflow", w.board);

        // Refused while extension is off.
        let (s, v) = w.call("PUT", &wf_uri, json!({ "stale_days": 7, "limits": {} })).await;
        assert_eq!((s, v["error"].as_str()), (400, Some("extension_off")));

        // Turn on.
        assert_eq!(w.call("PUT", &format!("/api/boards/{}/extensions/workflow", w.board), json!({ "active": true })).await.0, 200);

        // Reject limit on done column.
        let done_limits = HashMap::from([(w.cols[2].to_string(), 5)]);
        let (s, v) = w.call("PUT", &wf_uri, json!({ "stale_days": 7, "limits": done_limits })).await;
        assert_eq!((s, v["error"].as_str()), (400, Some("done_column_no_limit")));

        // Save valid settings.
        let valid_limits = HashMap::from([(w.cols[0].to_string(), 3), (w.cols[1].to_string(), 2)]);
        let (s, _) = w.call("PUT", &wf_uri, json!({ "stale_days": 7, "limits": valid_limits })).await;
        assert_eq!(s, 200);

        // Disable and re-enable: settings are preserved.
        assert_eq!(w.call("PUT", &format!("/api/boards/{}/extensions/workflow", w.board), json!({ "active": false })).await.0, 200);
        let (s, v) = w.call("PUT", &wf_uri, json!({ "stale_days": 21, "limits": {} })).await;
        assert_eq!((s, v["error"].as_str()), (400, Some("extension_off")));
        assert_eq!(w.call("PUT", &format!("/api/boards/{}/extensions/workflow", w.board), json!({ "active": true })).await.0, 200);

        let stale: Option<i32> = sqlx::query_scalar("SELECT stale_days FROM boards WHERE id = $1").bind(w.board).fetch_one(&w.pool).await.unwrap();
        let limit: Option<i32> = sqlx::query_scalar("SELECT wip_limit FROM board_columns WHERE id = $1").bind(w.cols[1]).fetch_one(&w.pool).await.unwrap();
        assert_eq!((stale, limit), (Some(7), Some(2)));

        // Switching done column clears its wip_limit.
        let (s, _) = w.call("PUT", &format!("/api/boards/{}", w.board), json!({ "automations": { "on_complete_move_to": w.cols[1].to_string() } })).await;
        assert_eq!(s, 200);
        let cleared: Option<i32> = sqlx::query_scalar("SELECT wip_limit FROM board_columns WHERE id = $1").bind(w.cols[1]).fetch_one(&w.pool).await.unwrap();
        assert_eq!(cleared, None);
    }

    #[sqlx::test]
    async fn templates_preserve_workflow_only_when_active(pool: PgPool) {
        let w = W::new(pool).await;
        sqlx::query("UPDATE boards SET stale_days = 10 WHERE id = $1").bind(w.board).execute(&w.pool).await.unwrap();
        sqlx::query("UPDATE board_columns SET wip_limit = 4 WHERE id = $1").bind(w.cols[0]).execute(&w.pool).await.unwrap();

        // While workflow is off, template omits stale_days and wip_limit.
        let (s, off_tpl) = w.call("POST", &format!("/api/workspaces/{}/templates", w.ws), json!({ "kind": "board", "source_id": w.board, "name": "Off" })).await;
        assert_eq!(s, 200);
        let off_id = off_tpl["id"].as_str().unwrap();
        let (s, b_off) = w.call("POST", &format!("/api/workspaces/{}/boards", w.ws), json!({ "name": "From Off", "template_id": off_id })).await;
        assert_eq!(s, 200);
        let b_off_id = Uuid::parse_str(b_off["id"].as_str().unwrap()).unwrap();
        let off_limits: Vec<Option<i32>> = sqlx::query_scalar("SELECT wip_limit FROM board_columns WHERE board_id = $1 ORDER BY position").bind(b_off_id).fetch_all(&w.pool).await.unwrap();
        assert!(off_limits.iter().all(|l| l.is_none()));

        // Turn workflow on: template preserves extension, stale_days, and non-done wip_limit.
        assert_eq!(w.call("PUT", &format!("/api/boards/{}/extensions/workflow", w.board), json!({ "active": true })).await.0, 200);
        let (s, on_tpl) = w.call("POST", &format!("/api/workspaces/{}/templates", w.ws), json!({ "kind": "board", "source_id": w.board, "name": "On" })).await;
        assert_eq!(s, 200);
        let on_id = on_tpl["id"].as_str().unwrap();
        let (s, b_on) = w.call("POST", &format!("/api/workspaces/{}/boards", w.ws), json!({ "name": "From On", "template_id": on_id })).await;
        assert_eq!(s, 200);
        let b_on_id = Uuid::parse_str(b_on["id"].as_str().unwrap()).unwrap();
        let (exts, stale): (Vec<String>, Option<i32>) = sqlx::query_as("SELECT extensions, stale_days FROM boards WHERE id = $1").bind(b_on_id).fetch_one(&w.pool).await.unwrap();
        let on_limits: Vec<Option<i32>> = sqlx::query_scalar("SELECT wip_limit FROM board_columns WHERE board_id = $1 ORDER BY position").bind(b_on_id).fetch_all(&w.pool).await.unwrap();
        assert!(exts.contains(&WORKFLOW.to_string()));
        assert_eq!(stale, Some(10));
        assert_eq!(on_limits, vec![Some(4), None, None]);
    }
}
