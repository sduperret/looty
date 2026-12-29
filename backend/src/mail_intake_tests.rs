//! Tâches par e-mail : des messages signés par une clé d'essai, dont le « DNS » est un cache rempli d'avance.

use super::*;
use mail_auth::{
    crypto::Ed25519Key,
    dkim::{DkimSigner, DomainKey},
    dns::{ResolverCache, TxtRecord, TxtRecordParser},
    headers::HeaderWriter,
};
use std::borrow::Borrow;
use std::hash::Hash;

struct Txt(HashMap<Box<str>, TxtRecord>);

impl ResolverCache<Box<str>, TxtRecord> for Txt {
    fn get<Q>(&self, name: &Q) -> Option<TxtRecord>
    where
        Box<str>: Borrow<Q>,
        Q: Hash + Eq + ?Sized,
    {
        self.0.get(name).cloned()
    }
    fn remove<Q>(&self, _: &Q) -> Option<TxtRecord>
    where
        Box<str>: Borrow<Q>,
        Q: Hash + Eq + ?Sized,
    {
        None
    }
    fn insert(&self, _: Box<str>, _: TxtRecord, _: Instant) {}
}

struct Dns(Txt);

impl DnsCache for Dns {
    type Txt = Txt;
    type Mx = NoCache;
    type Ipv4 = NoCache;
    type Ipv6 = NoCache;
    type Ptr = NoCache;
    fn txt(&self) -> Option<&Txt> {
        Some(&self.0)
    }
    fn mx(&self) -> Option<&NoCache> {
        None
    }
    fn ipv4(&self) -> Option<&NoCache> {
        None
    }
    fn ipv6(&self) -> Option<&NoCache> {
        None
    }
    fn ptr(&self) -> Option<&NoCache> {
        None
    }
}

struct Bench {
    state: AppState,
    cfg: Config,
    auth: MessageAuthenticator,
    dns: Dns,
    key: Vec<u8>,
    ws: Uuid,
    ana: AuthUser,
    board: Uuid,
}

const ALL: &[&str] = &["From", "To", "Cc", "Subject", "Message-ID"];

impl Bench {
    async fn new(pool: &PgPool) -> Self {
        use base64::Engine;
        let key = Ed25519Key::generate_pkcs8().unwrap();
        let public = base64::engine::general_purpose::STANDARD.encode(Ed25519Key::from_pkcs8_der(&key).unwrap().public_key());
        let record = |d: &str| (format!("s._domainkey.{d}.").into(), TxtRecord::from(DomainKey::parse(format!("v=DKIM1; k=ed25519; p={public}").as_bytes())));
        let dns = Dns(Txt(["asso.fr", "mail.asso.fr", "pirate.fr"].map(record).into_iter().collect()));
        sqlx::query(
            "INSERT INTO mail_intake (address, imap_host, imap_port, security, username, password_enc, folder, active, test_token) VALUES ('looty@example.com', 'imap.invalid', 993, 'tls', 'l', '', 'Looty-processed', TRUE, 't')",
        )
        .execute(pool)
        .await
        .unwrap();
        let ws: Uuid = sqlx::query_scalar("INSERT INTO workspaces (name) VALUES ('Asso') RETURNING id").fetch_one(pool).await.unwrap();
        let mut b = Bench {
            state: AppState::new(pool.clone(), "http://localhost".into()),
            cfg: config(pool).await.unwrap().unwrap(),
            auth: MessageAuthenticator::new_cloudflare_tls().unwrap(),
            dns,
            key,
            ws,
            ana: AuthUser { id: Uuid::nil(), is_super_admin: false },
            board: Uuid::nil(),
        };
        b.ana = b.member("ana@asso.fr", Some("member")).await;
        b.board = b.new_board("Site web").await;
        sqlx::query("UPDATE boards SET mail_alias = 'site' WHERE id = $1").bind(b.board).execute(pool).await.unwrap();
        b
    }

    fn pool(&self) -> &PgPool {
        &self.state.pool
    }

