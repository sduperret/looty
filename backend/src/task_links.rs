//! Liens d'une tâche, affichés avec ses pièces jointes (ADR 0033).

use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{delete, get},
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::access::{level, require_perm, task_ctx_for, AuthUser};
use crate::board::{log_activity, require_task_edit};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const MAX_LINKS: i64 = 100;

pub fn routes() -> Router<AppState> {
    Router::new().route("/tasks/{task_id}/links", get(list).post(create)).route("/tasks/{task_id}/links/{link_id}", delete(remove))
}

#[derive(Serialize, sqlx::FromRow)]
struct TaskLink {
    id: Uuid,
    name: String,
    url: String,
    created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
struct NewLink {
    name: String,
    url: String,
}

fn clean_url(raw: &str) -> ApiResult<String> {
    let invalid = || ApiError::bad_request("task_link_invalid");
    let url = reqwest::Url::parse(raw.trim()).map_err(|_| invalid())?;
    let ok = matches!(url.scheme(), "http" | "https") && url.host_str().is_some() && url.username().is_empty() && url.password().is_none() && url.as_str().len() <= 4096;
    if ok { Ok(url.into()) } else { Err(invalid()) }
}

async fn list(State(state): State<AppState>, user: AuthUser, Path(task_id): Path<Uuid>) -> ApiResult<Json<Vec<TaskLink>>> {
    let ctx = task_ctx_for(&state.pool, &user, task_id).await?;
    require_perm(&state.pool, &user, ctx.workspace_id, |p| p.boards >= level::READ).await?;
    Ok(Json(sqlx::query_as("SELECT id, name, url, created_at FROM task_links WHERE task_id = $1 ORDER BY created_at DESC").bind(task_id).fetch_all(&state.pool).await?))
}

async fn create(State(state): State<AppState>, user: AuthUser, Path(task_id): Path<Uuid>, Json(b): Json<NewLink>) -> ApiResult<Json<TaskLink>> {
    let ctx = require_task_edit(&state.pool, &user, task_id).await?;
    let url = clean_url(&b.url)?;
    let name: String = b.name.chars().filter(|c| !c.is_control()).take(255).collect();
    let name = if name.trim().is_empty() { url.clone() } else { name.trim().to_string() };
    let link: TaskLink = sqlx::query_as(
        "INSERT INTO task_links (task_id, created_by, name, url) SELECT $1, $2, $3, $4 WHERE (SELECT count(*) FROM task_links WHERE task_id = $1) < $5
         RETURNING id, name, url, created_at",
    )
    .bind(task_id)
    .bind(user.id)
    .bind(&name)
    .bind(&url)
    .bind(MAX_LINKS)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::bad_request("task_link_too_many"))?;
    log_activity(&state.pool, task_id, user.id, "upload_attachment", None, Some(serde_json::json!({ "filename": link.name }))).await;
    changed(&state, ctx.workspace_id, task_id).await;
    Ok(Json(link))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path((task_id, link_id)): Path<(Uuid, Uuid)>) -> ApiResult<StatusCode> {
    let ctx = require_task_edit(&state.pool, &user, task_id).await?;
    let done = sqlx::query("DELETE FROM task_links WHERE id = $1 AND task_id = $2").bind(link_id).bind(task_id).execute(&state.pool).await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    changed(&state, ctx.workspace_id, task_id).await;
    Ok(StatusCode::NO_CONTENT)
}

async fn changed(state: &AppState, workspace_id: Uuid, task_id: Uuid) {
    state.emit(workspace_id, serde_json::json!({ "type": "TASK_ATTACHMENTS_UPDATED", "task_id": task_id })).await;
}

#[cfg(test)]
mod tests {
    use super::clean_url;

    #[test]
    fn only_web_addresses_without_credentials_become_links() {
        for ok in ["https://cloud.example.org/f/42", " http://nas.local/a%20b.pdf "] {
            assert!(clean_url(ok).is_ok(), "{ok}");
        }
        for ko in ["javascript:alert(1)", "data:text/html,x", "/uploads/a.pdf", "https://ana:pw@cloud.example.org/f/42", "file:///etc/passwd"] {
            assert!(clean_url(ko).is_err(), "{ko}");
        }
    }
}
