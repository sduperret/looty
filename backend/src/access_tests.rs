//! Identification d'une requête (cookie de session, jeton) à travers le serveur entier.

use crate::access::SESSION_USER_KEY;
use axum::{body::Body, http::Request};
use serde_json::Value;
use sqlx::PgPool;
use std::collections::HashMap;
use time::{Duration, OffsetDateTime};
use tower::ServiceExt;
use tower_sessions::session::{Id, Record};
use tower_sessions::SessionStore;
use uuid::Uuid;

async fn setup(pool: &PgPool) -> (axum::Router, crate::session_store::PgSessionStore) {
    let store = crate::session_store::PgSessionStore::new(pool.clone());
    store.migrate().await.unwrap();
    (crate::app(crate::state::AppState::new(pool.clone(), "http://localhost".into())), store)
}

async fn session_for(store: &crate::session_store::PgSessionStore, user: Option<Uuid>) -> String {
    let mut data = HashMap::new();
    if let Some(u) = user {
        data.insert(SESSION_USER_KEY.to_string(), serde_json::json!(u));
    }
    let mut record = Record { id: Id::default(), data, expiry_date: OffsetDateTime::now_utc() + Duration::days(1) };
    store.create(&mut record).await.unwrap();
    record.id.to_string()
}

async fn get(app: &axum::Router, path: &str, headers: &[(&str, String)]) -> (u16, Value) {
    let mut req = Request::builder().uri(path);
    for (k, v) in headers {
        req = req.header(*k, v);
    }
    let res = app.clone().oneshot(req.body(Body::empty()).unwrap()).await.unwrap();
    let status = res.status().as_u16();
    let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[sqlx::test]
async fn a_bare_cookie_request_stays_authenticated_beside_concurrent_browser_requests(pool: PgPool) {
    let (app, store) = setup(&pool).await;
    let user: Uuid = sqlx::query_scalar("INSERT INTO users (email, name) VALUES ('ana@example.org', 'ana') RETURNING id").fetch_one(&pool).await.unwrap();
    let sid = session_for(&store, Some(user)).await;
    // La collaboration ne transmet que l'en-tête Cookie ; le navigateur ajoute Origin, Referer…
    let bare = vec![("cookie", format!("theme=dark; looty_session={sid}; other=1"))];
    let browser = vec![
        ("cookie", format!("looty_session={sid}")),
        ("origin", "http://localhost".to_string()),
        ("x-forwarded-for", "203.0.113.7".to_string()),
        ("x-forwarded-proto", "https".to_string()),
    ];
    let mut tasks = Vec::new();
    for i in 0..40 {
        let (app, h) = (app.clone(), if i % 2 == 0 { bare.clone() } else { browser.clone() });
        let path = if i % 4 == 0 { "/api/auth/me" } else { "/api/workspaces" };
        tasks.push(tokio::spawn(async move { get(&app, path, &h).await }));
    }
    for t in tasks {
        let (status, body) = t.await.unwrap();
        assert_eq!(status, 200, "{body}");
    }
}

#[sqlx::test]
async fn each_refusal_names_its_branch_in_the_body(pool: PgPool) {
    let (app, store) = setup(&pool).await;
    let (status, body) = get(&app, "/api/workspaces", &[]).await;
    assert_eq!((status, body["error"].as_str(), body["reason"].as_str()), (401, Some("unauthorized"), Some("no_cookie_header")));
    let (_, body) = get(&app, "/api/workspaces", &[("cookie", "theme=dark".into())]).await;
    assert_eq!(body["reason"], "no_session_cookie");
    // Session inconnue de la base (expirée, supprimée, autre base).
    let unknown = Id::default().to_string();
    let (_, body) = get(&app, "/api/workspaces", &[("cookie", format!("looty_session={unknown}"))]).await;
    assert_eq!(body["reason"], "no_user_in_session");
    let empty = session_for(&store, None).await;
    let (_, body) = get(&app, "/api/workspaces", &[("cookie", format!("looty_session={empty}"))]).await;
    assert_eq!(body["reason"], "no_user_in_session");
    // Utilisateur supprimé : la session est invalidée.
    let gone = session_for(&store, Some(Uuid::new_v4())).await;
    let (_, body) = get(&app, "/api/workspaces", &[("cookie", format!("looty_session={gone}"))]).await;
    assert_eq!(body["reason"], "user_missing");
    let (_, body) = get(&app, "/api/workspaces", &[("cookie", format!("looty_session={gone}"))]).await;
    assert_eq!(body["reason"], "no_user_in_session");
    // Jeton inconnu.
    let (status, body) = get(&app, "/api/workspaces", &[("authorization", "Bearer looty_unknown".into())]).await;
    assert_eq!((status, body["reason"].as_str()), (401, Some("bearer_unknown_or_expired")));
}