    async fn member(&self, email: &str, role: Option<&str>) -> AuthUser {
        let id: Uuid = sqlx::query_scalar("INSERT INTO users (email, name, email_verified_at, locale) VALUES ($1, 'Ana', NOW(), 'fr') RETURNING id").bind(email).fetch_one(self.pool()).await.unwrap();
        if let Some(role) = role {
            sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)").bind(self.ws).bind(id.to_string()).bind(role).execute(self.pool()).await.unwrap();
        }
        AuthUser { id, is_super_admin: false }
    }

    async fn new_board(&self, name: &str) -> Uuid {
        let id: Uuid = sqlx::query_scalar("INSERT INTO boards (workspace_id, name, extensions) VALUES ($1, $2, '{email}') RETURNING id").bind(self.ws).bind(name).fetch_one(self.pool()).await.unwrap();
        for (i, c) in ["Idées", "À faire"].iter().enumerate() {
            sqlx::query("INSERT INTO board_columns (board_id, name, position) VALUES ($1, $2, $3)").bind(id).bind(c).bind(i as i32 + 1).execute(self.pool()).await.unwrap();
        }
        id
    }

    fn signed_by(&self, domain: &str, headers: &[&str], partial: bool, raw: &str) -> String {
        let signature = DkimSigner::from_key(Ed25519Key::from_pkcs8_der(&self.key).unwrap())
            .domain(domain)
            .selector("s")
            .headers(headers.iter().copied())
            .body_length(partial)
            .sign(raw.as_bytes())
            .unwrap();
        format!("{}{raw}", signature.to_header())
    }

    fn signed(&self, raw: &str) -> String {
        self.signed_by("asso.fr", ALL, false, raw)
    }

    async fn receive(&self, raw: &str) -> Outcome {
        handle(&self.state, &self.cfg, &self.auth, Some(&self.dns), raw.as_bytes()).await.unwrap()
    }

    async fn created(&self, raw: &str) -> Uuid {
        match self.receive(raw).await {
            Outcome::Created(id) => id,
            other => panic!("{other:?}"),
        }
    }

    async fn place(&self, task: Uuid) -> (String, String, String) {
        sqlx::query_as("SELECT t.title, c.name, b.name FROM tasks t JOIN board_columns c ON c.id = t.column_id JOIN boards b ON b.id = c.board_id WHERE t.id = $1").bind(task).fetch_one(self.pool()).await.unwrap()
    }

    async fn count(&self, sql: &'static str) -> i64 {
        sqlx::query_scalar(sql).fetch_one(self.pool()).await.unwrap()
    }
}

fn mail(from: &str, to: &str, id: &str) -> String {
    format!("From: Ana <{from}>\r\nTo: {to}\r\nSubject: Re: Refaire la page\r\nMessage-ID: <{id}@asso.fr>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nBonjour,\r\n\r\nvoir la page.\r\n")
}

#[sqlx::test]
async fn a_signed_message_from_a_member_becomes_a_task(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let raw = b.signed(&mail("Ana@Asso.fr", "Looty+Site@example.com", "1"));
    let task = b.created(&raw).await;
    assert_eq!(b.place(task).await, ("Refaire la page".into(), "Idées".into(), "Site web".into()));
    let (description, by): (String, Uuid) = sqlx::query_as("SELECT t.description, a.user_id FROM tasks t JOIN task_activities a ON a.task_id = t.id AND a.activity_type = 'from_mail' WHERE t.id = $1").bind(task).fetch_one(&pool).await.unwrap();
    assert!(description.contains("voir la page"), "{description}");
    assert_eq!(by, b.ana.id);
    assert_eq!(b.receive(&raw).await, Outcome::Skipped);
    assert_eq!(b.count("SELECT count(*) FROM tasks").await, 1);
    let kept: (String, String) = sqlx::query_as("SELECT subject, excerpt FROM mail_intake_messages").fetch_one(&pool).await.unwrap();
    assert_eq!(kept, (String::new(), String::new()), "le contenu d'un message traité n'est pas gardé");
}

