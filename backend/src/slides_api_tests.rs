//! API publique des présentations (#550) et événements webhook, vus de l'extérieur avec des jetons d'accès.

use axum::{body::Body, http::Request};
use serde_json::{json, Value};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

use std::collections::HashMap;
use time::{Duration, OffsetDateTime};
use tower_sessions::session::{Id, Record};
use tower_sessions::SessionStore;

use crate::access::{hash_token, SESSION_USER_KEY};

struct Api {
    app: axum::Router,
    state: crate::state::AppState,
    pool: PgPool,
    ws: Uuid,
    ana: Uuid,
    gus: Uuid,
    zed: Uuid,
    deck: Uuid,
    doc: Uuid,
}

async fn user(pool: &PgPool, name: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id").bind(format!("{name}@example.org")).bind(name).fetch_one(pool).await.unwrap()
}

async fn token(pool: &PgPool, who: Uuid, spaces: Option<Vec<Uuid>>) -> String {
    let raw = format!("looty_{}", Uuid::new_v4().simple());
    sqlx::query("INSERT INTO api_tokens (user_id, name, token_hash, scope, access, workspace_ids) VALUES ($1, 't', $2, 'api', 'read', $3)").bind(who).bind(hash_token(&raw)).bind(spaces).execute(pool).await.unwrap();
    raw
}

const OUTLINE: &str = r#"[{"title":"Intro","text":"Hello **world**","notes":"Say hi"},{"title":"","text":"- a\n- b","notes":""}]"#;

impl Api {
    async fn new(pool: PgPool) -> Api {
        let state = crate::state::AppState::new(pool.clone(), "http://localhost".into());
        let app = crate::app(state.clone());
        let (ana, gus, zed) = (user(&pool, "ana").await, user(&pool, "gus").await, user(&pool, "zed").await);
        let ws: Uuid = sqlx::query_scalar("INSERT INTO workspaces (name) VALUES ('Team') RETURNING id").fetch_one(&pool).await.unwrap();
        sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')").bind(ws).bind(ana.to_string()).execute(&pool).await.unwrap();
        let deck: Uuid = sqlx::query_scalar(
            "INSERT INTO pages (workspace_id, title, created_by, default_view, slides_state, slides_count, slides_text, slides_outline, slides_markdown, slides_updated_at)
             VALUES ($1, 'Deck', $2, 'slides', '\\x01', 2, 'x', $3::jsonb, $4, NOW()) RETURNING id",
        )
        .bind(ws)
        .bind(ana)
        .bind(OUTLINE)
        .bind("# Intro\n\nHello **world**\n\n<!-- notes:\nSay hi\n-->\n\n# \n\n- a\n- b\n")
        .fetch_one(&pool)
        .await
        .unwrap();
        let doc: Uuid = sqlx::query_scalar("INSERT INTO pages (workspace_id, title, created_by) VALUES ($1, 'Doc', $2) RETURNING id").bind(ws).bind(ana).fetch_one(&pool).await.unwrap();
        let api = Api { app, state, pool, ws, ana, gus, zed, deck, doc };
        // Gus lit la présentation par un partage ; Zed n'a rien.
        let (s, b) = api.session(ana, "PUT", &format!("/api/workspaces/{ws}/pages/{deck}/permissions"), Some(json!({ "user_id": gus, "role": "viewer", "inherit": true }))).await;
        assert_eq!(s, 204, "{b}");
        api
    }

