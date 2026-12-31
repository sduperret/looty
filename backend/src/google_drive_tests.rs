//! Google Drive contre un faux Google local.

use super::*;
use crate::external_storage::tests::{refused, W};
use axum::extract::Request;
use axum::response::{IntoResponse, Response as Answer};
use sqlx::PgPool;
use std::collections::HashMap;

const GOOGLE_DOC: &str = "application/vnd.google-apps.document";

async fn fake(req: Request) -> Answer {
    let uri = req.uri().clone();
    let query: HashMap<String, String> = Url::parse(&format!("http://x{uri}")).unwrap().query_pairs().into_owned().collect();
    let bearer = req.headers().get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    if uri.path() == "/token" {
        let body = axum::body::to_bytes(req.into_body(), 9999).await.unwrap();
        let form: HashMap<String, String> = Url::parse(&format!("http://x/?{}", String::from_utf8_lossy(&body))).unwrap().query_pairs().into_owned().collect();
        assert_eq!((form["client_secret"].as_str(), form["redirect_uri"].as_str()), ("s3cret", "https://looty.example.org/google-drive"));
        if form["client_id"] != "client" {
            return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "invalid_client" }))).into_response();
        }
        return if form["code"] == "good" { Json(json!({ "access_token": "at", "expires_in": 3599 })).into_response() } else { (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_grant" }))).into_response() };
    }
    if bearer != "Bearer at" {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let file = |id: &str, name: &str, mime: &str, size: Option<&str>| Json(json!({ "id": id, "name": name, "mimeType": mime, "size": size, "modifiedTime": "2026-01-12T09:39:20.000Z", "webViewLink": format!("https://drive.google.com/file/d/{id}/view") })).into_response();
    let media = query.get("alt").is_some_and(|a| a == "media");
    match uri.path().strip_prefix("/drive/v3/files/").unwrap_or_default() {
        "pdf1" if media => "hello".into_response(),
        "pdf1" => file("pdf1", "plan.pdf", "application/pdf", Some("5")),
        "doc1" => file("doc1", "Compte rendu", GOOGLE_DOC, None),
        "doc1/export" if query["mimeType"] == "application/pdf" => "%PDF".into_response(),
        "doc2" => file("doc2", "Trop long", GOOGLE_DOC, None),
        "doc2/export" => StatusCode::FORBIDDEN.into_response(),
        "form1" => file("form1", "Sondage", "application/vnd.google-apps.form", None),
        "huge" => file("huge", "film.mp4", "video/mp4", Some("99999999")),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn world(pool: PgPool) -> W {
    std::env::set_var("GOOGLE_DRIVE_CLIENT_ID", "client");
    std::env::set_var("GOOGLE_DRIVE_CLIENT_SECRET", "s3cret");
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    TEST_BASE.with(|b| *b.borrow_mut() = Some(base));
    tokio::spawn(async move { axum::serve(listener, Router::new().fallback(fake)).await.unwrap() });
    W::new(pool).await
}

/// Lance un choix : demande chiffrée et `state` transmis à Google.
async fn started(w: &W) -> (Value, String) {
    let (s, v) = w.storage(w.ana, "POST", "/google/start", Value::Null).await;
    assert_eq!(s, 200, "{v}");
    let url = Url::parse(v["url"].as_str().unwrap()).unwrap();
    let q: HashMap<String, String> = url.query_pairs().into_owned().collect();
    assert_eq!((q["scope"].as_str(), q["trigger_onepick"].as_str(), q["prompt"].as_str()), (SCOPE, "true", "consent"));
    (json!({ "flow": v["flow"] }), q["state"].clone())
}

async fn picked(w: &W, ids: &[&str]) -> Value {
    let (flow, state) = started(w).await;
    assert_eq!(w.storage(w.ana, "POST", "/google/return", json!({ "state": state, "code": "good", "picked": ids })).await.0, 204);
    let (s, v) = w.storage(w.ana, "POST", "/google/files", flow).await;
    assert_eq!(s, 200, "{v}");
    v
}

#[sqlx::test]
async fn only_the_person_who_started_receives_the_files(pool: PgPool) {
    let w = world(pool).await;
    let (flow, state) = started(&w).await;
    let back = |code: &str| json!({ "state": state, "code": code, "picked": ["pdf1"] });
    assert_eq!(w.storage(w.ana, "POST", "/google/files", flow.clone()).await, (200, json!({ "files": null })));
    // Ben a suivi l'adresse envoyée par Ana : ses fichiers ne lui reviennent pas.
    assert_eq!(w.storage(w.ben, "POST", "/google/return", back("good")).await.0, 204);
    assert_eq!(w.storage(w.ana, "POST", "/google/files", flow.clone()).await.1, json!({ "files": null }));
    refused(w.storage(w.ben, "POST", "/google/files", flow.clone()).await, "ext_storage_google_expired");

    assert_eq!(w.storage(w.ana, "POST", "/google/return", back("bad")).await.0, 204);
    refused(w.storage(w.ana, "POST", "/google/files", flow.clone()).await, "ext_storage_google_refused");
    assert_eq!(w.storage(w.ana, "POST", "/google/return", json!({ "state": state })).await.0, 204);
    assert_eq!(w.storage(w.ana, "POST", "/google/files", flow).await.1, json!({ "files": [] }), "choix annulé");
}

#[sqlx::test]
async fn picked_files_are_described_then_copied(pool: PgPool) {
    let w = world(pool).await;
    let v = picked(&w, &["pdf1", "doc1", "form1", "huge", "doc2"]).await;
    assert_eq!(v["files"][0], json!({ "id": "pdf1", "name": "plan.pdf", "size": 5, "modified": "2026-01-12T09:39:20Z", "link": "https://drive.google.com/file/d/pdf1/view", "copyable": true, "converted": null }));
    assert_eq!((v["files"][1]["converted"].as_str(), v["files"][2]["copyable"].as_bool()), (Some("pdf"), Some(false)));
    assert!(!v["grant"].as_str().unwrap().contains("at\""));

    let ask = |id: &str| json!({ "grant": v["grant"], "id": id, "task_id": w.task });
    let (s, a) = w.storage(w.ana, "POST", "/google/import", ask("pdf1")).await;
    assert_eq!((s, a["filename"].as_str(), a["size_bytes"].as_i64()), (200, Some("plan.pdf"), Some(5)));
    let _ = std::fs::remove_file(a["file_path"].as_str().unwrap());
    let (s, a) = w.storage(w.ana, "POST", "/google/import", json!({ "grant": v["grant"], "id": "doc1", "workspace": w.ws })).await;
    assert_eq!((s, a["name"].as_str(), a["mime"].as_str()), (200, Some("Compte rendu.pdf"), Some("application/pdf")));
    let _ = std::fs::remove_file(a["url"].as_str().unwrap().trim_start_matches('/'));

    refused(w.storage(w.ana, "POST", "/google/import", ask("form1")).await, "ext_storage_google_link_only");
    refused(w.storage(w.ana, "POST", "/google/import", ask("doc2")).await, "ext_storage_google_link_only");
    refused(w.storage(w.ana, "POST", "/google/import", ask("huge")).await, "ext_storage_too_large");
    refused(w.storage(w.ana, "POST", "/google/import", ask("../../token")).await, "ext_storage_not_found");
    assert_eq!(w.storage(w.ben, "POST", "/google/import", ask("pdf1")).await.0, 404, "aucun droit sur la tâche");
    let elsewhere = json!({ "grant": v["grant"], "id": "pdf1", "personal": "1" });
    refused(w.storage(w.ben, "POST", "/google/import", elsewhere).await, "ext_storage_google_expired");
}

#[sqlx::test]
async fn the_administrator_learns_what_is_wrong_with_the_client(pool: PgPool) {
    let w = world(pool).await;
    let redirect = "https://looty.example.org/google-drive";
    let of = |id: Option<&str>, secret: Option<&str>| diagnose_client(id.map(String::from), secret.map(String::from), redirect);
    assert_eq!(of(None, None).await.0, "google_drive_off");
    assert_eq!(of(Some("client"), None).await, ("google_drive_half", "GOOGLE_DRIVE_CLIENT_SECRET".into()));
    assert_eq!(of(None, Some("s3cret")).await, ("google_drive_half", "GOOGLE_DRIVE_CLIENT_ID".into()));
    assert_eq!(of(Some("other"), Some("s3cret")).await, ("google_drive_refused", "invalid_client".into()));
    assert_eq!(of(Some("client"), Some("s3cret")).await, ("google_drive_ok", redirect.into()));

    assert_eq!(w.api(w.ana, "GET", "/api/admin/google-drive", Value::Null).await.0, 403);
    sqlx::query("UPDATE users SET is_super_admin = true WHERE id = $1").bind(w.ana).execute(&w.pool).await.unwrap();
    let (s, v) = w.api(w.ana, "GET", "/api/admin/google-drive", Value::Null).await;
    assert_eq!((s, v), (200, json!({ "code": "google_drive_ok", "detail": redirect, "redirect_uri": redirect })));

    TEST_BASE.with(|b| *b.borrow_mut() = Some("http://127.0.0.1:1".into()));
    assert_eq!(of(Some("client"), Some("s3cret")).await.0, "google_drive_unreachable");
}

#[test]
fn google_documents_are_converted_or_linked() {
    assert_eq!(copy_of("application/pdf"), Copy::AsIs);
    assert!(matches!(copy_of("application/vnd.google-apps.spreadsheet"), Copy::Convert(_, "xlsx")));
    assert_eq!(copy_of("application/vnd.google-apps.folder"), Copy::No);
}