#[sqlx::test]
async fn the_board_says_which_tasks_came_by_mail(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let state = async || crate::extensions::status_of(&pool, b.board, crate::extensions::EMAIL, true).await.unwrap();
    assert_eq!(state().await, (None, None, None));
    let mailed = b.created(&b.signed(&mail("ana@asso.fr", "looty+site@example.com", "1"))).await;
    assert!(state().await.1.is_some(), "la dernière activité est connue");
    let typed: Uuid = sqlx::query_scalar("INSERT INTO tasks (column_id, title, position) SELECT column_id, 'À la main', 9 FROM tasks WHERE id = $1 RETURNING id").bind(mailed).fetch_one(&pool).await.unwrap();

    let axum::Json(board) = crate::board::get_board(axum::extract::State(pool.clone()), b.ana, axum::extract::Path(b.board)).await.unwrap();
    let board = serde_json::to_value(board).unwrap();
    let origin = |id: Uuid| board["columns"].as_array().unwrap().iter().flat_map(|c| c["tasks"].as_array().unwrap()).find(|t| t["id"] == json!(id)).unwrap().get("from_mail").cloned();
    assert_eq!((origin(mailed), origin(typed)), (Some(json!(true)), None));
    // La tâche seule, envoyée en temps réel, dit la même chose que le tableau.
    assert!(crate::board::load_task_enriched(&pool, mailed).await.unwrap().from_mail);
    assert!(!crate::board::load_task_enriched(&pool, typed).await.unwrap().from_mail);
}

#[sqlx::test]
async fn attachments_follow_the_task(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let raw = "From: ana@asso.fr\r\nTo: looty+site@example.com\r\nSubject: Devis\r\nMessage-ID: <pj@asso.fr>\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nCi-joint\r\n--b\r\nContent-Type: text/plain; name=devis.txt\r\nContent-Disposition: attachment; filename=devis.txt\r\n\r\ncontenu\r\n--b\r\nContent-Type: text/plain; name=vide.txt\r\nContent-Disposition: attachment; filename=vide.txt\r\n\r\n\r\n--b--\r\n";
    std::fs::create_dir_all(crate::upload::UPLOAD_DIR).unwrap();
    let task = b.created(&b.signed(raw)).await;
    let files: Vec<(String, String)> = sqlx::query_as("SELECT filename, file_path FROM task_attachments WHERE task_id = $1").bind(task).fetch_all(&pool).await.unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].0, "devis.txt");
    let _ = std::fs::remove_file(&files[0].1);
    let details: serde_json::Value = sqlx::query_scalar("SELECT new_value FROM task_activities WHERE task_id = $1 AND activity_type = 'from_mail'").bind(task).fetch_one(&pool).await.unwrap();
    assert_eq!(details["left_out"], json!(["vide.txt"]));
}

/// Une signature ne prouve rien si elle vient d'un autre domaine, laisse un en-tête utile ou une partie
/// du texte hors de contrôle, ou si le message a changé depuis.
#[sqlx::test]
async fn a_weak_signature_waits_for_confirmation(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let to = "looty+site@example.com";
    let cases = [
        ("sans signature", mail("ana@asso.fr", to, "a")),
        ("autre domaine", b.signed_by("pirate.fr", ALL, false, &mail("ana@asso.fr", to, "b"))),
        ("sous-domaine", b.signed_by("mail.asso.fr", ALL, false, &mail("ana@asso.fr", to, "c"))),
        ("texte ajoutable", b.signed_by("asso.fr", ALL, true, &mail("ana@asso.fr", to, "d"))),
        ("texte modifié", b.signed(&mail("ana@asso.fr", to, "e")).replace("voir", "payer")),
        ("destinataire non signé", b.signed_by("asso.fr", &["From", "Subject", "Message-ID"], false, &mail("ana@asso.fr", to, "f"))),
        ("destinataire ajouté", b.signed(&mail("ana@asso.fr", "bob@pirate.fr", "g")).replacen("To: bob", "Cc: looty+site@example.com\r\nTo: bob", 1)),
        ("second objet", format!("Subject: Autre\r\n{}", b.signed(&mail("ana@asso.fr", to, "h")))),
    ];
    for (n, (why, raw)) in cases.iter().enumerate() {
        assert_eq!(b.receive(raw).await, Outcome::Pending, "{why}");
        assert_eq!(b.count("SELECT count(*) FROM mail_intake_messages WHERE status = 'pending'").await, n as i64 + 1, "{why}");
    }
    assert_eq!(b.count("SELECT count(*) FROM tasks").await, 0);
    let told: Vec<serde_json::Value> = sqlx::query_scalar("SELECT data FROM notifications WHERE user_id = $1 AND kind = 'mail_confirm'").bind(b.ana.id).fetch_all(&pool).await.unwrap();
    assert_eq!(told, [json!({ "count": cases.len() })], "une seule notification");
}

