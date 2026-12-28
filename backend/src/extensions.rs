//! Extensions d'un tableau (GLOSSARY, ADR 0031) : modules fournis par Looty, actifs seulement là où on le choisit.

use axum::{
    extract::{Path, State},
    routing::{get, put},
    Json, Router,
};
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
const ALL: [&str; 3] = [GITHUB, EMAIL, WEBHOOK];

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
}

struct Ctx {
    ws: Uuid,
    name: String,
    personal: bool,
    active: Vec<String>,
}

async fn board_ctx(pool: &PgPool, user: &AuthUser, board: Uuid) -> ApiResult<Ctx> {
    let ws = board_workspace_for(pool, user, board).await?;
    require_perm(pool, user, ws, |p| p.boards >= level::MANAGE).await?;
    let (name, personal, active) = sqlx::query_as("SELECT name, private_to IS NOT NULL, extensions FROM boards WHERE id = $1").bind(board).fetch_one(pool).await?;
    Ok(Ctx { ws, name, personal, active })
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
            WEBHOOK => None,
            _ => (!crate::mail_intake::config(pool).await?.is_some_and(|c| c.active())).then_some("not_configured"),
        };
        out.push(Extension { key, active, blocked });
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
        "UPDATE boards SET extensions = array_append(array_remove(extensions, $2), $2), updated_at = NOW() WHERE id = $1 RETURNING extensions, automations"
    } else {
        "UPDATE boards SET extensions = array_remove(extensions, $2), updated_at = NOW() WHERE id = $1 RETURNING extensions, automations"
    };
    // Cette ligne verrouillée, aucun dépôt ne peut être relié entre-temps (voir `github_sync::attach`).
    let (active, automations): (Vec<String>, serde_json::Value) = sqlx::query_as(sql).bind(board).bind(&key).fetch_one(&mut *tx).await?;
    let unlink = key == GITHUB && !p.active;
    if unlink {
        sqlx::query("DELETE FROM github_boards WHERE board_id = $1").bind(board).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    ctx.active = active;
    state.emit(ctx.ws, json!({ "type": "BOARD_UPDATED", "board": { "id": board, "name": ctx.name, "automations": automations, "extensions": ctx.active } })).await;
    if unlink {
        crate::github_sync::announce(&state, ctx.ws, board).await;
    }
    Ok(Json(describe(pool, &user, &ctx).await?))
}
