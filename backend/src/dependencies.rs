//! Dépendances entre tâches (GLOSSARY, ADR 0030) : « bloquée par ». Elles avertissent sans rien interdire.

use std::collections::HashMap;

use axum::{
    extract::{Path, State},
    Json,
};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

use crate::access::{level, require_perm, task_ctx_for, AuthUser};
use crate::board::{emit_task, load_task_enriched, log_activity, TaskWithEnrichment};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const MAX_BLOCKERS: i64 = 50;

/// L'autre bout d'un lien, parfois dans un autre tableau.
#[derive(Serialize, sqlx::FromRow, Clone, Debug, PartialEq)]
pub struct TaskRef {
    pub id: Uuid,
    pub title: String,
    pub is_completed: bool,
    pub board_id: Uuid,
}

#[derive(Default)]
pub struct Links {
    pub blocked_by: Vec<TaskRef>,
    pub blocks: Vec<TaskRef>,
}

#[derive(sqlx::FromRow)]
struct LinkRow {
    of: Uuid,
    #[sqlx(flatten)]
    other: TaskRef,
}

/// Liens d'une tâche, tels que tous ceux qui la voient peuvent les voir (le résultat est diffusé à l'espace).
pub async fn links_of(pool: &PgPool, task: Uuid) -> ApiResult<Links> {
    let blocked_by = sqlx::query_as(
        "SELECT o.id, o.title, o.is_completed, c.board_id FROM live_task_dependencies d
         JOIN tasks o ON o.id = d.blocker_id JOIN board_columns c ON c.id = o.column_id WHERE d.task_id = $1 ORDER BY o.title, o.id",
    )
    .bind(task)
    .fetch_all(pool)
    .await?;
    let blocks = sqlx::query_as(
        "SELECT o.id, o.title, o.is_completed, c.board_id FROM live_task_dependencies d
         JOIN tasks o ON o.id = d.task_id JOIN board_columns c ON c.id = o.column_id JOIN tasks t ON t.id = d.blocker_id
         WHERE d.blocker_id = $1 AND (o.private_to IS NULL OR o.private_to = t.private_to) ORDER BY o.title, o.id",
    )
    .bind(task)
    .fetch_all(pool)
    .await?;
    Ok(Links { blocked_by, blocks })
}

/// Liens de toutes les tâches d'un tableau, pour une personne.
pub async fn links_of_board(pool: &PgPool, board: Uuid, viewer: Uuid) -> ApiResult<HashMap<Uuid, Links>> {
    let mut out: HashMap<Uuid, Links> = HashMap::new();
    let blocked_by: Vec<LinkRow> = sqlx::query_as(
        "SELECT t.id AS of, o.id, o.title, o.is_completed, oc.board_id FROM board_columns c
         JOIN tasks t ON t.column_id = c.id JOIN live_task_dependencies d ON d.task_id = t.id
         JOIN tasks o ON o.id = d.blocker_id JOIN board_columns oc ON oc.id = o.column_id WHERE c.board_id = $1 ORDER BY o.title, o.id",
    )
    .bind(board)
    .fetch_all(pool)
    .await?;
    for r in blocked_by {
        out.entry(r.of).or_default().blocked_by.push(r.other);
    }
    let blocks: Vec<LinkRow> = sqlx::query_as(
        "SELECT t.id AS of, o.id, o.title, o.is_completed, oc.board_id FROM board_columns c
         JOIN tasks t ON t.column_id = c.id JOIN live_task_dependencies d ON d.blocker_id = t.id
         JOIN tasks o ON o.id = d.task_id JOIN board_columns oc ON oc.id = o.column_id
         WHERE c.board_id = $1 AND (o.private_to IS NULL OR o.private_to = $2) ORDER BY o.title, o.id",
    )
    .bind(board)
    .bind(viewer)
    .fetch_all(pool)
    .await?;
    for r in blocks {
        out.entry(r.of).or_default().blocks.push(r.other);
    }
    Ok(out)
}