#[sqlx::test]
async fn a_parent_domain_may_sign_and_two_senders_never_pass(pool: PgPool) {
    let b = Bench::new(&pool).await;
    b.member("zoe@mail.asso.fr", Some("member")).await;
    b.created(&b.signed(&mail("zoe@mail.asso.fr", "looty+site@example.com", "1"))).await;
    let two = b.signed(&mail("ana@asso.fr>, Bob <bob@pirate.fr", "looty+site@example.com", "2"));
    assert_eq!(b.receive(&two).await, Outcome::Rejected("unknown_sender"));
    let twice = format!("From: bob@pirate.fr\r\n{}", b.signed(&mail("ana@asso.fr", "looty+site@example.com", "3")));
    assert_eq!(b.receive(&twice).await, Outcome::Rejected("unknown_sender"));
}

#[sqlx::test]
async fn strangers_and_robots_leave_nothing_behind(pool: PgPool) {
    let b = Bench::new(&pool).await;
    assert_eq!(b.receive(&b.signed_by("pirate.fr", ALL, false, &mail("bob@pirate.fr", "looty@example.com", "1"))).await, Outcome::Rejected("unknown_sender"));
    assert_eq!(b.receive(&b.signed(&mail("ana@asso.fr", "bob@pirate.fr", "2"))).await, Outcome::Rejected("not_addressed"));
    assert_eq!(b.receive(&format!("Auto-Submitted: auto-replied\r\n{}", mail("ana@asso.fr", "looty@example.com", "3"))).await, Outcome::Rejected("automatic"));
    assert_eq!(b.receive(&mail("looty@example.com", "looty@example.com", "4")).await, Outcome::Rejected("own_address"));
    assert_eq!(b.receive(&mail("looty@example.com", "looty+site@example.com", "4b")).await, Outcome::Rejected("own_address"));
    assert_eq!(b.receive(&mail("notif@example.com", "looty+looty-test-t@example.com", "4c")).await, Outcome::Skipped);
    let traces: Vec<(Option<Uuid>, String, String)> = sqlx::query_as("SELECT user_id, subject, excerpt FROM mail_intake_messages").fetch_all(&pool).await.unwrap();
    assert_eq!(traces, vec![(None, String::new(), String::new()); 5]);
    assert_eq!(b.count("SELECT count(*) FROM tasks").await, 0);

    // Compte suspendu, ou adresse non vérifiée : inconnue.
    sqlx::query("UPDATE users SET is_suspended = TRUE WHERE id = $1").bind(b.ana.id).execute(&pool).await.unwrap();
    assert_eq!(b.receive(&b.signed(&mail("ana@asso.fr", "looty@example.com", "5"))).await, Outcome::Rejected("unknown_sender"));
    sqlx::query("UPDATE users SET is_suspended = FALSE, email_verified_at = NULL WHERE id = $1").bind(b.ana.id).execute(&pool).await.unwrap();
    assert_eq!(b.receive(&b.signed(&mail("ana@asso.fr", "looty@example.com", "6"))).await, Outcome::Rejected("unverified_sender"));
}

