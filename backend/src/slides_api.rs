//! API publique des présentations (#550, ADR 0023) : plan, notes et export Markdown, et événements
//! webhook `presentation.created` / `presentation.updated`.
//!
//! Le plan, les notes et le Markdown sont calculés par le serveur de collaboration à chaque
//! enregistrement (colonnes `slides_outline` et `slides_markdown`, mêmes règles que l'export de
//! l'interface) : le backend ne lit jamais de Yjs. Les droits sont ceux de la page (`require_page_read` :
//! sans lecture, 404 ; un jeton agit comme son propriétaire et reste filtré par `token_guard`).
//!
//! Événements : le serveur de collaboration écrit directement en base, sans passer par le backend. Une
//! tâche de fond relève donc les présentations modifiées (`slides_updated_at` plus récent que
//! `slides_event_at`) et en annonce au plus une fois toutes les cinq minutes chacune ; la modification
//! qui tombe pendant l'attente est annoncée dès que la fenêtre s'ouvre. Les événements ne portent jamais
//! de contenu : identifiants, titre, nombre de diapositives, date.

use axum::{
    extract::{Path, State},
    http::header,
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::access::{require_page_read, AuthUser};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// Délai minimal entre deux `presentation.updated` d'une même présentation.
pub const UPDATE_WINDOW_MINUTES: i64 = 5;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/{page_id}/presentation", get(get_outline))
        .route("/{page_id}/presentation/notes", get(get_notes))
        .route("/{page_id}/presentation/export.md", get(get_markdown))
}

#[derive(Serialize)]
pub struct OutlineSlide {
    /// Numéro de la diapositive (à partir de 1).
    pub index: usize,
    pub title: String,
    /// Corps en Markdown (sans le titre ni les notes).
    pub text: String,
}

#[derive(Serialize)]
pub struct PresentationOut {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub title: String,
    pub slide_count: i32,
    pub updated_at: Option<DateTime<Utc>>,
    pub slides: Vec<OutlineSlide>,
}

#[derive(Serialize)]
pub struct NotesSlide {
    pub index: usize,
    pub title: String,
    pub notes: String,
}

#[derive(sqlx::FromRow)]
struct Row {
    workspace_id: Uuid,
    title: String,
    slides_count: i32,
    slides_updated_at: Option<DateTime<Utc>>,
    slides_outline: Option<Value>,
    slides_markdown: Option<String>,
}

/// Présentation lisible par la personne : sans droit de lecture ou si ce n'est pas une présentation, 404.
async fn load(pool: &PgPool, user: &AuthUser, workspace_id: Uuid, page_id: Uuid) -> ApiResult<Row> {
    let (ws, _, _) = require_page_read(pool, user, page_id).await?;
    if ws != workspace_id {
        return Err(ApiError::NotFound);
    }
    let row: Option<Row> = sqlx::query_as(
        "SELECT workspace_id, title, slides_count, slides_updated_at, slides_outline, slides_markdown FROM pages WHERE id = $1 AND default_view = 'slides'",
    )
    .bind(page_id)
    .fetch_optional(pool)
    .await?;
    row.ok_or(ApiError::NotFound)
}

fn entries(outline: &Option<Value>) -> Vec<(usize, String, String, String)> {
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    outline.as_ref().and_then(Value::as_array).map(|a| a.iter().enumerate().map(|(i, v)| (i + 1, s(v, "title"), s(v, "text"), s(v, "notes"))).collect()).unwrap_or_default()
}

async fn get_outline(State(state): State<AppState>, user: AuthUser, Path((workspace_id, page_id)): Path<(Uuid, Uuid)>) -> ApiResult<Json<PresentationOut>> {
    let r = load(&state.pool, &user, workspace_id, page_id).await?;
    let slides = entries(&r.slides_outline).into_iter().map(|(index, title, text, _)| OutlineSlide { index, title, text }).collect();
    Ok(Json(PresentationOut { id: page_id, workspace_id: r.workspace_id, title: r.title, slide_count: r.slides_count, updated_at: r.slides_updated_at, slides }))
}

async fn get_notes(State(state): State<AppState>, user: AuthUser, Path((workspace_id, page_id)): Path<(Uuid, Uuid)>) -> ApiResult<Json<Vec<NotesSlide>>> {
    let r = load(&state.pool, &user, workspace_id, page_id).await?;
    Ok(Json(entries(&r.slides_outline).into_iter().map(|(index, title, _, notes)| NotesSlide { index, title, notes }).collect()))
}

async fn get_markdown(State(state): State<AppState>, user: AuthUser, Path((workspace_id, page_id)): Path<(Uuid, Uuid)>) -> ApiResult<impl IntoResponse> {
    let r = load(&state.pool, &user, workspace_id, page_id).await?;
    Ok(([(header::CONTENT_TYPE, "text/markdown; charset=utf-8")], r.slides_markdown.unwrap_or_default()))
}

// ---------------------------------------------------------------------------
// Événements
// ---------------------------------------------------------------------------