    async fn call(&self, token: &str, method: &str, path: &str, body: Option<Value>) -> (u16, String) {
        let req = Request::builder().method(method).uri(path).header("content-type", "application/json").header("authorization", format!("Bearer {token}"));
        let res = self.app.clone().oneshot(req.body(body.map(|b| Body::from(b.to_string())).unwrap_or_else(Body::empty)).unwrap()).await.unwrap();
        let status = res.status().as_u16();
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    /// Appel avec une session (comme l'interface) : les jetons de ces tests sont en lecture seule.
    async fn session(&self, who: Uuid, method: &str, path: &str, body: Option<Value>) -> (u16, String) {
        let store = crate::session_store::PgSessionStore::new(self.pool.clone());
        store.migrate().await.unwrap();
        let mut data = HashMap::new();
        data.insert(SESSION_USER_KEY.to_string(), json!(who));
        let mut record = Record { id: Id::default(), data, expiry_date: OffsetDateTime::now_utc() + Duration::days(1) };
        store.create(&mut record).await.unwrap();
        let mut req = Request::builder().method(method).uri(path).header("cookie", format!("looty_session={}", record.id)).header("origin", "http://localhost");
        let body = match body {
            Some(b) => {
                req = req.header("content-type", "application/json");
                Body::from(b.to_string())
            }
            None => Body::empty(),
        };
        let res = self.app.clone().oneshot(req.body(body).unwrap()).await.unwrap();
        let status = res.status().as_u16();
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    /// Crée une page par la route de l'interface ; renvoie son identifiant.
    async fn create(&self, title: &str, view: &str) -> Uuid {
        let (s, body) = self.session(self.ana, "POST", &format!("/api/workspaces/{}/pages", self.ws), Some(json!({ "title": title, "default_view": view }))).await;
        assert_eq!(s, 201, "{body}");
        Uuid::parse_str(serde_json::from_str::<Value>(&body).unwrap()["id"].as_str().unwrap()).unwrap()
    }

    fn url(&self, page: Uuid, tail: &str) -> String {
        format!("/api/workspaces/{}/pages/{page}/presentation{tail}", self.ws)
    }

    async fn deliveries(&self, event: &str) -> Vec<Value> {
        // L'envoi en file est asynchrone (`webhooks::dispatch`) : on laisse un instant.
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        sqlx::query_scalar("SELECT payload FROM webhook_deliveries WHERE event = $1 ORDER BY created_at").bind(event).fetch_all(&self.pool).await.unwrap()
    }

    async fn hook(&self) {
        sqlx::query("INSERT INTO workspace_webhooks (workspace_id, url, secret_enc, events, created_by) VALUES ($1, 'https://example.org/h', $2, $3, $4)")
            .bind(self.ws)
            .bind(crate::crypto::encrypt("whsec_test"))
            .bind(vec!["slides.created".to_string(), "slides.updated".to_string()])
            .bind(self.ana)
            .execute(&self.pool)
            .await
            .unwrap();
    }
}

#[sqlx::test]
async fn outline_notes_and_markdown_are_served_to_people_who_can_read_the_page(pool: PgPool) {
    let api = Api::new(pool).await;
    let ana = token(&api.pool, api.ana, None).await;
    let (s, body) = api.call(&ana, "GET", &api.url(api.deck, ""), None).await;
    assert_eq!(s, 200, "{body}");
    let v: Value = serde_json::from_str(&body).unwrap();
    assert_eq!((v["title"].as_str(), v["slide_count"].as_i64(), v["slides"][0]["title"].as_str(), v["slides"][1]["index"].as_i64()), (Some("Deck"), Some(2), Some("Intro"), Some(2)));
    assert_eq!(v["slides"][0]["text"], "Hello **world**");
    assert!(v["slides"][0].get("notes").is_none(), "the outline does not carry notes");

    let (s, body) = api.call(&ana, "GET", &api.url(api.deck, "/notes"), None).await;
    assert_eq!(s, 200);
    let n: Value = serde_json::from_str(&body).unwrap();
    assert_eq!((n[0]["notes"].as_str(), n[1]["notes"].as_str()), (Some("Say hi"), Some("")));

    let (s, md) = api.call(&ana, "GET", &api.url(api.deck, "/export.md"), None).await;
    assert_eq!(s, 200);
    assert!(md.starts_with("# Intro") && md.contains("<!-- notes:\nSay hi"), "{md}");

    // Lecture seule par partage : même contenu.
    let gus = token(&api.pool, api.gus, None).await;
    assert_eq!(api.call(&gus, "GET", &api.url(api.deck, ""), None).await.0, 200);
}

#[sqlx::test]
async fn no_access_means_no_outline_notes_or_markdown(pool: PgPool) {
    let api = Api::new(pool).await;
    let zed = token(&api.pool, api.zed, None).await;
    for tail in ["", "/notes", "/export.md"] {
        let (s, body) = api.call(&zed, "GET", &api.url(api.deck, tail), None).await;
        assert!(s == 403 || s == 404, "{tail}: {s}");
        assert!(!body.contains("Hello"), "{tail} leaked content");
    }
    // Pas de jeton : refusé. Une page de texte n'est pas une présentation. Un autre espace dans l'URL : introuvable.
    assert_eq!(api.call("looty_nope", "GET", &api.url(api.deck, ""), None).await.0, 401);
    let ana = token(&api.pool, api.ana, None).await;
    assert_eq!(api.call(&ana, "GET", &api.url(api.doc, ""), None).await.0, 404);
    let other = Uuid::new_v4();
    assert_eq!(api.call(&ana, "GET", &format!("/api/workspaces/{other}/pages/{}/presentation", api.deck), None).await.0, 404);
    // Un jeton limité à d'autres espaces n'atteint pas la présentation.
    let limited = token(&api.pool, api.ana, Some(vec![other])).await;
    let (s, _) = api.call(&limited, "GET", &api.url(api.deck, ""), None).await;
    assert!(s == 403 || s == 404, "{s}");
}

#[sqlx::test]
async fn creating_a_presentation_emits_slides_created_without_content(pool: PgPool) {
    let api = Api::new(pool).await;
    api.hook().await;
    let ana = token(&api.pool, api.ana, None).await;
    let (s, _) = api.call(&ana, "POST", &format!("/api/workspaces/{}/pages", api.ws), Some(json!({ "title": "New deck", "default_view": "slides" }))).await;
    assert_eq!(s, 403, "a read-only token creates nothing");
    let page = api.create("New deck", "slides").await;
    let created = api.deliveries("slides.created").await;
    assert_eq!(created.len(), 1);
    let data = &created[0]["data"];
    assert_eq!((data["id"].as_str(), data["workspace_id"].as_str(), data["title"].as_str(), data["slide_count"].as_i64()), (Some(page.to_string().as_str()), Some(api.ws.to_string().as_str()), Some("New deck"), Some(0)));
    assert_eq!(created[0]["event"], "slides.created");
    // Une page de texte n'annonce rien.
    api.create("Doc 2", "doc").await;
    assert_eq!(api.deliveries("slides.created").await.len(), 1);
}

#[sqlx::test]
async fn updates_are_announced_once_per_window_and_never_for_personal_decks(pool: PgPool) {
    let api = Api::new(pool).await;
    api.hook().await;
    // Dernière annonce il y a dix minutes, modification depuis : une annonce, puis plus rien.
    sqlx::query("UPDATE pages_all SET slides_event_at = NOW() - INTERVAL '10 minutes', slides_updated_at = NOW() - INTERVAL '5 seconds' WHERE id = $1").bind(api.deck).execute(&api.pool).await.unwrap();
    assert_eq!(crate::slides_api::announce_updates(&api.state).await.unwrap(), 1);
    assert_eq!(crate::slides_api::announce_updates(&api.state).await.unwrap(), 0);
    let got = api.deliveries("slides.updated").await;
    assert_eq!(got.len(), 1);
    let data = got[0]["data"].as_object().unwrap();
    let mut keys: Vec<_> = data.keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["id", "slide_count", "title", "updated_at", "workspace_id"]);
    // Modifiée à nouveau tout de suite : la fenêtre d'une minute n'est pas ouverte.
    sqlx::query("UPDATE pages_all SET slides_updated_at = NOW() WHERE id = $1").bind(api.deck).execute(&api.pool).await.unwrap();
    assert_eq!(crate::slides_api::announce_updates(&api.state).await.unwrap(), 0);
    // Fenêtre ouverte : la modification en attente part.
    sqlx::query("UPDATE pages_all SET slides_event_at = NOW() - INTERVAL '70 seconds' WHERE id = $1").bind(api.deck).execute(&api.pool).await.unwrap();
    assert_eq!(crate::slides_api::announce_updates(&api.state).await.unwrap(), 1);
    assert_eq!(api.deliveries("slides.updated").await.len(), 2);
    // Présentation personnelle : marquée mais jamais envoyée.
    sqlx::query("UPDATE pages_all SET private_to = $2, slides_event_at = NOW() - INTERVAL '10 minutes', slides_updated_at = NOW() WHERE id = $1").bind(api.deck).bind(api.ana).execute(&api.pool).await.unwrap();
    assert_eq!(crate::slides_api::announce_updates(&api.state).await.unwrap(), 1);
    assert_eq!(api.deliveries("slides.updated").await.len(), 2);
}

#[sqlx::test]
async fn the_list_shows_only_readable_presentations_and_is_paged(pool: PgPool) {
    let api = Api::new(pool).await;
    let list = format!("/api/workspaces/{}/pages/presentations", api.ws);
    let ana = token(&api.pool, api.ana, None).await;
    api.create("Second", "slides").await;
    let (s, body) = api.call(&ana, "GET", &list, None).await;
    assert_eq!(s, 200, "{body}");
    let v: Value = serde_json::from_str(&body).unwrap();
    // La page de texte n'y est pas ; la liste ne porte ni plan ni notes.
    assert_eq!((v["total"].as_i64(), v["presentations"].as_array().unwrap().len()), (Some(2), 2));
    assert!(v["presentations"][0].get("slides").is_none());
    let (_, body) = api.call(&ana, "GET", &format!("{list}?limit=1&offset=1"), None).await;
    let v: Value = serde_json::from_str(&body).unwrap();
    assert_eq!((v["total"].as_i64(), v["limit"].as_i64(), v["presentations"].as_array().unwrap().len()), (Some(2), Some(1), 1));
    // Sans aucun droit : ni liste ni présentation. Jeton limité à d'autres espaces : refusé.
    let zed = token(&api.pool, api.zed, None).await;
    let (s, body) = api.call(&zed, "GET", &list, None).await;
    assert!(s == 403 || s == 404 || (s == 200 && serde_json::from_str::<Value>(&body).unwrap()["total"] == 0), "{s} {body}");
    let limited = token(&api.pool, api.ana, Some(vec![Uuid::new_v4()])).await;
    let (s, _) = api.call(&limited, "GET", &list, None).await;
    assert!(s == 403 || s == 404, "{s}");
}

#[sqlx::test]
async fn trashing_a_presentation_emits_slides_deleted_once_without_content(pool: PgPool) {
    let api = Api::new(pool).await;
    sqlx::query("INSERT INTO workspace_webhooks (workspace_id, url, secret_enc, events, created_by) VALUES ($1, 'https://example.org/h', $2, $3, $4)")
        .bind(api.ws)
        .bind(crate::crypto::encrypt("whsec_test"))
        .bind(vec!["slides.deleted".to_string()])
        .bind(api.ana)
        .execute(&api.pool)
        .await
        .unwrap();
    // Une page de texte à la corbeille n'annonce rien.
    let (s, b) = api.session(api.ana, "DELETE", &format!("/api/workspaces/{}/pages/{}", api.ws, api.doc), None).await;
    assert_eq!(s, 204, "{b}");
    assert_eq!(api.deliveries("slides.deleted").await.len(), 0);
    let (s, b) = api.session(api.ana, "DELETE", &format!("/api/workspaces/{}/pages/{}", api.ws, api.deck), None).await;
    assert_eq!(s, 204, "{b}");
    let got = api.deliveries("slides.deleted").await;
    assert_eq!(got.len(), 1);
    let mut keys: Vec<_> = got[0]["data"].as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["id", "slide_count", "title", "updated_at", "workspace_id"]);
    assert_eq!(got[0]["data"]["id"], json!(api.deck));
    assert_eq!(got[0]["data"]["slide_count"], 2);
}