/// Un membre peut avoir la boîte de Looty pour adresse : il vise un tableau, une notification jamais.
#[sqlx::test]
async fn a_member_may_write_from_the_mailbox_itself(pool: PgPool) {
    let b = Bench::new(&pool).await;
    b.member("looty@example.com", Some("member")).await;
    assert_eq!(b.receive(&mail("looty@example.com", "looty+site@example.com", "1")).await, Outcome::Pending);
    assert_eq!(b.receive(&mail("looty@example.com", "looty@example.com", "2")).await, Outcome::Rejected("own_address"));
}

#[sqlx::test]
async fn the_address_chooses_the_board_within_the_rights_of_the_member(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let arrival: Uuid = sqlx::query_scalar("SELECT id FROM board_columns WHERE board_id = $1 AND name = 'À faire'").bind(b.board).fetch_one(&pool).await.unwrap();
    sqlx::query("UPDATE boards SET mail_column_id = $2 WHERE id = $1").bind(b.board).bind(arrival).execute(&pool).await.unwrap();
    let t = b.created(&b.signed(&mail("ana@asso.fr", "bob@x.fr, looty+site@example.com", "1"))).await;
    assert_eq!(b.place(t).await.1, "À faire");

    // Nom inconnu, puis adresse simple : le même tableau personnel, créé une seule fois.
    for (id, to) in [("2", "looty+inconnu@example.com"), ("3", "looty@example.com")] {
        let t = b.created(&b.signed(&mail("ana@asso.fr", to, id))).await;
        assert_eq!(b.place(t).await.2, "À trier");
        assert_eq!(b.count("SELECT count(*) FROM task_assignees").await, id.parse::<i64>().unwrap() - 1);
    }
    assert_eq!(b.count("SELECT count(*) FROM boards WHERE name = 'À trier'").await, 1);

    let _ = set_default_board(State(b.state.clone()), b.ana.clone(), Json(DefaultBoard { board_id: Some(b.board) })).await.unwrap();
    let t = b.created(&b.signed(&mail("ana@asso.fr", "looty@example.com", "4"))).await;
    assert_eq!(b.place(t).await.2, "Site web");

    // Lecture seule, ou hors de l'espace : jamais dans ce tableau, et rien ne dit qu'il existe.
    for (email, role) in [("vic@asso.fr", Some("viewer")), ("out@asso.fr", None)] {
        let who = b.member(email, role).await;
        let t = b.created(&b.signed(&mail(email, "looty+site@example.com", email))).await;
        assert_eq!(b.place(t).await.2, "À trier", "{email}");
        assert!(set_default_board(State(b.state.clone()), who, Json(DefaultBoard { board_id: Some(b.board) })).await.is_err());
    }
    // L'administrateur de l'instance n'entre pas par mail dans un espace dont il n'est pas membre.
    let root = b.member("root@asso.fr", None).await;
    sqlx::query("UPDATE users SET is_super_admin = TRUE WHERE id = $1").bind(root.id).execute(&pool).await.unwrap();
    let t = b.created(&b.signed(&mail("root@asso.fr", "looty+site@example.com", "9"))).await;
    assert_eq!(b.place(t).await.2, "À trier");
}

#[sqlx::test]
async fn waiting_messages_are_capped_and_can_be_ignored(pool: PgPool) {
    let b = Bench::new(&pool).await;
    for i in 0..PENDING_MAX {
        assert_eq!(b.receive(&mail("ana@asso.fr", "looty+site@example.com", &format!("w{i}"))).await, Outcome::Pending);
    }
    assert_eq!(b.receive(&mail("ana@asso.fr", "looty+site@example.com", "more")).await, Outcome::Rejected("too_many_pending"));
    let Json(list) = list_pending(State(b.state.clone()), b.ana.clone()).await.unwrap();
    assert_eq!((list.len(), list[0].subject.as_str(), list[0].board_name.as_deref()), (20, "Refaire la page", Some("Site web")));

    let ids: Vec<Uuid> = list.iter().map(|p| p.id).collect();
    let bob = b.member("bob@asso.fr", Some("member")).await;
    let _ = decide(State(b.state.clone()), bob, Json(DecideReq { ids: ids.clone(), create: false })).await.unwrap();
    assert_eq!(b.count("SELECT count(*) FROM mail_intake_messages WHERE status = 'pending'").await, 20, "chacun ne décide que des siens");
    let _ = decide(State(b.state.clone()), b.ana.clone(), Json(DecideReq { ids, create: false })).await.unwrap();
    assert_eq!(b.count("SELECT count(*) FROM mail_intake_messages WHERE status = 'pending' OR (status = 'ignored' AND subject <> '')").await, 0);
    assert_eq!(b.count("SELECT count(*) FROM notifications WHERE kind = 'mail_confirm' AND read_at IS NULL").await, 0);
    // Un message ignoré qui revient ne réapparaît pas.
    assert_eq!(b.receive(&mail("ana@asso.fr", "looty+site@example.com", "w0")).await, Outcome::Skipped);
}