/// Contenu d'un événement `presentation.*` : jamais de texte de diapositive ni de notes.
pub fn event_payload(page_id: Uuid, workspace_id: Uuid, title: &str, slide_count: i32, updated_at: Option<DateTime<Utc>>) -> Value {
    json!({ "id": page_id, "workspace_id": workspace_id, "title": title, "slide_count": slide_count, "updated_at": updated_at })
}

/// Une modification doit-elle être annoncée maintenant ? Oui si elle est postérieure au dernier événement
/// et que celui-ci a plus de cinq minutes (ou n'a jamais eu lieu).
pub fn update_due(updated_at: Option<DateTime<Utc>>, last_event: Option<DateTime<Utc>>, now: DateTime<Utc>) -> bool {
    let Some(updated) = updated_at else { return false };
    match last_event {
        None => true,
        Some(last) => updated > last && now - last >= Duration::minutes(UPDATE_WINDOW_MINUTES),
    }
}

/// `presentation.created` : à la création d'une page ouverte en présentation (jamais pour un élément personnel).
pub async fn announce_created(state: &AppState, page_id: Uuid) {
    let row: Result<Option<(Uuid, String, i32, Option<DateTime<Utc>>, Option<Uuid>)>, _> =
        sqlx::query_as("SELECT workspace_id, title, slides_count, slides_updated_at, private_to FROM pages WHERE id = $1 AND default_view = 'slides'").bind(page_id).fetch_optional(&state.pool).await;
    let Ok(Some((ws, title, count, updated, private_to))) = row else { return };
    // Point de départ de l'anti-rebond : la première modification suivra la création de cinq minutes au moins.
    let _ = sqlx::query("UPDATE pages_all SET slides_event_at = NOW() WHERE id = $1").bind(page_id).execute(&state.pool).await;
    if private_to.is_some() {
        return;
    }
    crate::webhooks::dispatch(state, ws, "presentation.created", event_payload(page_id, ws, &title, count, updated));
}

#[derive(sqlx::FromRow)]
struct Due {
    id: Uuid,
    workspace_id: Uuid,
    title: String,
    slides_count: i32,
    slides_updated_at: Option<DateTime<Utc>>,
    private_to: Option<Uuid>,
}

/// Relève les présentations modifiées dont la fenêtre est ouverte ; chacune est marquée avant l'envoi
/// (une seule instance du backend la prend : la mise à jour conditionnelle fait foi).
pub async fn announce_updates(state: &AppState) -> Result<usize, sqlx::Error> {
    let due: Vec<Due> = sqlx::query_as(
        "UPDATE pages SET slides_event_at = NOW()
         WHERE default_view = 'slides' AND slides_updated_at IS NOT NULL
           AND (slides_event_at IS NULL OR (slides_updated_at > slides_event_at AND slides_event_at <= NOW() - make_interval(mins => $1::int)))
         RETURNING id, workspace_id, title, slides_count, slides_updated_at, private_to",
    )
    .bind(UPDATE_WINDOW_MINUTES as i32)
    .fetch_all(&state.pool)
    .await?;
    let n = due.len();
    for d in due {
        if d.private_to.is_none() {
            crate::webhooks::dispatch(state, d.workspace_id, "presentation.updated", event_payload(d.id, d.workspace_id, &d.title, d.slides_count, d.slides_updated_at));
        }
    }
    Ok(n)
}

pub fn start_worker(state: AppState) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
            crate::bg::tick("slides-events");
            if let Some(Err(e)) = crate::bg::guard_result("slides-events", announce_updates(&state)).await {
                tracing::warn!("slides events: {e:?}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(min: i64) -> DateTime<Utc> {
        DateTime::<Utc>::from_timestamp(1_800_000_000, 0).unwrap() + Duration::minutes(min)
    }

    #[test]
    fn payload_carries_identifiers_and_counts_but_no_content() {
        let (p, w) = (Uuid::new_v4(), Uuid::new_v4());
        let v = event_payload(p, w, "Deck", 3, Some(t(0)));
        let mut keys: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["id", "slide_count", "title", "updated_at", "workspace_id"]);
        assert_eq!(v["id"], json!(p));
        assert_eq!(v["workspace_id"], json!(w));
        assert_eq!(v["slide_count"], 3);
    }

    #[test]
    fn first_modification_is_announced_then_at_most_every_five_minutes() {
        // Jamais annoncée : tout de suite.
        assert!(update_due(Some(t(0)), None, t(0)));
        // Rien n'a changé depuis le dernier événement.
        assert!(!update_due(Some(t(0)), Some(t(1)), t(30)));
        // Modifiée, mais la fenêtre de cinq minutes n'est pas ouverte.
        assert!(!update_due(Some(t(3)), Some(t(1)), t(4)));
        assert!(!update_due(Some(t(5)), Some(t(1)), t(5)));
        // Fenêtre ouverte : la modification faite pendant l'attente est annoncée.
        assert!(update_due(Some(t(3)), Some(t(1)), t(6)));
        // Jamais éditée : rien à annoncer.
        assert!(!update_due(None, None, t(0)));
    }
}
