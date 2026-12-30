//! Stockages externes contre un faux Nextcloud local : connexion, navigation, liens, copies et droits.

use super::*;
use axum::{
    body::Body,
    extract::Request,
    http::HeaderMap,
    response::{IntoResponse, Response as Answer},
};
use sqlx::PgPool;
use std::sync::{Arc, Mutex};
use tower::ServiceExt;
use tower_sessions::session::{Id, Record};
use tower_sessions::SessionStore;

fn parsed(xml: &str) -> Vec<MsResponse> {
    parse_multistatus(xml).unwrap()
}

fn entry(href: &str, props: &str) -> String {
    format!("<d:response><d:href>{href}</d:href><d:propstat><d:prop>{props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>")
}

fn multistatus(entries: &str) -> String {
    format!(r#"<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">{entries}</d:multistatus>"#)
}

const DIR: &str = "<d:resourcetype><d:collection/></d:resourcetype>";

#[test]
fn a_folder_lists_its_direct_content_only() {
    let root = Url::parse("https://cloud.example.org/remote.php/dav/files/ana/").unwrap();
    let base = "/remote.php/dav/files/ana";
    let xml = multistatus(&[
        entry(&format!("{base}/Cours/"), DIR),
        entry(&format!("{base}/Cours/%C3%A9t%C3%A9%20100%25.pdf"), "<d:getcontentlength>12</d:getcontentlength><d:getlastmodified>Mon, 12 Jan 2026 09:39:20 GMT</d:getlastmodified><oc:fileid>42</oc:fileid>"),
        entry(&format!("{base}/Cours/Zoo/"), DIR),
        entry(&format!("{base}/Cours/Zoo/plan.txt"), ""),
        entry("/remote.php/dav/files/ben/Cours/secret.txt", ""),
        entry(&format!("{base}/Cours/../../ben/x.txt"), ""),
    ]
    .concat());
    let items = folder_items(&root, "Cours", &parsed(&xml));
    assert_eq!(items.iter().map(|i| i.path.as_str()).collect::<Vec<_>>(), ["Cours/Zoo", "Cours/été 100%.pdf"]);
    assert_eq!((items[1].size, items[1].link.as_str()), (Some(12), "https://cloud.example.org/index.php/f/42"));
    assert!(items[1].modified.is_some());
}

#[test]
fn a_path_never_leaves_the_account() {
    let root = Url::parse("https://cloud.example.org/dav/").unwrap();
    for ko in ["..", "a/../../b", "./a"] {
        assert!(segments(ko).is_err(), "{ko}");
    }
    let url = url_of(&root, &segments("a b/%2e%2e/c?d#e").unwrap(), false).unwrap();
    assert_eq!(url.as_str(), "https://cloud.example.org/dav/a%20b/%252e%252e/c%3Fd%23e");
}

#[test]
fn a_link_opens_the_page_of_the_file_when_the_server_has_one() {
    let file = Url::parse("https://c.example.org/dav/a.pdf").unwrap();
    let props = |k: &str, v: &str| HashMap::from([(k.to_string(), v.to_string())]);
    let opencloud = Url::parse("https://c.example.org/dav/").unwrap();
    let nextcloud = Url::parse("https://c.example.org/sub/remote.php/webdav/").unwrap();
    assert_eq!(web_link(&opencloud, &file, &props("privatelink", "https://c.example.org/f/x")), "https://c.example.org/f/x");
    assert_eq!(web_link(&nextcloud, &file, &props("fileid", "7")), "https://c.example.org/sub/index.php/f/7");
    assert_eq!(web_link(&opencloud, &file, &props("privatelink", "javascript:alert(1)")), file.as_str());
    assert_eq!(web_link(&nextcloud, &file, &props("fileid", "7/../x")), file.as_str());
}

#[test]
fn the_address_of_nextcloud_can_be_copied_from_any_page() {
    for (typed, server) in [
        ("cloud.example.org", "https://cloud.example.org"),
        ("https://cloud.example.org/index.php/apps/files/?dir=/", "https://cloud.example.org"),
        ("https://example.org/nextcloud/apps/files/files/12?dir=/a", "https://example.org/nextcloud"),
        ("https://example.org/nextcloud/login", "https://example.org/nextcloud"),
    ] {
        assert_eq!(nextcloud_server(typed).unwrap(), server);
    }
}

#[test]
fn the_password_stays_on_the_same_server() {
    let same = |a: &str, b: &str| same_server(&Url::parse(a).unwrap(), &Url::parse(b).unwrap());
    assert!(same("https://a.org/x", "https://a.org/y/") && same("http://a.org/", "https://a.org/"));
    assert!(!same("https://a.org/", "https://b.org/") && !same("https://a.org/", "http://a.org/") && !same("https://a.org/", "https://a.org:8443/"));
}

#[tokio::test]
async fn the_local_network_is_refused_by_default() {
    for (url, code) in [("https://192.168.1.10/dav/", "ext_storage_private_address"), ("http://1.1.1.1/dav/", "ext_storage_https_required"), ("https://ana:pw@1.1.1.1/", "ext_storage_invalid_url")] {
        assert!(matches!(check_url_as(url, false, "ext_storage").await, Err(ApiError::BadRequest(m)) if m == code), "{url}");
    }
}

/// Ce que le faux serveur a vu et ce qu'il doit répondre.
#[derive(Default)]
struct Cloud {
    base: String,
    allowed: bool,
    revoked: bool,
    /// `old-pw`, remplacé par une reconnexion, n'est pas encore révoqué.
    stale: bool,
    downloads: usize,
}
type Fake = Arc<Mutex<Cloud>>;

const FILES: &str = "/remote.php/dav/files/ana-id";

async fn fake(State(cloud): State<Fake>, req: Request) -> Answer {
    let (method, path) = (req.method().to_string(), req.uri().path().to_string());
    let mut c = cloud.lock().unwrap();
    let code = |s: u16| StatusCode::from_u16(s).unwrap().into_response();
    match (method.as_str(), path.as_str()) {
        ("POST", "/index.php/login/v2") => {
            return Json(json!({ "poll": { "token": "tok", "endpoint": format!("{}/index.php/login/v2/poll", c.base) }, "login": format!("{}/login/flow", c.base) })).into_response();
        }
        ("POST", "/index.php/login/v2/poll") if c.allowed => return Json(json!({ "server": c.base, "loginName": "ana@example.org", "appPassword": "app-pw" })).into_response(),
        ("POST", "/index.php/login/v2/poll") => return code(404),
        ("PROPFIND", "/elsewhere/") => return (StatusCode::FOUND, [("location", "http://localhost:1/")]).into_response(),
        ("PROPFIND", "/") => return code(405),
        ("GET" | "PROPFIND", "/plain/") => return "not a WebDAV server".into_response(),
        _ => {}
    }
    let auth = |h: &HeaderMap| h.get("authorization").and_then(|v| v.to_str().ok()).map(String::from);
    // ana@example.org:old-pw
    if method == "DELETE" && auth(req.headers()).as_deref() == Some("Basic YW5hQGV4YW1wbGUub3JnOm9sZC1wdw==") {
        c.stale = false;
        return code(200);
    }
    // ana@example.org:app-pw
    if auth(req.headers()).as_deref() != Some("Basic YW5hQGV4YW1wbGUub3JnOmFwcC1wdw==") || c.revoked {
        return code(401);
    }
    let xml = |entries: String| (StatusCode::MULTI_STATUS, multistatus(&entries)).into_response();
    let file = |name: &str, size: &str| entry(&format!("{FILES}/{name}"), &format!("<d:resourcetype/><d:getcontentlength>{size}</d:getcontentlength><oc:fileid>42</oc:fileid>"));
    match (method.as_str(), path.strip_prefix(FILES).unwrap_or(&path)) {
        ("PROPFIND", "/remote.php/dav/") => xml(entry("/remote.php/dav/", &format!("{DIR}<d:current-user-principal><d:href>/remote.php/dav/principals/users/ana-id/</d:href></d:current-user-principal>"))),
        ("PROPFIND", "/seafdav/") => xml(entry("/seafdav/", DIR)),
        ("PROPFIND", "/") => xml([entry(&format!("{FILES}/"), DIR), file("notes.pdf", "5"), file("huge.bin", "99999999")].concat()),
        ("PROPFIND", "/notes.pdf") => xml(file("notes.pdf", "5")),
        ("PROPFIND", "/huge.bin") => xml(file("huge.bin", "99999999")),
        // Taille annoncée fausse.
        ("PROPFIND", "/liar.bin") => xml(file("liar.bin", "5")),
        ("GET", "/notes.pdf") => {
            c.downloads += 1;
            "hello".into_response()
        }
        ("GET", "/liar.bin") => vec![0u8; MAX_FILE + 1].into_response(),
        ("GET", _) => {
            c.downloads += 1;
            code(500)
        }
        ("DELETE", "/ocs/v2.php/core/apppassword") => {
            c.revoked = true;
            code(200)
        }
        _ => code(404),
    }
}

pub(crate) struct W {
    app: Router,
    store: crate::session_store::PgSessionStore,
    pub(crate) pool: PgPool,
    cloud: Fake,
    base: String,
    pub(crate) ana: Uuid,
    pub(crate) ben: Uuid,
    pub(crate) ws: Uuid,
    pub(crate) task: Uuid,
}

impl W {
    pub(crate) async fn new(pool: PgPool) -> W {
        std::env::set_var("STORAGE_ALLOW_PRIVATE", "true");
        std::env::set_var("LOOTY_SECRET_KEY", "test-key");
        std::fs::create_dir_all(crate::upload::UPLOAD_DIR).unwrap();
        let cloud = Fake::default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        cloud.lock().unwrap().base = base.clone();
        let server = Router::new().fallback(fake).with_state(cloud.clone());
        tokio::spawn(async move { axum::serve(listener, server).await.unwrap() });

        let store = crate::session_store::PgSessionStore::new(pool.clone());
        store.migrate().await.unwrap();
        let mut ids = Vec::new();
        for n in ["ana", "ben"] {
            ids.push(sqlx::query_scalar::<_, Uuid>("INSERT INTO users (email, name) VALUES ($1 || '@example.org', $1) RETURNING id").bind(n).fetch_one(&pool).await.unwrap());
        }
        let ws: Uuid = sqlx::query_scalar("INSERT INTO workspaces (name) VALUES ('Team') RETURNING id").fetch_one(&pool).await.unwrap();
        sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')").bind(ws).bind(ids[0].to_string()).execute(&pool).await.unwrap();
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (workspace_id, name) VALUES ($1, 'B') RETURNING id").bind(ws).fetch_one(&pool).await.unwrap();
        let column: Uuid = sqlx::query_scalar("INSERT INTO board_columns (board_id, name, position) VALUES ($1, 'Todo', 1) RETURNING id").bind(board).fetch_one(&pool).await.unwrap();
        let task: Uuid = sqlx::query_scalar("INSERT INTO tasks (column_id, title, position) VALUES ($1, 'T', 1) RETURNING id").bind(column).fetch_one(&pool).await.unwrap();
        let app = crate::app(AppState::new(pool.clone(), "https://looty.example.org".into()));
        W { app, store, pool, cloud, base, ana: ids[0], ben: ids[1], ws, task }
    }

    pub(crate) async fn api(&self, user: Uuid, method: &str, path: &str, body: Value) -> (u16, Value) {
        let mut record = Record {
            id: Id::default(),
            data: HashMap::from([(crate::access::SESSION_USER_KEY.to_string(), json!(user))]),
            expiry_date: time::OffsetDateTime::now_utc() + time::Duration::days(1),
        };
        self.store.create(&mut record).await.unwrap();
        let req = Request::builder().method(method).uri(path).header("cookie", format!("looty_session={}", record.id)).header("content-type", "application/json");
        let res = self.app.clone().oneshot(req.body(Body::from(body.to_string())).unwrap()).await.unwrap();
        let status = res.status().as_u16();
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    pub(crate) async fn storage(&self, user: Uuid, method: &str, path: &str, body: Value) -> (u16, Value) {
        self.api(user, method, &format!("/api/user/external-storage{path}"), body).await
    }

    async fn webdav(&self, path: &str, password: &str) -> (u16, Value) {
        self.storage(self.ana, "POST", "/webdav", json!({ "url": format!("{}{path}", self.base), "service": "seafile", "username": "ana@example.org", "password": password })).await
    }

    /// Compte connecté par une adresse WebDAV.
    async fn connected(pool: PgPool) -> (W, String) {
        let w = W::new(pool).await;
        let (s, v) = w.webdav(FILES, "app-pw").await;
        assert_eq!(s, 200, "{v}");
        (w, v["id"].as_str().unwrap().to_string())
    }
}

pub(crate) fn refused(answer: (u16, Value), code: &str) {
    assert_eq!((answer.0, answer.1["error"].as_str()), (400, Some(code)));
}

#[sqlx::test]
async fn nextcloud_is_connected_from_the_browser_then_revoked(pool: PgPool) {
    let w = W::new(pool).await;
    let (s, start) = w.storage(w.ana, "POST", "/nextcloud/start", json!({ "server": format!("{}/apps/files", w.base) })).await;
    assert_eq!((s, start["login"].as_str()), (200, Some(format!("{}/login/flow", w.base).as_str())));
    let flow = json!({ "flow": start["flow"] });
    assert_eq!(w.storage(w.ana, "POST", "/nextcloud/poll", flow.clone()).await, (200, json!({ "account": null })));
    w.cloud.lock().unwrap().allowed = true;
    refused(w.storage(w.ben, "POST", "/nextcloud/poll", flow.clone()).await, "ext_storage_flow_expired");
    let (s, v) = w.storage(w.ana, "POST", "/nextcloud/poll", flow).await;
    assert_eq!((s, v["account"]["kind"].as_str()), (200, Some("nextcloud")));

    let (root, secret): (String, String) = sqlx::query_as("SELECT root_url, password_enc FROM external_storages").fetch_one(&w.pool).await.unwrap();
    assert_eq!(root, format!("{}{FILES}/", w.base), "identifiant de la personne, pas son e-mail");
    assert!(!secret.contains("app-pw"));
    assert!(!w.storage(w.ana, "GET", "", Value::Null).await.1.to_string().contains("password"));

    // Reconnecter reste possible à la limite, et révoque le mot de passe remplacé.
    sqlx::query("INSERT INTO external_storages (user_id, kind, name, root_url, username, password_enc) SELECT $1, 'other', 'x', 'https://x.example.org/' || n, 'x', '' FROM generate_series(1, 9) n").bind(w.ana).execute(&w.pool).await.unwrap();
    sqlx::query("UPDATE external_storages SET password_enc = $1 WHERE kind = 'nextcloud'").bind(crate::crypto::encrypt("old-pw")).execute(&w.pool).await.unwrap();
    w.cloud.lock().unwrap().stale = true;
    let (s, start) = w.storage(w.ana, "POST", "/nextcloud/start", json!({ "server": w.base })).await;
    assert_eq!(s, 200, "{start}");
    refused(w.storage(w.ana, "POST", "/nextcloud/start", json!({ "server": "https://elsewhere.example.org" })).await, "ext_storage_too_many");
    let (s, again) = w.storage(w.ana, "POST", "/nextcloud/poll", json!({ "flow": start["flow"] })).await;
    assert_eq!((s, &again["account"]["id"]), (200, &v["account"]["id"]));
    assert!(!w.cloud.lock().unwrap().stale, "ancien mot de passe révoqué");
    sqlx::query("DELETE FROM external_storages WHERE kind = 'other'").execute(&w.pool).await.unwrap();

    let id = v["account"]["id"].as_str().unwrap();
    assert_eq!(w.storage(w.ana, "DELETE", &format!("/{id}"), Value::Null).await.0, 204);
    assert!(w.cloud.lock().unwrap().revoked);
    assert_eq!(w.storage(w.ana, "GET", "", Value::Null).await.1["accounts"], json!([]));
}

#[sqlx::test]
async fn an_account_is_only_used_by_its_owner(pool: PgPool) {
    let (w, id) = W::connected(pool).await;
    let (s, v) = w.storage(w.ana, "GET", &format!("/{id}/files?path="), Value::Null).await;
    assert_eq!((s, v["items"].as_array().unwrap().len()), (200, 2));
    assert_eq!(v["items"][1]["link"], json!(format!("{}/index.php/f/42", w.base)));
    assert_eq!(w.storage(w.ben, "GET", "", Value::Null).await.1["accounts"], json!([]));
    for (method, path) in [("GET", "/files?path="), ("POST", "/import"), ("DELETE", "")] {
        assert_eq!(w.storage(w.ben, method, &format!("/{id}{path}"), json!({ "path": "notes.pdf" })).await.0, 404, "{method} {path}");
    }
}

#[sqlx::test]
async fn a_wrong_address_or_password_is_explained(pool: PgPool) {
    let (w, _) = W::connected(pool).await;
    refused(w.webdav(FILES, "wrong").await, "ext_storage_auth_failed");
    refused(w.webdav("/plain/", "app-pw").await, "ext_storage_not_webdav");
    refused(w.webdav("/elsewhere/", "app-pw").await, "ext_storage_redirected");
    let (s, v) = w.webdav(FILES, "app-pw").await;
    assert_eq!((s, v["kind"].as_str(), v["url"].as_str()), (200, Some("seafile"), Some(format!("{}{FILES}/", w.base).as_str())));
    assert_eq!(w.storage(w.ana, "GET", "", Value::Null).await.1["accounts"].as_array().unwrap().len(), 1, "le même compte n'est pas ajouté deux fois");
}

#[sqlx::test]
async fn the_address_of_the_server_is_enough(pool: PgPool) {
    let w = W::new(pool).await;
    assert_eq!(w.webdav("", "app-pw").await.0, 200);
    let root: String = sqlx::query_scalar("SELECT root_url FROM external_storages").fetch_one(&w.pool).await.unwrap();
    assert_eq!(root, format!("{}/seafdav/", w.base));
    refused(w.webdav("", "wrong").await, "ext_storage_auth_failed");
}

#[sqlx::test]
async fn a_copy_follows_the_task_and_respects_its_rights(pool: PgPool) {
    let (w, id) = W::connected(pool).await;
    let import = format!("/{id}/import");
    let (s, v) = w.storage(w.ana, "POST", &import, json!({ "path": "notes.pdf", "task_id": w.task })).await;
    assert_eq!((s, v["filename"].as_str(), v["size_bytes"].as_i64()), (200, Some("notes.pdf"), Some(5)));
    let path = v["file_path"].as_str().unwrap();
    assert_eq!(std::fs::read(path).unwrap(), b"hello");
    assert_eq!(w.api(w.ben, "GET", &format!("/{path}"), Value::Null).await.0, 404);
    let _ = std::fs::remove_file(path);

    let (s, v) = w.storage(w.ana, "POST", &import, json!({ "path": "notes.pdf", "workspace": w.ws })).await;
    assert_eq!((s, v["name"].as_str(), v["mime"].as_str()), (200, Some("notes.pdf"), Some("application/pdf")));
    let _ = std::fs::remove_file(v["url"].as_str().unwrap().trim_start_matches('/'));

    // Aucun droit sur la destination : le stockage n'est pas contacté.
    let before = w.cloud.lock().unwrap().downloads;
    let (outside, column): (Uuid, Uuid) = {
        let ws: Uuid = sqlx::query_scalar("INSERT INTO workspaces (name) VALUES ('Other') RETURNING id").fetch_one(&w.pool).await.unwrap();
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (workspace_id, name) VALUES ($1, 'B') RETURNING id").bind(ws).fetch_one(&w.pool).await.unwrap();
        (ws, sqlx::query_scalar("INSERT INTO board_columns (board_id, name, position) VALUES ($1, 'Todo', 1) RETURNING id").bind(board).fetch_one(&w.pool).await.unwrap())
    };
    let task: Uuid = sqlx::query_scalar("INSERT INTO tasks (column_id, title, position) VALUES ($1, 'T', 1) RETURNING id").bind(column).fetch_one(&w.pool).await.unwrap();
    assert!(w.storage(w.ana, "POST", &import, json!({ "path": "notes.pdf", "task_id": task })).await.0 >= 400);
    assert!(w.storage(w.ana, "POST", &import, json!({ "path": "notes.pdf", "workspace": outside })).await.0 >= 400);
    assert_eq!(w.cloud.lock().unwrap().downloads, before);
}

#[sqlx::test]
async fn a_file_too_large_is_never_kept(pool: PgPool) {
    let (w, id) = W::connected(pool).await;
    let import = format!("/{id}/import");
    refused(w.storage(w.ana, "POST", &import, json!({ "path": "huge.bin", "task_id": w.task })).await, "ext_storage_too_large");
    assert_eq!(w.cloud.lock().unwrap().downloads, 0);
    refused(w.storage(w.ana, "POST", &import, json!({ "path": "liar.bin", "task_id": w.task })).await, "ext_storage_too_large");
    refused(w.storage(w.ana, "POST", &import, json!({ "path": "missing.pdf", "task_id": w.task })).await, "ext_storage_not_found");
    let kept: i64 = sqlx::query_scalar("SELECT count(*) FROM task_attachments").fetch_one(&w.pool).await.unwrap();
    assert_eq!(kept, 0);
}

#[test]
fn an_unfinished_copy_is_erased() {
    let path = std::env::temp_dir().join(format!("looty-{}", Uuid::new_v4()));
    std::fs::write(&path, "half").unwrap();
    drop(Partial(Some(path.to_string_lossy().into_owned())));
    assert!(!path.exists());
}

#[sqlx::test]
async fn a_link_is_added_to_a_task_by_who_can_edit_it(pool: PgPool) {
    let w = W::new(pool).await;
    let path = format!("/api/boards/tasks/{}/links", w.task);
    let link = json!({ "name": "notes.pdf", "url": "https://cloud.example.org/index.php/f/42" });
    let (s, v) = w.api(w.ana, "POST", &path, link.clone()).await;
    assert_eq!((s, v["name"].as_str()), (200, Some("notes.pdf")));
    refused(w.api(w.ana, "POST", &path, json!({ "name": "x", "url": "javascript:alert(1)" })).await, "task_link_invalid");
    assert_eq!(w.api(w.ana, "GET", &path, Value::Null).await.1.as_array().unwrap().len(), 1);
    let one = format!("{path}/{}", v["id"].as_str().unwrap());
    for (method, path) in [("GET", &path), ("POST", &path), ("DELETE", &one)] {
        assert_eq!(w.api(w.ben, method, path, link.clone()).await.0, 404, "{method}");
    }
    assert_eq!(w.api(w.ana, "DELETE", &one, Value::Null).await.0, 204);
}