#[sqlx::test]
async fn a_flood_of_signed_messages_ends_up_waiting(pool: PgPool) {
    let b = Bench::new(&pool).await;
    sqlx::query("INSERT INTO mail_intake_messages (user_id, message_id, raw_sha256, status) SELECT $1, 'x' || n, '', 'created' FROM generate_series(1, $2) n").bind(b.ana.id).bind(CREATED_PER_DAY as i32).execute(&pool).await.unwrap();
    assert_eq!(b.receive(&b.signed(&mail("ana@asso.fr", "looty@example.com", "1"))).await, Outcome::Pending);
    let reason: String = sqlx::query_scalar("SELECT reason FROM mail_intake_messages WHERE status = 'pending'").fetch_one(&pool).await.unwrap();
    assert_eq!(reason, "too_many");
}

#[sqlx::test]
async fn old_traces_go_away(pool: PgPool) {
    let b = Bench::new(&pool).await;
    assert_eq!(b.receive(&mail("ana@asso.fr", "looty@example.com", "1")).await, Outcome::Pending);
    sqlx::query("UPDATE mail_intake_messages SET created_at = NOW() - interval '15 days'").execute(&pool).await.unwrap();
    forget_old(&b.state, 30).await.unwrap();
    assert_eq!(b.count("SELECT count(*) FROM mail_intake_messages WHERE status = 'ignored' AND subject = ''").await, 1);
    assert_eq!(b.count("SELECT count(*) FROM notifications WHERE read_at IS NULL").await, 0);
    sqlx::query("UPDATE mail_intake_messages SET created_at = NOW() - interval '31 days'").execute(&pool).await.unwrap();
    forget_old(&b.state, 30).await.unwrap();
    assert_eq!(b.count("SELECT count(*) FROM mail_intake_messages").await, 0);
}

#[sqlx::test]
async fn the_address_of_the_provider_is_known_without_a_link(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let ana = Some(b.ana.id);
    remember_oidc_email(&pool, b.ana.id, "main", "ana@uni.fr", false).await;
    assert_eq!(member_by_email(&pool, "ana@uni.fr").await.unwrap(), None);
    for _ in 0..2 {
        remember_oidc_email(&pool, b.ana.id, "main", "ana@uni.fr", true).await;
    }
    assert_eq!(member_by_email(&pool, "ana@uni.fr").await.unwrap(), ana);
    // L'adresse change chez le fournisseur, puis n'est plus déclarée vérifiée.
    remember_oidc_email(&pool, b.ana.id, "main", "ana@new.fr", true).await;
    assert_eq!(member_by_email(&pool, "ana@uni.fr").await.unwrap(), None);
    assert_eq!(member_by_email(&pool, "ana@new.fr").await.unwrap(), ana);
    remember_oidc_email(&pool, b.ana.id, "main", "ana@new.fr", false).await;
    assert_eq!(member_by_email(&pool, "ana@new.fr").await.unwrap(), None);

    // Deux comptes prouvent la même adresse : on ne choisit pas à leur place.
    let bob = b.member("bob@asso.fr", None).await;
    remember_oidc_email(&pool, bob.id, "main", "ana@asso.fr", true).await;
    assert_eq!(member_by_email(&pool, "ana@asso.fr").await.unwrap(), None);
}