pub async fn add_blocker(State(state): State<AppState>, user: AuthUser, Path((task, blocker)): Path<(Uuid, Uuid)>) -> ApiResult<Json<TaskWithEnrichment>> {
    let pool = &state.pool;
    let ctx = task_ctx_for(pool, &user, task).await?;
    require_perm(pool, &user, ctx.workspace_id, |p| p.boards >= level::EDIT).await?;
    if task == blocker || task_ctx_for(pool, &user, blocker).await?.workspace_id != ctx.workspace_id {
        return Err(ApiError::bad_request("invalid_blocker"));
    }
    let mut tx = pool.begin().await?;
    // Deux ajouts croisés formeraient une boucle.
    sqlx::query("SELECT 1 FROM workspaces WHERE id = $1 FOR NO KEY UPDATE").bind(ctx.workspace_id).execute(&mut *tx).await?;
    let (personal, family, loops, count): (bool, bool, bool, i64) = sqlx::query_as(
        "WITH RECURSIVE
           up AS (SELECT id, parent_id FROM tasks_all WHERE id IN ($1, $2) UNION SELECT p.id, p.parent_id FROM tasks_all p JOIN up ON p.id = up.parent_id),
           above AS (SELECT $1::uuid AS id, $1::uuid AS from_id UNION SELECT $2, $2
                     UNION SELECT up.parent_id, above.from_id FROM above JOIN up ON up.id = above.id WHERE up.parent_id IS NOT NULL),
           needs AS (SELECT $2::uuid AS id UNION SELECT d.blocker_id FROM task_dependencies d JOIN needs ON d.task_id = needs.id)
         SELECT EXISTS(SELECT 1 FROM tasks b JOIN tasks t ON t.id = $1 WHERE b.id = $2 AND b.private_to IS NOT NULL AND b.private_to IS DISTINCT FROM t.private_to),
                EXISTS(SELECT 1 FROM above WHERE (id = $1 AND from_id = $2) OR (id = $2 AND from_id = $1)),
                EXISTS(SELECT 1 FROM needs WHERE id = $1),
                (SELECT count(*) FROM task_dependencies WHERE task_id = $1 AND blocker_id <> $2)",
    )
    .bind(task)
    .bind(blocker)
    .fetch_one(&mut *tx)
    .await?;
    if personal {
        return Err(ApiError::bad_request("personal_blocker"));
    }
    if family {
        return Err(ApiError::bad_request("blocker_family"));
    }
    if loops {
        return Err(ApiError::bad_request("blocker_loop"));
    }
    if count >= MAX_BLOCKERS {
        return Err(ApiError::bad_request("too_many_blockers"));
    }
    let added = sqlx::query("INSERT INTO task_dependencies (task_id, blocker_id, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
        .bind(task)
        .bind(blocker)
        .bind(user.id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    tx.commit().await?;
    if added > 0 {
        changed(&state, ctx.workspace_id, task, blocker, user.id, "add_blocker").await?;
    }
    Ok(Json(load_task_enriched(pool, task).await?))
}

pub async fn remove_blocker(State(state): State<AppState>, user: AuthUser, Path((task, blocker)): Path<(Uuid, Uuid)>) -> ApiResult<Json<TaskWithEnrichment>> {
    let pool = &state.pool;
    let ctx = task_ctx_for(pool, &user, task).await?;
    require_perm(pool, &user, ctx.workspace_id, |p| p.boards >= level::EDIT).await?;
    let removed = sqlx::query(
        "DELETE FROM task_dependencies d WHERE d.task_id = $1 AND d.blocker_id = $2
           AND EXISTS(SELECT 1 FROM live_task_dependencies l WHERE l.task_id = d.task_id AND l.blocker_id = d.blocker_id)",
    )
    .bind(task)
    .bind(blocker)
    .execute(pool)
    .await?
    .rows_affected();
    if removed > 0 {
        changed(&state, ctx.workspace_id, task, blocker, user.id, "remove_blocker").await?;
    }
    Ok(Json(load_task_enriched(pool, task).await?))
}

async fn changed(state: &AppState, ws: Uuid, task: Uuid, blocker: Uuid, actor: Uuid, what: &str) -> ApiResult<()> {
    let title: Option<String> = sqlx::query_scalar("SELECT title FROM tasks WHERE id = $1").bind(blocker).fetch_optional(&state.pool).await?;
    let value = Some(serde_json::json!({ "title": title, "task_id": blocker }));
    let (old, new) = if what == "add_blocker" { (None, value) } else { (value, None) };
    log_activity(&state.pool, task, actor, what, old, new).await;
    emit_task(state, ws, "TASK_UPDATED", task).await;
    emit_task(state, ws, "TASK_UPDATED", blocker).await;
    Ok(())
}

/// Tâches liées à celles-ci, dans les deux sens.
pub async fn neighbours(pool: &PgPool, tasks: &[Uuid]) -> Vec<Uuid> {
    sqlx::query_scalar(
        "SELECT blocker_id FROM task_dependencies WHERE task_id = ANY($1) AND blocker_id <> ALL($1)
         UNION SELECT task_id FROM task_dependencies WHERE blocker_id = ANY($1) AND task_id <> ALL($1)",
    )
    .bind(tasks)
    .fetch_all(pool)
    .await
    .unwrap_or_default()
}

/// Ces tâches affichent un lien qui vient de changer (corbeille, partage, tableau) : elles sont renvoyées aux clients.
pub async fn refresh(state: &AppState, ws: Uuid, tasks: &[Uuid]) {
    for &t in tasks {
        emit_task(state, ws, "TASK_UPDATED", t).await;
    }
}

/// La tâche vient d'être terminée ou rouverte : celles qu'elle bloque suivent, et les personnes assignées
/// apprennent que plus rien ne les retient. `login` : auteur connu seulement de GitHub.
pub async fn completion_changed(state: &AppState, ws: Uuid, task: Uuid, done: bool, actor: Option<Uuid>, login: Option<&str>) {
    let pool = &state.pool;
    let blocked: Vec<(Uuid, String, Uuid, bool)> = sqlx::query_as(
        "SELECT t.id, t.title, c.board_id,
                NOT t.is_completed AND NOT EXISTS(SELECT 1 FROM live_task_dependencies l JOIN tasks b ON b.id = l.blocker_id WHERE l.task_id = t.id AND NOT b.is_completed)
         FROM live_task_dependencies d JOIN tasks t ON t.id = d.task_id JOIN board_columns c ON c.id = t.column_id WHERE d.blocker_id = $1",
    )
    .bind(task)
    .fetch_all(pool)
    .await
    .unwrap_or_default();
    for (id, title, board, free) in blocked {
        emit_task(state, ws, "TASK_UPDATED", id).await;
        if !(done && free) {
            continue;
        }
        let assignees: Vec<String> = sqlx::query_scalar("SELECT user_id FROM task_assignees WHERE task_id = $1").bind(id).fetch_all(pool).await.unwrap_or_default();
        for a in assignees.iter().filter_map(|a| Uuid::parse_str(a).ok()) {
            let data = crate::board::signed_by(serde_json::json!({ "title": title, "board_id": board }), actor, login);
            crate::notifications::notify(pool, &state.hub, ws, a, actor, "unblocked", &format!("task:{id}"), data).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use serde_json::{json, Value};
    use tower::ServiceExt;

    struct W {
        app: axum::Router,
        pool: PgPool,
        ws: Uuid,
        board: Uuid,
        todo: Uuid,
        done: Uuid,
        ana: Uuid,
        bob: Uuid,
        t_ana: String,
        t_bob: String,
    }

    impl W {
        async fn new(pool: PgPool) -> W {
            crate::session_store::PgSessionStore::new(pool.clone()).migrate().await.unwrap();
            let app = crate::app(AppState::new(pool.clone(), "http://localhost".into()));
            let ws: Uuid = sqlx::query_scalar("INSERT INTO workspaces (name) VALUES ('W') RETURNING id").fetch_one(&pool).await.unwrap();
            let (ana, t_ana) = person(&pool, ws, "ana", "owner").await;
            let (bob, t_bob) = person(&pool, ws, "bob", "member").await;
            let (board, todo, done) = board(&pool, ws, "Main").await;
            W { app, pool, ws, board, todo, done, ana, bob, t_ana, t_bob }
        }
        async fn call(&self, token: &str, method: &str, path: &str, body: Value) -> (u16, Value) {
            let req = Request::builder().method(method).uri(path).header("content-type", "application/json").header("authorization", format!("Bearer {token}"));
            let res = self.app.clone().oneshot(req.body(Body::from(body.to_string())).unwrap()).await.unwrap();
            let status = res.status().as_u16();
            let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
            (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
        }
        async fn task(&self, column: Uuid, title: &str) -> Uuid {
            sqlx::query_scalar("INSERT INTO tasks (column_id, title, position) VALUES ($1, $2, 1) RETURNING id").bind(column).bind(title).fetch_one(&self.pool).await.unwrap()
        }
        async fn link(&self, task: Uuid, blocker: Uuid) -> (u16, Value) {
            self.call(&self.t_ana, "PUT", &format!("/api/boards/tasks/{task}/blockers/{blocker}"), Value::Null).await
        }
        async fn exec(&self, sql: &'static str, a: Uuid, b: Uuid) {
            sqlx::query(sql).bind(a).bind(b).execute(&self.pool).await.unwrap();
        }
        /// Titres de `blocked_by` et de `blocks`, vus dans le tableau.
        async fn seen(&self, token: &str, task: Uuid) -> (Vec<String>, Vec<String>) {
            let (_, b) = self.call(token, "GET", &format!("/api/boards/{}", self.board), Value::Null).await;
            let t = b["columns"].as_array().unwrap().iter().flat_map(|c| c["tasks"].as_array().unwrap()).find(|t| t["id"] == json!(task)).unwrap().clone();
            (titles(&t["blocked_by"]), titles(&t["blocks"]))
        }
        async fn told(&self, who: Uuid) -> i64 {
            sqlx::query_scalar("SELECT count(*) FROM notifications WHERE kind = 'unblocked' AND user_id = $1").bind(who).fetch_one(&self.pool).await.unwrap()
        }
    }

    fn titles(v: &Value) -> Vec<String> {
        v.as_array().unwrap().iter().map(|x| x["title"].as_str().unwrap().to_string()).collect()
    }

    async fn person(pool: &PgPool, ws: Uuid, name: &str, role: &str) -> (Uuid, String) {
        let id: Uuid = sqlx::query_scalar("INSERT INTO users (email, name) VALUES ($1 || '@example.org', $1) RETURNING id").bind(name).fetch_one(pool).await.unwrap();
        sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)").bind(ws).bind(id.to_string()).bind(role).execute(pool).await.unwrap();
        let raw = format!("looty_{}", Uuid::new_v4().simple());
        sqlx::query("INSERT INTO api_tokens (user_id, name, token_hash, scope, access) VALUES ($1, 't', $2, 'api', 'write')").bind(id).bind(crate::access::hash_token(&raw)).execute(pool).await.unwrap();
        (id, raw)
    }

    /// Tableau avec une colonne « à faire » et une colonne « terminé » qui termine ce qu'on y dépose.
    async fn board(pool: &PgPool, ws: Uuid, name: &str) -> (Uuid, Uuid, Uuid) {
        let b: Uuid = sqlx::query_scalar("INSERT INTO boards (workspace_id, name) VALUES ($1, $2) RETURNING id").bind(ws).bind(name).fetch_one(pool).await.unwrap();
        let mut cols = Vec::new();
        for (i, n) in ["Todo", "Done"].iter().enumerate() {
            cols.push(sqlx::query_scalar::<_, Uuid>("INSERT INTO board_columns (board_id, name, position) VALUES ($1, $2, $3) RETURNING id").bind(b).bind(n).bind(i as f64).fetch_one(pool).await.unwrap());
        }
        sqlx::query("UPDATE boards SET automations = $2 WHERE id = $1").bind(b).bind(json!({ "on_complete_move_to": cols[1], "auto_validate_on_move": true })).execute(pool).await.unwrap();
        (b, cols[0], cols[1])
    }

    #[sqlx::test]
    async fn a_link_shows_on_both_sides_and_can_be_removed(pool: PgPool) {
        let w = W::new(pool).await;
        let (plan, build) = (w.task(w.todo, "Plan").await, w.task(w.todo, "Build").await);
        let (status, t) = w.link(build, plan).await;
        assert_eq!(status, 200, "{t}");
        assert_eq!((titles(&t["blocked_by"]), &t["blocked_by"][0]["board_id"]), (vec!["Plan".to_string()], &json!(w.board)));
        assert_eq!(w.link(build, plan).await.0, 200, "adding twice changes nothing");
        assert_eq!(w.seen(&w.t_bob, build).await, (vec!["Plan".into()], vec![]));
        assert_eq!(w.seen(&w.t_bob, plan).await, (vec![], vec!["Build".into()]));
        assert_eq!(w.call(&w.t_ana, "DELETE", &format!("/api/boards/tasks/{build}/blockers/{plan}"), Value::Null).await.0, 200);
        assert_eq!(w.seen(&w.t_bob, build).await, (vec![], vec![]));
        let log: Vec<String> = sqlx::query_scalar("SELECT activity_type FROM task_activities WHERE task_id = $1 ORDER BY created_at").bind(build).fetch_all(&w.pool).await.unwrap();
        assert_eq!(log, ["add_blocker", "remove_blocker"]);
    }

    #[sqlx::test]
    async fn loops_family_and_other_spaces_are_refused(pool: PgPool) {
        let w = W::new(pool).await;
        let (a, b, c) = (w.task(w.todo, "A").await, w.task(w.todo, "B").await, w.task(w.todo, "C").await);
        assert_eq!(w.link(a, a).await, (400, json!({ "error": "invalid_blocker" })));
        assert_eq!((w.link(b, a).await.0, w.link(c, b).await.0), (200, 200));
        assert_eq!(w.link(a, c).await.1["error"], "blocker_loop");
        let (child, grandchild) = (w.task(w.todo, "Child").await, w.task(w.todo, "Grandchild").await);
        w.exec("UPDATE tasks SET parent_id = $2 WHERE id = $1", child, a).await;
        w.exec("UPDATE tasks SET parent_id = $2 WHERE id = $1", grandchild, child).await;
        assert_eq!(w.link(a, grandchild).await.1["error"], "blocker_family");
        assert_eq!(w.link(grandchild, a).await.1["error"], "blocker_family");
        let other: Uuid = sqlx::query_scalar("INSERT INTO workspaces (name) VALUES ('Other') RETURNING id").fetch_one(&w.pool).await.unwrap();
        w.exec("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2::uuid::text, 'owner')", other, w.ana).await;
        let (_, col, _) = board(&w.pool, other, "Away").await;
        let away = w.task(col, "Away").await;
        assert_eq!(w.link(a, away).await.1["error"], "invalid_blocker");
    }

    #[sqlx::test]
    async fn personal_tasks_never_show_to_others(pool: PgPool) {
        let w = W::new(pool).await;
        let (shared, mine) = (w.task(w.todo, "Shared").await, w.task(w.todo, "Mine").await);
        w.exec("UPDATE tasks SET private_to = $2 WHERE id = $1", mine, w.ana).await;
        assert_eq!(w.link(shared, mine).await.1["error"], "personal_blocker");
        assert_eq!(w.call(&w.t_bob, "PUT", &format!("/api/boards/tasks/{shared}/blockers/{mine}"), Value::Null).await.0, 404);
        assert_eq!(w.link(mine, shared).await.0, 200);
        assert_eq!(w.seen(&w.t_ana, shared).await.1, ["Mine"]);
        assert!(w.seen(&w.t_bob, shared).await.1.is_empty());
        assert!(links_of(&w.pool, shared).await.unwrap().blocks.is_empty(), "what is broadcast to the space");
        // Une bloquante partagée devient personnelle : le lien se cache, puis revient.
        let later = w.task(w.todo, "Later").await;
        assert_eq!(w.link(shared, later).await.0, 200);
        w.exec("UPDATE tasks SET private_to = $2 WHERE id = $1", later, w.ana).await;
        assert!(w.seen(&w.t_bob, shared).await.0.is_empty());
        sqlx::query("UPDATE tasks SET private_to = NULL WHERE id = $1").bind(later).execute(&w.pool).await.unwrap();
        assert_eq!(w.seen(&w.t_bob, shared).await.0, ["Later"]);
    }

    #[sqlx::test]
    async fn assignees_are_told_once_the_last_blocker_is_done(pool: PgPool) {
        let w = W::new(pool).await;
        let (a, b, last) = (w.task(w.todo, "A").await, w.task(w.todo, "B").await, w.task(w.todo, "Last").await);
        for who in [w.ana, w.bob] {
            w.exec("INSERT INTO task_assignees (task_id, user_id) VALUES ($1, $2::uuid::text)", last, who).await;
        }
        assert_eq!((w.link(last, a).await.0, w.link(last, b).await.0), (200, 200));
        assert_eq!(w.call(&w.t_ana, "PUT", &format!("/api/boards/tasks/{a}/toggle_validation"), Value::Null).await.0, 200);
        assert_eq!(w.told(w.bob).await, 0, "B is still open");
        // Terminée en la déposant dans la colonne « terminé ».
        assert_eq!(w.call(&w.t_ana, "PUT", &format!("/api/boards/tasks/{b}/move"), json!({ "column_id": w.done, "position": 1.0 })).await.0, 200);
        assert_eq!((w.told(w.bob).await, w.told(w.ana).await), (1, 0), "not the person who did it");
        // Une tâche bloquée se termine quand même : Looty avertit, sans interdire.
        assert_eq!(w.call(&w.t_ana, "PUT", &format!("/api/boards/tasks/{b}"), json!({ "is_completed": false })).await.0, 200);
        let (status, t) = w.call(&w.t_bob, "PUT", &format!("/api/boards/tasks/{last}/toggle_validation"), Value::Null).await;
        assert_eq!((status, &t["is_completed"]), (200, &json!(true)));
        assert_eq!(w.call(&w.t_ana, "PUT", &format!("/api/boards/tasks/{b}/toggle_validation"), Value::Null).await.0, 200);
        assert_eq!(w.told(w.bob).await, 1, "a finished task is not announced");
    }

    #[sqlx::test]
    async fn links_survive_the_trash_and_another_board(pool: PgPool) {
        let w = W::new(pool).await;
        let (a, b) = (w.task(w.todo, "A").await, w.task(w.todo, "B").await);
        assert_eq!(w.link(b, a).await.0, 200);
        assert_eq!(w.call(&w.t_ana, "DELETE", &format!("/api/boards/tasks/{a}"), Value::Null).await.0, 204);
        assert!(w.seen(&w.t_ana, b).await.0.is_empty());
        assert_eq!(w.call(&w.t_ana, "POST", &format!("/api/trash/tasks/{a}/restore"), Value::Null).await.0, 204);
        assert_eq!(w.seen(&w.t_ana, b).await.0, ["A"]);
        let (other, col, _) = board(&w.pool, w.ws, "Second").await;
        assert_eq!(w.call(&w.t_ana, "PUT", &format!("/api/boards/tasks/{a}/move"), json!({ "column_id": col, "position": 1.0 })).await.0, 200);
        let links = links_of(&w.pool, b).await.unwrap();
        assert_eq!((links.blocked_by[0].title.as_str(), links.blocked_by[0].board_id), ("A", other));
    }
}
