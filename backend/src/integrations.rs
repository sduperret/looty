//! Adresses que des services extérieurs appellent : webhooks reçus et MCP (ADR 0032).

use axum::{routing::post, Router};

use crate::state::AppState;

pub const GITHUB: &str = "/api/hooks/github";
pub const MCP: &str = "/api/mcp";

pub fn routes() -> Router<AppState> {
    Router::new().route("/github", post(crate::github::webhook)).nest("/board", crate::board_hooks::public_routes())
}