#[sqlx::test]
async fn a_link_only_works_for_the_person_who_asked(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let bob = b.member("bob@asso.fr", None).await;
    let ask = |user: Uuid, email: &'static str, token: &'static str| {
        sqlx::query("INSERT INTO user_emails (user_id, email, source, token_hash, token_expires_at) VALUES ($1, $2, 'manual', $3, NOW() + interval '1 day')").bind(user).bind(email).bind(hash_token(token)).execute(&pool)
    };
    let verify = |user: &AuthUser, token: &str| verify_email(State(b.state.clone()), user.clone(), Json(VerifyReq { token: token.into() }));
    ask(b.ana.id, "ana@perso.fr", "tok").await.unwrap();
    assert!(verify(&bob, "tok").await.is_err());
    assert_eq!(member_by_email(&pool, "ana@perso.fr").await.unwrap(), None);
    let _ = verify(&b.ana, "tok").await.unwrap();
    assert_eq!(member_by_email(&pool, "ana@perso.fr").await.unwrap(), Some(b.ana.id));
    assert!(verify(&b.ana, "tok").await.is_err(), "un lien ne sert qu'une fois");
    ask(bob.id, "ana@perso.fr", "tok2").await.unwrap();
    assert!(matches!(verify(&bob, "tok2").await, Err(ApiError::BadRequest(e)) if e == "mail_address_taken"));
    ask(bob.id, "late@perso.fr", "tok3").await.unwrap();
    sqlx::query("UPDATE user_emails SET token_expires_at = NOW() WHERE email = 'late@perso.fr'").execute(&pool).await.unwrap();
    assert!(verify(&bob, "tok3").await.is_err());
}

#[sqlx::test]
async fn each_board_proposes_its_own_address(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let owner = b.member("chef@asso.fr", Some("owner")).await;
    let (one, two) = (b.new_board("Été & Fêtes").await, b.new_board("été fêtes").await);
    let get = |u: &AuthUser, id: Uuid| board_mail(State(b.state.clone()), u.clone(), Path(id));
    assert_eq!(get(&b.ana, one).await.unwrap().0["address"], "looty+ete-fetes@example.com");
    let second = "looty+ete-fetes-2@example.com";
    assert_eq!(get(&b.ana, two).await.unwrap().0["address"], second);
    let set = |u: &AuthUser, column: Option<Uuid>| set_board_mail(State(b.state.clone()), u.clone(), Path(two), Json(BoardMailReq { column_id: column }));
    let vic = b.member("vic@asso.fr", Some("viewer")).await;
    assert!(matches!(set(&vic, None).await, Err(ApiError::Forbidden)));
    let column = |board: Uuid| sqlx::query_scalar::<_, Uuid>("SELECT id FROM board_columns WHERE board_id = $1 LIMIT 1").bind(board).fetch_one(&pool);
    let (elsewhere, here) = (column(one).await.unwrap(), column(two).await.unwrap());
    assert!(set(&owner, Some(elsewhere)).await.is_err());
    // Ni le réglage de la colonne ni un nouveau nom ne changent l'adresse.
    sqlx::query("UPDATE boards SET name = 'Autre nom' WHERE id = $1").bind(two).execute(&pool).await.unwrap();
    let saved = set(&owner, Some(here)).await.unwrap().0;
    assert_eq!((&saved["address"], &saved["column_id"]), (&json!(second), &json!(here)));
    assert!(get(&b.member("out@asso.fr", None).await, one).await.is_err());

    sqlx::query("UPDATE mail_intake SET active = FALSE").execute(&pool).await.unwrap();
    assert_eq!(get(&b.ana, one).await.unwrap().0, json!({ "enabled": false }));
}

#[sqlx::test]
async fn settings_and_originals_are_reserved(pool: PgPool) {
    let b = Bench::new(&pool).await;
    assert!(get_settings(State(b.state.clone()), b.ana.clone()).await.is_err());
    let root = AuthUser { id: b.ana.id, is_super_admin: true };
    let shown = get_settings(State(b.state.clone()), root.clone()).await.unwrap().0;
    assert!(!shown.to_string().contains("password"), "{shown}");
    assert_eq!(shown["test_address"], "looty+looty-test-t@example.com");
    let bob = b.member("bob@asso.fr", Some("member")).await;
    let task = b.created(&b.signed(&mail("ana@asso.fr", "looty+site@example.com", "1"))).await;
    assert!(matches!(original_of(&b.state, &bob, task).await, Err(ApiError::BadRequest(e)) if e == "mail_original_gone"));

    b.receive(&mail("ana@asso.fr", "looty@example.com", "2")).await;
    let _ = delete_settings(State(b.state.clone()), root).await.unwrap();
    assert_eq!(b.count("SELECT count(*) FROM mail_intake_messages WHERE status = 'pending'").await, 0);
}

#[sqlx::test]
async fn the_excerpt_keeps_paragraphs_apart(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let raw = mail("ana@asso.fr", "looty@example.com", "e").replace("text/plain", "text/html").replace("Bonjour,", "<h2>Demande</h2><p>Bonjour,</p>");
    b.receive(&raw).await;
    let excerpt: String = sqlx::query_scalar("SELECT excerpt FROM mail_intake_messages WHERE status = 'pending'").fetch_one(&pool).await.unwrap();
    assert_eq!(excerpt, "Demande Bonjour, voir la page.");
}

#[sqlx::test]
async fn another_mailbox_needs_the_notification_account(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let admin = AuthUser { id: b.ana.id, is_super_admin: true };
    let other = SettingsReq { address: "autre@example.com".into(), imap_host: "imap.invalid".into(), imap_port: 993, security: "tls".into(), username: "autre".into(), password: Some("x".into()), keep_days: 30 };
    let refused = put_settings(State(b.state.clone()), admin, Json(other)).await;
    assert!(matches!(refused, Err(ApiError::BadRequest(ref e)) if e == "smtp_not_configured"));
    let c = config(&pool).await.unwrap().unwrap();
    assert!(c.active && c.address == "looty@example.com", "la boîte en service ne change pas");
}

#[sqlx::test]
async fn an_inactive_board_address_leads_to_the_default_board(pool: PgPool) {
    let b = Bench::new(&pool).await;
    let get = || async { board_mail(State(b.state.clone()), b.ana.clone(), Path(b.board)).await.unwrap().0 };
    let extensions = |list: &'static str| sqlx::query("UPDATE boards SET extensions = $2::text[] WHERE id = $1").bind(b.board).bind(list).execute(&pool);
    let address = get().await["address"].clone();
    // Non signé : le message attend, pendant que l'extension est désactivée.
    assert_eq!(b.receive(&mail("ana@asso.fr", "looty+site@example.com", "wait")).await, Outcome::Pending);
    extensions("{}").await.unwrap();
    assert_eq!(get().await, json!({ "enabled": false }));
    let column = set_board_mail(State(b.state.clone()), b.member("chef@asso.fr", Some("owner")).await, Path(b.board), Json(BoardMailReq { column_id: None })).await;
    assert!(matches!(column, Err(ApiError::BadRequest(e)) if e == "extension_off"));

    let task = b.created(&b.signed(&mail("ana@asso.fr", "looty+site@example.com", "1"))).await;
    assert_eq!(b.place(task).await.2, "À trier", "like an unknown address");
    let raw = mail("ana@asso.fr", "looty+site@example.com", "wait");
    let msg = MessageParser::default().parse(raw.as_bytes()).unwrap();
    let late = create_task(&b.state, &b.ana, &msg, "sha", Some(b.board)).await.unwrap();
    assert_eq!(b.place(late).await.2, "À trier");

    extensions("{email}").await.unwrap();
    assert_eq!(get().await["address"], address, "the address comes back unchanged");
    let task = b.created(&b.signed(&mail("ana@asso.fr", "looty+site@example.com", "2"))).await;
    assert_eq!(b.place(task).await.2, "Site web");
}
