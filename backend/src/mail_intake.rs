//! Adresse de l'instance : un membre écrit à `looty+tableau@…` et son message devient une tâche (ADR 0029).
//!
//! L'adresse n'est pas secrète. C'est l'expéditeur qui donne le droit : adresse vérifiée d'un membre,
//! signature DKIM valide de son domaine, puis ses droits habituels sur le tableau. Un message d'un membre
//! que la signature ne prouve pas attend sa confirmation dans Looty.

use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use chrono::{DateTime, Utc};
use futures::TryStreamExt;
use mail_auth::{
    dns::{DnsCache, NoCache, Parameters},
    AuthenticatedMessage, DkimResult, MessageAuthenticator,
};
use mail_parser::{HeaderName, Message, MessageParser};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use uuid::Uuid;

use crate::access::{hash_token, level, AuthUser};
use crate::admin::require_super_admin;
use crate::error::{ApiError, ApiResult};
use crate::mailbox::{imap_err, Imap};
use crate::mailclient::{delete_uids, fetch_raw, move_uids};
use crate::state::AppState;

const FOLDER: &str = "Looty-processed";
const PENDING_DAYS: i32 = 14;
const PENDING_MAX: i64 = 20;
/// Au-delà, les messages d'une personne attendent sa confirmation (boucle de transfert, script…).
const CREATED_PER_DAY: i64 = 100;
const REJECTED_KEPT: i64 = 500;
const MANUAL_EMAILS: i64 = 5;
const LINKS_PER_DAY: usize = 10;
const ATTEMPTS: u32 = 5;
/// Réveille la relève quand l'administration vient d'enregistrer une boîte.
static CONFIGURED: tokio::sync::Notify = tokio::sync::Notify::const_new();

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(my_intake))
        .route("/default-board", put(set_default_board))
        .route("/emails", post(add_email))
        .route("/emails/verify", post(verify_email))
        .route("/emails/{id}", delete(delete_email))
        .route("/pending", get(list_pending))
        .route("/pending/decide", post(decide))
        .route("/original/{task_id}", get(original))
        .route("/original/{task_id}/raw", get(original_raw))
}

pub fn board_routes() -> Router<AppState> {
    Router::new().route("/", get(board_mail).put(set_board_mail))
}

pub fn admin_routes() -> Router<AppState> {
    Router::new().route("/", get(get_settings).put(put_settings).delete(delete_settings)).route("/test", post(retest))
}

#[derive(sqlx::FromRow, Clone)]
pub(crate) struct Config {
    address: String,
    imap_host: String,
    imap_port: i32,
    security: String,
    username: String,
    password_enc: String,
    folder: String,
    keep_days: i32,
    active: bool,
    test_token: String,
    test_sent_at: Option<DateTime<Utc>>,
    uid_validity: Option<i64>,
    first_uid: i64,
    last_check_at: Option<DateTime<Utc>>,
    last_error: Option<String>,
}

pub(crate) async fn config(pool: &PgPool) -> ApiResult<Option<Config>> {
    Ok(sqlx::query_as(
        "SELECT address, imap_host, imap_port, security, username, password_enc, folder, keep_days, active, test_token, test_sent_at,
                uid_validity, first_uid, last_check_at, last_error FROM mail_intake WHERE id = 1",
    )
    .fetch_optional(pool)
    .await?)
}

/// `looty@asso.fr` + `site` → `looty+site@asso.fr`.
fn plus(address: &str, tag: &str) -> String {
    match address.rsplit_once('@') {
        Some((local, domain)) => format!("{local}+{tag}@{domain}"),
        None => address.to_string(),
    }
}

fn test_tag(token: &str) -> String {
    format!("looty-test-{token}")
}

impl Config {
    pub(crate) fn active(&self) -> bool {
        self.active
    }

    fn tagged(&self, tag: &str) -> String {
        plus(&self.address, tag)
    }

    fn test_tag(&self) -> String {
        test_tag(&self.test_token)
    }

    async fn connect(&self) -> ApiResult<Imap> {
        let pass = crate::crypto::decrypt(&self.password_enc).ok_or_else(|| ApiError::bad_request("mail_secret_unreadable"))?;
        crate::mailbox::connect(&self.imap_host, self.imap_port as u16, &self.security, &self.username, &pass).await
    }
}

// ---------------------------------------------------------------------------
// Reconnaître le destinataire et l'expéditeur
// ---------------------------------------------------------------------------

/// Où le message a été adressé, et l'en-tête qui le dit (à retrouver dans la signature).
#[derive(Debug, PartialEq)]
struct Target {
    tag: Option<String>,
    header: &'static str,
}

fn target(msg: &Message, address: &str) -> Option<Target> {
    let address = address.to_lowercase();
    let (local, domain) = address.rsplit_once('@')?;
    let mut plain = None;
    for (header, list) in [("to", msg.to()), ("cc", msg.cc())] {
        for a in list.into_iter().flat_map(|l| l.iter()).filter_map(|a| a.address()) {
            let a = a.trim().to_lowercase();
            let Some((l, d)) = a.rsplit_once('@') else { continue };
            if d != domain {
                continue;
            }
            if let Some(tag) = l.strip_prefix(local).and_then(|r| r.strip_prefix('+')).filter(|t| !t.is_empty()) {
                return Some(Target { tag: Some(tag.to_string()), header });
            }
            if l == local && plain.is_none() {
                plain = Some(Target { tag: None, header });
            }
        }
    }
    plain
}

fn count(msg: &Message, name: &HeaderName) -> usize {
    msg.headers().iter().filter(|h| h.name() == name.as_str()).count()
}

/// Expéditeur unique du message, en minuscules.
fn sender(msg: &Message) -> Option<String> {
    let from = msg.from()?;
    if from.iter().count() != 1 || count(msg, &HeaderName::From) != 1 {
        return None;
    }
    from.first()?.address().map(|a| a.trim().to_lowercase()).filter(|a| a.contains('@'))
}

/// Réponse d'absence, avis de non-distribution, envoi en masse.
fn automatic(msg: &Message) -> bool {
    let text = |name: &str| msg.header(name).and_then(|v| v.as_text()).map(|v| v.trim().to_lowercase()).unwrap_or_default();
    let submitted = text("Auto-Submitted");
    (!submitted.is_empty() && submitted != "no")
        || matches!(text("Precedence").as_str(), "bulk" | "junk" | "auto_reply")
        || !text("X-Autoreply").is_empty()
        || sender(msg).is_some_and(|s| s.starts_with("mailer-daemon@") || s.starts_with("postmaster@"))
}

/// Identifiant utilisable tel quel dans une recherche IMAP.
fn message_id(msg: &Message) -> Option<String> {
    msg.message_id().filter(|m| !m.is_empty() && m.len() <= 500 && m.chars().all(|c| c.is_ascii_graphic() && !matches!(c, '"' | '\\'))).map(str::to_string)
}

#[derive(Debug, PartialEq, Clone, Copy)]
enum Proof {
    Signed,
    Unsigned,
    /// DNS injoignable : à revoir au prochain passage.
    Retry,
}

/// Le domaine de l'expéditeur a-t-il signé ce message, pour cette instance ?
///
/// La signature doit couvrir l'en-tête qui nous désigne : sans cela, n'importe qui pourrait nous renvoyer
/// un message que le membre lui a écrit.
async fn prove<C: DnsCache>(auth: &MessageAuthenticator, cache: Option<&C>, raw: &[u8], msg: &Message<'_>, from: &str, header: &str) -> Proof {
    let Some((_, domain)) = from.rsplit_once('@') else { return Proof::Unsigned };
    let once = |n: HeaderName| count(msg, &n) == 1;
    if !once(HeaderName::From) || count(msg, &HeaderName::Subject) > 1 || !once(if header == "to" { HeaderName::To } else { HeaderName::Cc }) {
        return Proof::Unsigned;
    }
    let Some(parsed) = AuthenticatedMessage::parse(raw) else { return Proof::Unsigned };
    let outputs = match cache {
        Some(c) => auth.verify_dkim(Parameters::new(&parsed).with_cache(c)).await,
        None => auth.verify_dkim(&parsed).await,
    };
    let mut proof = Proof::Unsigned;
    for o in &outputs {
        let Some(s) = o.signature() else { continue };
        let d = s.d.to_lowercase();
        let aligned = d == domain || (d.contains('.') && domain.ends_with(&format!(".{d}")));
        let covers = ["from", "subject", header].iter().all(|n| s.h.iter().any(|h| h.eq_ignore_ascii_case(n)));
        if !aligned || !covers || s.l > 0 {
            continue;
        }
        match o.result() {
            DkimResult::Pass => return Proof::Signed,
            DkimResult::TempError(_) => proof = Proof::Retry,
            _ => {}
        }
    }
    proof
}

/// Le membre à qui appartient cette adresse. `None` si personne, ou si deux comptes la revendiquent.
async fn member_by_email(pool: &PgPool, email: &str) -> ApiResult<Option<Uuid>> {
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT u.id FROM users u WHERE NOT u.is_suspended AND (
            (lower(u.email) = $1 AND u.email_verified_at IS NOT NULL)
            OR EXISTS (SELECT 1 FROM user_emails e WHERE e.user_id = u.id AND e.email = $1 AND e.verified_at IS NOT NULL)) LIMIT 2",
    )
    .bind(email)
    .fetch_all(pool)
    .await?;
    Ok(if ids.len() == 1 { ids.first().copied() } else { None })
}

/// Adresse d'un compte que rien n'a encore prouvée.
async fn unconfirmed(pool: &PgPool, email: &str) -> ApiResult<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE lower(email) = $1 AND email_verified_at IS NULL AND NOT is_suspended)").bind(email).fetch_one(pool).await?)
}

/// À chaque connexion : l'adresse que le fournisseur déclare vérifiée, ou plus rien s'il ne le fait plus.
pub(crate) async fn remember_oidc_email(pool: &PgPool, user: Uuid, provider: &str, email: &str, verified: bool) {
    let known = if verified { email } else { "" };
    let res = async {
        sqlx::query("DELETE FROM user_emails WHERE user_id = $1 AND source = 'oidc' AND provider = $2 AND email <> $3").bind(user).bind(provider).bind(known).execute(pool).await?;
        if !known.is_empty() {
            sqlx::query("INSERT INTO user_emails (user_id, email, source, provider, verified_at) VALUES ($1, $2, 'oidc', $3, NOW()) ON CONFLICT DO NOTHING")
                .bind(user)
                .bind(known)
                .bind(provider)
                .execute(pool)
                .await?;
        }
        Ok::<_, sqlx::Error>(())
    }
    .await;
    if let Err(e) = res {
        tracing::warn!("oidc email not recorded: {e}");
    }
}

// ---------------------------------------------------------------------------
// Tableau de destination
// ---------------------------------------------------------------------------

/// Colonne d'arrivée si la personne peut créer une tâche dans ce tableau.
async fn landing_column(pool: &PgPool, user: &AuthUser, board: Uuid) -> ApiResult<Option<Uuid>> {
    let allowed = async {
        let ws = crate::access::board_workspace_for(pool, user, board).await?;
        crate::access::require_perm(pool, user, ws, |p| p.boards >= level::EDIT).await
    }
    .await;
    match allowed {
        Ok(_) => {}
        Err(ApiError::Internal(e)) => return Err(ApiError::Internal(e)),
        Err(_) => return Ok(None),
    }
    Ok(sqlx::query_scalar(
        "SELECT c.id FROM board_columns c JOIN boards b ON b.id = c.board_id WHERE b.id = $1 ORDER BY (c.id = b.mail_column_id AND 'email' = ANY(b.extensions)) IS TRUE DESC, c.position LIMIT 1",
    )
    .bind(board)
    .fetch_optional(pool)
    .await?)
}

async fn board_by_tag(pool: &PgPool, user: &AuthUser, tag: Option<&str>) -> ApiResult<Option<Uuid>> {
    let Some(tag) = tag else { return Ok(None) };
    let board: Option<Uuid> = sqlx::query_scalar("SELECT id FROM boards WHERE mail_alias = $1 AND 'email' = ANY(extensions)").bind(tag).fetch_optional(pool).await?;
    match board {
        Some(b) if landing_column(pool, user, b).await?.is_some() => Ok(Some(b)),
        _ => Ok(None),
    }
}

/// Tableau par défaut de la personne, sinon « À trier » dans son espace perso (créé au besoin).
async fn default_board(state: &AppState, user: &AuthUser) -> ApiResult<Uuid> {
    let pool = &state.pool;
    let (chosen, locale): (Option<Uuid>, Option<String>) = sqlx::query_as("SELECT mail_board_id, locale FROM users WHERE id = $1").bind(user.id).fetch_one(pool).await?;
    if let Some(b) = chosen {
        if landing_column(pool, user, b).await?.is_some() {
            return Ok(b);
        }
    }
    let home = crate::personal::personal_space(pool, user.id).await?;
    let name = if locale.as_deref() == Some("fr") { "À trier" } else { "To sort" };
    let req = crate::board::CreateBoardReq { name: name.into(), with_default_columns: Some(true), personal: false, template_id: None };
    let Json(board) = crate::board::create_board(State(state.clone()), user.clone(), Path(home), Json(req)).await?;
    sqlx::query("UPDATE users SET mail_board_id = $2 WHERE id = $1").bind(user.id).bind(board.id).execute(pool).await?;
    Ok(board.id)
}

fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.to_lowercase().chars() {
        let plain = match c {
            'à' | 'â' | 'ä' | 'á' | 'ã' | 'å' => "a",
            'é' | 'è' | 'ê' | 'ë' => "e",
            'î' | 'ï' | 'í' | 'ì' => "i",
            'ô' | 'ö' | 'ó' | 'ò' | 'õ' => "o",
            'ù' | 'û' | 'ü' | 'ú' => "u",
            'ç' => "c",
            'ñ' => "n",
            'œ' => "oe",
            'æ' => "ae",
            c if c.is_ascii_alphanumeric() => {
                out.push(c);
                continue;
            }
            _ => "-",
        };
        if plain != "-" || !(out.is_empty() || out.ends_with('-')) {
            out.push_str(plain);
        }
    }
    let short: String = out.chars().take(30).collect();
    match short.trim_matches('-') {
        "" => "board".into(),
        s => s.into(),
    }
}

/// Nom court du tableau, attribué à la première demande puis définitif : les adresses déjà données restent valables.
async fn alias_of(pool: &PgPool, board: Uuid) -> ApiResult<String> {
    let (alias, name): (Option<String>, String) = sqlx::query_as("SELECT mail_alias, name FROM boards WHERE id = $1").bind(board).fetch_one(pool).await?;
    if let Some(a) = alias {
        return Ok(a);
    }
    let base = slug(&name);
    for n in 1..30 {
        // Beaucoup de tableaux du même nom : une fin tirée au hasard plutôt qu'une longue numérotation.
        let candidate = match n {
            1 => base.clone(),
            2..20 => format!("{base}-{n}"),
            _ => format!("{base}-{}", &Uuid::new_v4().simple().to_string()[..6]),
        };
        let res: Result<String, sqlx::Error> =
            sqlx::query_scalar("UPDATE boards SET mail_alias = COALESCE(mail_alias, $2) WHERE id = $1 RETURNING mail_alias").bind(board).bind(&candidate).fetch_one(pool).await;
        match res {
            Ok(a) => return Ok(a),
            Err(e) if is_duplicate(&e) => {}
            Err(e) => return Err(e.into()),
        }
    }
    Err(ApiError::Internal("no free board address".into()))
}

fn is_duplicate(e: &sqlx::Error) -> bool {
    e.as_database_error().is_some_and(|d| d.is_unique_violation())
}

// ---------------------------------------------------------------------------
// Traiter un message
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq)]
pub(crate) enum Outcome {
    Created(Uuid),
    Pending,
    /// Sans suite, avec la raison montrée à l'administration.
    Rejected(&'static str),
    /// Sans suite ni trace (doublon, message d'essai).
    Skipped,
    Retry,
}

struct Incoming<'a> {
    msg: &'a Message<'a>,
    message_id: String,
    sha: String,
    from: String,
}

async fn record(pool: &PgPool, m: &Incoming<'_>, user: Option<Uuid>, board: Option<Uuid>, status: &str, reason: Option<&str>, task: Option<Uuid>) -> ApiResult<()> {
    // Le contenu n'est gardé que pour la personne qui a écrit, le temps qu'elle confirme.
    let (subject, excerpt) = if status == "pending" {
        let text = crate::ical::html_to_text(&crate::mail_task::body(m.msg).html).split_whitespace().collect::<Vec<_>>().join(" ").chars().take(280).collect::<String>();
        (crate::mail_task::title(m.msg.subject().unwrap_or("")), text)
    } else {
        Default::default()
    };
    sqlx::query(
        "INSERT INTO mail_intake_messages (user_id, message_id, raw_sha256, from_addr, subject, excerpt, board_id, status, reason, task_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING",
    )
    .bind(user)
    .bind(&m.message_id)
    .bind(&m.sha)
    .bind(m.from.chars().take(320).collect::<String>())
    .bind(subject)
    .bind(excerpt)
    .bind(board)
    .bind(status)
    .bind(reason)
    .bind(task)
    .execute(pool)
    .await?;
    Ok(())
}

/// Message sans suite : l'administration voit de qui il vient et pourquoi, jamais ce qu'il dit.
async fn reject(pool: &PgPool, from: &str, reason: &'static str) -> ApiResult<Outcome> {
    sqlx::query("INSERT INTO mail_intake_messages (raw_sha256, from_addr, status, reason) VALUES ('', $1, 'rejected', $2)")
        .bind(from.chars().take(320).collect::<String>())
        .bind(reason)
        .execute(pool)
        .await?;
    sqlx::query("DELETE FROM mail_intake_messages WHERE status = 'rejected' AND id NOT IN (SELECT id FROM mail_intake_messages WHERE status = 'rejected' ORDER BY created_at DESC LIMIT $1)")
        .bind(REJECTED_KEPT)
        .execute(pool)
        .await?;
    Ok(Outcome::Rejected(reason))
}

/// Crée la tâche et ses pièces jointes. L'identifiant dépend du message : reprendre après une coupure ne crée pas de double.
async fn create_task(state: &AppState, user: &AuthUser, msg: &Message<'_>, sha: &str, board: Option<Uuid>) -> ApiResult<Uuid> {
    let pool = &state.pool;
    let board = match board {
        // Désactivée pendant que le message attendait : comme une adresse inconnue.
        Some(b) if crate::extensions::is_on(pool, b, crate::extensions::EMAIL).await? && landing_column(pool, user, b).await?.is_some() => b,
        _ => default_board(state, user).await?,
    };
    let column = landing_column(pool, user, board).await?.ok_or(ApiError::NotFound)?;
    let digest = Sha256::digest(format!("{}:{sha}", user.id).as_bytes());
    let id = Uuid::from_slice(&digest[..16]).map_err(|e| ApiError::Internal(e.to_string()))?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tasks_all WHERE id = $1)").bind(id).fetch_one(pool).await?;
    if exists {
        return Ok(id);
    }
    let (locale, personal): (Option<String>, bool) = sqlx::query_as(
        "SELECT u.locale, EXISTS(SELECT 1 FROM boards b JOIN workspaces w ON w.id = b.workspace_id WHERE b.id = $2 AND w.personal_of = u.id) FROM users u WHERE u.id = $1",
    )
    .bind(user.id)
    .bind(board)
    .fetch_one(pool)
    .await?;
    let mut title = crate::mail_task::title(msg.subject().unwrap_or(""));
    if title.is_empty() {
        title = if locale.as_deref() == Some("fr") { "(sans objet)" } else { "(no subject)" }.into();
    }
    let body = crate::mail_task::body(msg);
    let req = serde_json::from_value(json!({
        "id": id, "title": title, "description": body.html,
        // Dans l'espace perso, la tâche apparaît aussi dans « Mes tâches ».
        "assignees": if personal { vec![user.id.to_string()] } else { vec![] },
    }))
    .map_err(|e| ApiError::Internal(e.to_string()))?;
    let _ = crate::board::create_task(State(state.clone()), user.clone(), Path(column), Json(req)).await?;
    let left_out = match crate::mail_task::attach(state, user, id, crate::mail_task::files(msg)).await {
        Ok(names) => names,
        Err(e) => {
            tracing::warn!("mail intake: attachments of task {id}: {e:?}");
            vec!["*".into()]
        }
    };
    crate::board::log_activity(pool, id, user.id, "from_mail", None, Some(json!({ "removed": body.removed, "left_out": left_out }))).await;
    Ok(id)
}

pub(crate) async fn handle<C: DnsCache>(state: &AppState, cfg: &Config, auth: &MessageAuthenticator, cache: Option<&C>, raw: &[u8]) -> ApiResult<Outcome> {
    let pool = &state.pool;
    let Some(msg) = MessageParser::default().parse(raw) else { return reject(pool, "", "unreadable").await };
    let m = Incoming { msg: &msg, message_id: message_id(&msg).unwrap_or_default(), sha: hex::encode(Sha256::digest(raw)), from: sender(&msg).unwrap_or_default() };
    let to = target(&msg, &cfg.address);
    let tag = to.as_ref().and_then(|t| t.tag.as_deref());
    if tag == Some(cfg.test_tag().as_str()) {
        return Ok(Outcome::Skipped);
    }
    let member = if m.from.is_empty() { None } else { member_by_email(pool, &m.from).await? };
    // Les notifications partent parfois de cette même boîte : sans nom de tableau, elles deviendraient des tâches,
    // qui enverraient d'autres notifications.
    let own = m.from == cfg.address.to_lowercase() && (tag.is_none() || member.is_none());
    let refused = match (member, &to) {
        _ if automatic(&msg) => Some("automatic"),
        _ if own => Some("own_address"),
        (None, _) if unconfirmed(pool, &m.from).await? => Some("unverified_sender"),
        (None, _) => Some("unknown_sender"),
        (_, None) => Some("not_addressed"),
        _ if m.message_id.is_empty() => Some("no_message_id"),
        _ => None,
    };
    if let Some(reason) = refused {
        return reject(pool, &m.from, reason).await;
    }
    let (Some(id), Some(to)) = (member, to) else { return Ok(Outcome::Skipped) };
    // Jamais les droits d'administrateur d'instance : seulement ceux du membre.
    let user = AuthUser { id, is_super_admin: false };
    let seen: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mail_intake_messages WHERE user_id = $1 AND message_id = $2)").bind(id).bind(&m.message_id).fetch_one(pool).await?;
    if seen {
        return Ok(Outcome::Skipped);
    }
    let proof = prove(auth, cache, raw, &msg, &m.from, to.header).await;
    if proof == Proof::Retry {
        return Ok(Outcome::Retry);
    }
    let board = board_by_tag(pool, &user, to.tag.as_deref()).await?;
    let today: i64 = sqlx::query_scalar("SELECT count(*) FROM mail_intake_messages WHERE user_id = $1 AND status = 'created' AND created_at > NOW() - interval '1 day'").bind(id).fetch_one(pool).await?;
    if proof == Proof::Signed && today < CREATED_PER_DAY {
        let task = create_task(state, &user, &msg, &m.sha, board).await?;
        record(pool, &m, Some(id), board, "created", None, Some(task)).await?;
        return Ok(Outcome::Created(task));
    }
    let waiting: i64 = sqlx::query_scalar("SELECT count(*) FROM mail_intake_messages WHERE user_id = $1 AND status = 'pending'").bind(id).fetch_one(pool).await?;
    if waiting >= PENDING_MAX {
        return reject(pool, &m.from, "too_many_pending").await;
    }
    record(pool, &m, Some(id), board, "pending", Some(if proof == Proof::Signed { "too_many" } else { "unsigned" }), None).await?;
    tell_pending(state, id, board).await?;
    Ok(Outcome::Pending)
}

/// Une seule notification non lue par personne, quel que soit le nombre de messages en attente.
async fn tell_pending(state: &AppState, user: Uuid, board: Option<Uuid>) -> ApiResult<()> {
    let pool = &state.pool;
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM mail_intake_messages WHERE user_id = $1 AND status = 'pending'").bind(user).fetch_one(pool).await?;
    let updated = sqlx::query(
        "UPDATE notifications SET data = jsonb_build_object('count', $2::bigint), read_at = CASE WHEN $2 = 0 THEN NOW() END WHERE user_id = $1 AND kind = 'mail_confirm' AND read_at IS NULL",
    )
    .bind(user)
    .bind(n)
    .execute(pool)
    .await?
    .rows_affected();
    if updated == 0 && n > 0 {
        let ws = match board {
            Some(b) => crate::access::board_workspace(pool, b).await?,
            None => crate::personal::personal_space(pool, user).await?,
        };
        crate::notifications::notify(pool, &state.hub, ws, user, None, "mail_confirm", "intake", json!({ "count": n })).await;
    }
    state.emit_user(user, json!({ "type": "MAIL_PENDING" })).await;
    Ok(())
}

// ---------------------------------------------------------------------------
// Relève de la boîte
// ---------------------------------------------------------------------------

static FAILED: LazyLock<Mutex<HashMap<i64, u32>>> = LazyLock::new(Default::default);

pub fn start_poll_loop(state: AppState) {
    tokio::spawn(async move {
        let auth = match MessageAuthenticator::new_system_conf() {
            Ok(a) => a,
            Err(e) => {
                tracing::error!("mail intake: no DNS resolver, signatures cannot be checked: {e}");
                return;
            }
        };
        let mut last_purge: Option<Instant> = None;
        loop {
            let cfg = config(&state.pool).await.ok().flatten();
            if let Some(cfg) = &cfg {
                let purge = last_purge.is_none_or(|t| t.elapsed() > Duration::from_secs(3600));
                let run = async {
                    match tokio::time::timeout(Duration::from_secs(300), poll(&state, cfg, &auth, purge)).await {
                        Ok(r) => r,
                        Err(_) => Err(ApiError::bad_request("mail_timeout")),
                    }
                };
                let res = crate::bg::guard_result("mail intake", run).await;
                if purge && matches!(res, Some(Ok(()))) {
                    last_purge = Some(Instant::now());
                }
                let error = match res {
                    Some(Ok(())) => None,
                    Some(Err(ApiError::BadRequest(e))) => Some(e),
                    _ => Some("internal_error".into()),
                };
                let _ = sqlx::query("UPDATE mail_intake SET last_check_at = NOW(), last_error = $1").bind(error.map(|e| e.chars().take(300).collect::<String>())).execute(&state.pool).await;
            }
            let wait = if cfg.is_none_or(|c| !c.active) { 10 } else { 60 };
            let _ = tokio::time::timeout(Duration::from_secs(wait), CONFIGURED.notified()).await;
        }
    });
}

async fn poll(state: &AppState, cfg: &Config, auth: &MessageAuthenticator, purge: bool) -> ApiResult<()> {
    let pool = &state.pool;
    let mut s = cfg.connect().await?;
    let mailbox = s.select("INBOX").await.map_err(imap_err)?;
    let validity = mailbox.uid_validity.map(i64::from);
    let mut first = cfg.first_uid;
    if validity != cfg.uid_validity {
        // Boîte recréée par le serveur : les numéros ne veulent plus rien dire, on repart des prochains messages.
        first = next_uid(&mut s, mailbox.uid_next).await?;
        sqlx::query("UPDATE mail_intake SET uid_validity = $1, first_uid = $2").bind(validity).bind(first).execute(pool).await?;
    }
    let mut uids: Vec<u32> = s.uid_search(format!("UID {first}:*")).await.map_err(imap_err)?.into_iter().filter(|u| i64::from(*u) >= first).collect();
    uids.sort_unstable();
    if !cfg.active {
        for uid in uids.into_iter().rev().take(20) {
            let raw = fetch_raw(&mut s, "INBOX", uid, true).await?;
            let tag = MessageParser::default().parse(&raw).and_then(|m| target(&m, &cfg.address)).and_then(|t| t.tag);
            if tag.as_deref() == Some(cfg.test_tag().as_str()) {
                move_uids(&mut s, &[uid], &cfg.folder).await?;
                sqlx::query("UPDATE mail_intake SET active = TRUE WHERE test_token = $1").bind(&cfg.test_token).execute(pool).await?;
                break;
            }
        }
        let _ = s.logout().await;
        return Ok(());
    }
    for uid in uids.into_iter().take(50) {
        let mut from = String::new();
        let outcome = match fetch_raw(&mut s, "INBOX", uid, true).await {
            Ok(raw) => {
                from = MessageParser::default().parse(&raw).and_then(|m| sender(&m)).unwrap_or_default();
                handle(state, cfg, auth, None::<&NoCache>, &raw).await
            }
            Err(ApiError::BadRequest(e)) if e == "mail_too_large" => too_large(pool, &mut s, uid).await,
            Err(ApiError::NotFound) => continue,
            Err(e) => return Err(e),
        };
        let failed = match &outcome {
            Ok(Outcome::Retry) => true,
            Ok(_) => false,
            Err(e) => {
                tracing::warn!("mail intake: message {uid}: {e:?}");
                true
            }
        };
        if failed {
            let tries = {
                let mut f = FAILED.lock().unwrap_or_else(|e| e.into_inner());
                let n = f.entry(i64::from(uid)).or_default();
                *n += 1;
                *n
            };
            if tries < ATTEMPTS {
                continue;
            }
            reject(pool, &from, "failed").await?;
        }
        FAILED.lock().unwrap_or_else(|e| e.into_inner()).remove(&i64::from(uid));
        s.select("INBOX").await.map_err(imap_err)?;
        move_uids(&mut s, &[uid], &cfg.folder).await?;
    }
    if purge {
        s.select(&cfg.folder).await.map_err(imap_err)?;
        let limit = Utc::now() - chrono::Duration::days(i64::from(cfg.keep_days));
        let old: Vec<u32> = s.uid_search(format!("BEFORE {}", limit.format("%d-%b-%Y"))).await.map_err(imap_err)?.into_iter().collect();
        delete_uids(&mut s, &old).await?;
        forget_old(state, cfg.keep_days).await?;
    }
    let _ = s.logout().await;
    Ok(())
}

async fn next_uid(s: &mut Imap, announced: Option<u32>) -> ApiResult<i64> {
    if let Some(n) = announced {
        return Ok(i64::from(n));
    }
    Ok(s.uid_search("ALL").await.map_err(imap_err)?.into_iter().max().map_or(1, |m| i64::from(m) + 1))
}

/// Trop gros pour être lu : l'administration voit au moins de qui il vient.
async fn too_large(pool: &PgPool, s: &mut Imap, uid: u32) -> ApiResult<Outcome> {
    let heads: Vec<_> = s.uid_fetch(uid.to_string(), "(UID BODY.PEEK[HEADER])").await.map_err(imap_err)?.try_collect().await.map_err(imap_err)?;
    let from = heads.iter().find_map(|h| h.header()).and_then(|h| MessageParser::default().parse(h)).and_then(|m| sender(&m)).unwrap_or_default();
    reject(pool, &from, "too_large").await
}

async fn forget_old(state: &AppState, keep_days: i32) -> ApiResult<()> {
    let pool = &state.pool;
    let expired: Vec<Uuid> = sqlx::query_scalar(
        "UPDATE mail_intake_messages SET status = 'ignored', reason = 'expired', subject = '', excerpt = '' WHERE status = 'pending' AND created_at < NOW() - make_interval(days => $1) RETURNING user_id",
    )
    .bind(PENDING_DAYS)
    .fetch_all(pool)
    .await?;
    for user in expired.into_iter().collect::<std::collections::HashSet<_>>() {
        tell_pending(state, user, None).await?;
    }
    sqlx::query("DELETE FROM mail_intake_messages WHERE created_at < NOW() - make_interval(days => $1)").bind(keep_days).execute(pool).await?;
    sqlx::query("DELETE FROM user_emails WHERE verified_at IS NULL AND created_at < NOW() - interval '7 days'").execute(pool).await?;
    Ok(())
}

/// Retrouve un message traité. L'empreinte écarte un autre message qui porterait le même identifiant.
async fn find_original(s: &mut Imap, folder: &str, message_id: &str, sha: &str) -> ApiResult<Vec<u8>> {
    s.select(folder).await.map_err(imap_err)?;
    let uids = s.uid_search(format!("HEADER Message-ID \"{message_id}\"")).await.map_err(imap_err)?;
    for uid in uids.into_iter().take(5) {
        let raw = fetch_raw(s, folder, uid, true).await?;
        if hex::encode(Sha256::digest(&raw)) == sha {
            return Ok(raw);
        }
    }
    Err(ApiError::bad_request("mail_original_gone"))
}

// ---------------------------------------------------------------------------
// Réglages d'une personne
// ---------------------------------------------------------------------------

#[derive(Serialize, sqlx::FromRow)]
struct EmailDto {
    id: Option<Uuid>,
    email: String,
    source: String,
    verified: bool,
}

async fn my_intake(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<serde_json::Value>> {
    let pool = &state.pool;
    let Some(cfg) = config(pool).await?.filter(|c| c.active) else { return Ok(Json(json!({ "enabled": false }))) };
    let mut emails: Vec<EmailDto> = sqlx::query_as("SELECT id, email, source, verified_at IS NOT NULL AS verified FROM user_emails WHERE user_id = $1 ORDER BY source DESC, created_at").bind(user.id).fetch_all(pool).await?;
    let (email, verified): (String, bool) = sqlx::query_as("SELECT lower(email), email_verified_at IS NOT NULL FROM users WHERE id = $1").bind(user.id).fetch_one(pool).await?;
    match emails.iter_mut().find(|e| e.email == email) {
        Some(e) => e.verified |= verified,
        None => emails.insert(0, EmailDto { id: None, email, source: "account".into(), verified }),
    }
    let board: Option<(Uuid, String, Uuid)> =
        sqlx::query_as("SELECT b.id, b.name, b.workspace_id FROM boards b JOIN users u ON u.mail_board_id = b.id WHERE u.id = $1").bind(user.id).fetch_optional(pool).await?;
    let board = match board {
        Some(b) if landing_column(pool, &user, b.0).await?.is_some() => Some(json!({ "id": b.0, "name": b.1, "workspace_id": b.2 })),
        _ => None,
    };
    Ok(Json(json!({ "enabled": true, "address": cfg.address, "emails": emails, "default_board": board, "can_verify": crate::mail::config(pool).await.is_some() })))
}

#[derive(Deserialize)]
struct DefaultBoard {
    board_id: Option<Uuid>,
}

async fn set_default_board(State(state): State<AppState>, user: AuthUser, Json(p): Json<DefaultBoard>) -> ApiResult<StatusCode> {
    if let Some(b) = p.board_id {
        landing_column(&state.pool, &user, b).await?.ok_or(ApiError::NotFound)?;
    }
    sqlx::query("UPDATE users SET mail_board_id = $2 WHERE id = $1").bind(user.id).bind(p.board_id).execute(&state.pool).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct AddEmail {
    email: String,
}

fn link_allowed(user: Uuid) -> bool {
    static SENT: LazyLock<Mutex<HashMap<Uuid, Vec<Instant>>>> = LazyLock::new(Default::default);
    let mut all = SENT.lock().unwrap_or_else(|e| e.into_inner());
    all.retain(|_, v| {
        v.retain(|t| t.elapsed() < Duration::from_secs(86_400));
        !v.is_empty()
    });
    let mine = all.entry(user).or_default();
    if mine.len() >= LINKS_PER_DAY {
        return false;
    }
    mine.push(Instant::now());
    true
}

/// Envoie (ou renvoie) le lien qui prouve que l'adresse appartient à la personne.
async fn add_email(State(state): State<AppState>, user: AuthUser, Json(p): Json<AddEmail>) -> ApiResult<StatusCode> {
    let pool = &state.pool;
    let email = p.email.trim().to_lowercase();
    if email.len() > 255 || email.parse::<lettre::Address>().is_err() {
        return Err(ApiError::bad_request("mail_invalid_address"));
    }
    let smtp = crate::mail::config(pool).await.ok_or_else(|| ApiError::bad_request("smtp_not_configured"))?;
    let others: i64 = sqlx::query_scalar("SELECT count(*) FROM user_emails WHERE user_id = $1 AND source = 'manual' AND email <> $2").bind(user.id).bind(&email).fetch_one(pool).await?;
    if others >= MANUAL_EMAILS {
        return Err(ApiError::bad_request("mail_too_many_addresses"));
    }
    if !link_allowed(user.id) {
        return Err(ApiError::bad_request("mail_too_many_links"));
    }
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let pending: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO user_emails (user_id, email, source, token_hash, token_expires_at) VALUES ($1, $2, 'manual', $3, NOW() + interval '1 day')
         ON CONFLICT (user_id, email, source, provider) DO UPDATE SET token_hash = $3, token_expires_at = NOW() + interval '1 day' WHERE user_emails.verified_at IS NULL RETURNING id",
    )
    .bind(user.id)
    .bind(&email)
    .bind(hash_token(&token))
    .fetch_optional(pool)
    .await?;
    if pending.is_none() {
        return Ok(StatusCode::NO_CONTENT);
    }
    let (name, locale): (String, Option<String>) = sqlx::query_as("SELECT name, locale FROM users WHERE id = $1").bind(user.id).fetch_one(pool).await?;
    let fr = locale.as_deref() == Some("fr");
    let line = if fr {
        format!("{name} veut créer des tâches Looty en écrivant depuis cette adresse. Si c’est vous, ouvrez ce lien en étant connecté à Looty. Sinon, ignorez ce message.")
    } else {
        format!("{name} wants to create Looty tasks by writing from this address. If this is you, open this link while signed in to Looty. Otherwise, ignore this email.")
    };
    let subject = if fr { "Confirmez votre adresse" } else { "Confirm your address" };
    let url = format!("{}/verify-email?token={token}", state.base_url.trim_end_matches('/'));
    let (text, html) = crate::delivery::render_email(&state.base_url, fr, subject, &line, None, &url, None);
    crate::mail::send(&smtp, &crate::mail::Email { to: email, to_name: name, subject: subject.into(), text, html }).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct VerifyReq {
    token: String,
}

/// Le lien ne vaut que pour la personne qui l'a demandé : ouvert par une autre (ou par un antivirus), il ne prouve rien.
async fn verify_email(State(state): State<AppState>, user: AuthUser, Json(p): Json<VerifyReq>) -> ApiResult<Json<serde_json::Value>> {
    let pool = &state.pool;
    let row: Option<(Uuid, String)> = sqlx::query_as("SELECT id, email FROM user_emails WHERE user_id = $1 AND token_hash = $2 AND token_expires_at > NOW()").bind(user.id).bind(hash_token(&p.token)).fetch_optional(pool).await?;
    let (id, email) = row.ok_or_else(|| ApiError::bad_request("mail_link_invalid"))?;
    if member_by_email(pool, &email).await?.is_some_and(|m| m != user.id) {
        return Err(ApiError::bad_request("mail_address_taken"));
    }
    sqlx::query("UPDATE user_emails SET verified_at = NOW(), token_hash = NULL, token_expires_at = NULL WHERE id = $1").bind(id).execute(pool).await?;
    Ok(Json(json!({ "email": email })))
}

async fn delete_email(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let n = sqlx::query("DELETE FROM user_emails WHERE id = $1 AND user_id = $2 AND source = 'manual'").bind(id).bind(user.id).execute(&state.pool).await?.rows_affected();
    if n == 0 { Err(ApiError::NotFound) } else { Ok(StatusCode::NO_CONTENT) }
}

// ---------------------------------------------------------------------------
// À confirmer, et message d'origine
// ---------------------------------------------------------------------------

#[derive(Serialize, sqlx::FromRow)]
struct PendingDto {
    id: Uuid,
    from_addr: String,
    subject: String,
    excerpt: String,
    reason: Option<String>,
    /// `None` : le tableau par défaut de la personne.
    board_name: Option<String>,
    created_at: DateTime<Utc>,
}

async fn list_pending(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<PendingDto>>> {
    Ok(Json(
        sqlx::query_as(
            "SELECT m.id, m.from_addr, m.subject, m.excerpt, m.reason, b.name AS board_name, m.created_at
             FROM mail_intake_messages m LEFT JOIN boards b ON b.id = m.board_id WHERE m.user_id = $1 AND m.status = 'pending' ORDER BY m.created_at DESC",
        )
        .bind(user.id)
        .fetch_all(&state.pool)
        .await?,
    ))
}

#[derive(Deserialize)]
struct DecideReq {
    ids: Vec<Uuid>,
    create: bool,
}

async fn decide(State(state): State<AppState>, user: AuthUser, Json(p): Json<DecideReq>) -> ApiResult<Json<serde_json::Value>> {
    let pool = &state.pool;
    let ids: Vec<Uuid> = p.ids.into_iter().take(PENDING_MAX as usize).collect();
    let (mut created, mut failed) = (Vec::new(), 0);
    if p.create {
        let cfg = config(pool).await?.ok_or_else(|| ApiError::bad_request("mail_intake_off"))?;
        let mut s = cfg.connect().await?;
        for id in ids {
            // Réservé avant de lire la boîte : deux clics ne créent pas deux tâches.
            let row: Option<(String, String, Option<Uuid>)> = sqlx::query_as(
                "UPDATE mail_intake_messages SET status = 'created' WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING message_id, raw_sha256, board_id",
            )
            .bind(id)
            .bind(user.id)
            .fetch_optional(pool)
            .await?;
            let Some((message_id, sha, board)) = row else { continue };
            let task = async {
                let raw = find_original(&mut s, &cfg.folder, &message_id, &sha).await?;
                let msg = MessageParser::default().parse(&raw).ok_or_else(|| ApiError::bad_request("mail_unreadable"))?;
                create_task(&state, &AuthUser { id: user.id, is_super_admin: false }, &msg, &sha, board).await
            }
            .await;
            match task {
                Ok(t) => {
                    sqlx::query("UPDATE mail_intake_messages SET task_id = $2, subject = '', excerpt = '' WHERE id = $1").bind(id).bind(t).execute(pool).await?;
                    created.push(t);
                }
                Err(e) => {
                    tracing::warn!("mail intake: confirmation of {id}: {e:?}");
                    sqlx::query("UPDATE mail_intake_messages SET status = 'pending' WHERE id = $1").bind(id).execute(pool).await?;
                    failed += 1;
                }
            }
        }
        let _ = s.logout().await;
    } else {
        sqlx::query("UPDATE mail_intake_messages SET status = 'ignored', subject = '', excerpt = '' WHERE id = ANY($1) AND user_id = $2 AND status = 'pending'").bind(&ids).bind(user.id).execute(pool).await?;
    }
    tell_pending(&state, user.id, None).await?;
    Ok(Json(json!({ "created": created, "failed": failed })))
}

/// Seule la personne qui a écrit le message le relit en entier.
async fn original_of(state: &AppState, user: &AuthUser, task: Uuid) -> ApiResult<Vec<u8>> {
    let row: Option<(String, String)> = sqlx::query_as("SELECT message_id, raw_sha256 FROM mail_intake_messages WHERE task_id = $1 AND user_id = $2").bind(task).bind(user.id).fetch_optional(&state.pool).await?;
    let gone = || ApiError::bad_request("mail_original_gone");
    let (message_id, sha) = row.ok_or_else(gone)?;
    let cfg = config(&state.pool).await?.ok_or_else(gone)?;
    let mut s = cfg.connect().await?;
    let raw = find_original(&mut s, &cfg.folder, &message_id, &sha).await;
    let _ = s.logout().await;
    raw
}

async fn original(State(state): State<AppState>, user: AuthUser, Path(task): Path<Uuid>) -> ApiResult<Json<serde_json::Value>> {
    let raw = original_of(&state, &user, task).await?;
    let msg = MessageParser::default().parse(&raw).ok_or_else(|| ApiError::bad_request("mail_unreadable"))?;
    let html = msg.html_part(0).filter(|p| p.is_text_html()).and_then(|_| msg.body_html(0)).map(|h| crate::mailbox::clean_html(&h));
    let text = if html.is_none() { msg.body_text(0).map(|t| t.to_string()) } else { None };
    let files: Vec<_> = crate::mail_task::files(&msg).iter().map(|f| json!({ "name": f.name, "size": f.data.len() })).collect();
    Ok(Json(json!({
        "subject": msg.subject(),
        "from": sender(&msg),
        "date": msg.date().and_then(|d| DateTime::from_timestamp(d.to_timestamp(), 0)),
        "html": html,
        "text": text,
        "attachments": files,
    })))
}

async fn original_raw(State(state): State<AppState>, user: AuthUser, Path(task): Path<Uuid>) -> ApiResult<Response> {
    let raw = original_of(&state, &user, task).await?;
    Ok((
        [
            (header::CONTENT_TYPE, "message/rfc822"),
            (header::CONTENT_DISPOSITION, "attachment; filename=\"message.eml\""),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CACHE_CONTROL, "private, no-store"),
        ],
        raw,
    )
        .into_response())
}

// ---------------------------------------------------------------------------
// Adresse d'un tableau
// ---------------------------------------------------------------------------

async fn board_mail(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>) -> ApiResult<Json<serde_json::Value>> {
    let pool = &state.pool;
    let ws = crate::access::board_workspace_for(pool, &user, board).await?;
    crate::access::require_perm(pool, &user, ws, |p| p.boards >= level::READ).await?;
    let Some(cfg) = config(pool).await?.filter(|c| c.active) else { return Ok(Json(json!({ "enabled": false }))) };
    if !crate::extensions::is_on(pool, board, crate::extensions::EMAIL).await? {
        return Ok(Json(json!({ "enabled": false })));
    }
    let alias = alias_of(pool, board).await?;
    let column: Option<Uuid> = sqlx::query_scalar("SELECT mail_column_id FROM boards WHERE id = $1").bind(board).fetch_one(pool).await?;
    Ok(Json(json!({ "enabled": true, "address": cfg.tagged(&alias), "column_id": column })))
}

#[derive(Deserialize)]
struct BoardMailReq {
    column_id: Option<Uuid>,
}

async fn set_board_mail(State(state): State<AppState>, user: AuthUser, Path(board): Path<Uuid>, Json(p): Json<BoardMailReq>) -> ApiResult<Json<serde_json::Value>> {
    let pool = &state.pool;
    let ws = crate::access::board_workspace_for(pool, &user, board).await?;
    crate::access::require_perm(pool, &user, ws, |p| p.boards >= level::MANAGE).await?;
    if !crate::extensions::is_on(pool, board, crate::extensions::EMAIL).await? {
        return Err(ApiError::bad_request("extension_off"));
    }
    if let Some(c) = p.column_id {
        let ok: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM board_columns WHERE id = $1 AND board_id = $2)").bind(c).bind(board).fetch_one(pool).await?;
        if !ok {
            return Err(ApiError::NotFound);
        }
    }
    sqlx::query("UPDATE boards SET mail_column_id = $2 WHERE id = $1").bind(board).bind(p.column_id).execute(pool).await?;
    board_mail(State(state), user, Path(board)).await
}

// ---------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------

#[derive(Serialize, sqlx::FromRow)]
struct RejectedDto {
    from_addr: String,
    reason: Option<String>,
    created_at: DateTime<Utc>,
}

async fn get_settings(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<serde_json::Value>> {
    require_super_admin(&user)?;
    let pool = &state.pool;
    let sender = crate::mail::config(pool).await.map(|m| m.from_address);
    let Some(c) = config(pool).await? else { return Ok(Json(json!({ "configured": false, "sender": sender }))) };
    let rejected: Vec<RejectedDto> = sqlx::query_as("SELECT from_addr, reason, created_at FROM mail_intake_messages WHERE status = 'rejected' ORDER BY created_at DESC LIMIT 30").fetch_all(pool).await?;
    let (created, pending): (i64, i64) =
        sqlx::query_as("SELECT count(*) FILTER (WHERE status = 'created'), count(*) FILTER (WHERE status = 'pending') FROM mail_intake_messages").fetch_one(pool).await?;
    Ok(Json(json!({
        "configured": true, "sender": sender, "active": c.active, "address": c.address, "imap_host": c.imap_host, "imap_port": c.imap_port, "security": c.security,
        "username": c.username, "keep_days": c.keep_days, "folder": c.folder, "test_address": c.tagged(&c.test_tag()), "test_sent_at": c.test_sent_at,
        "last_check_at": c.last_check_at, "last_error": c.last_error, "created": created, "pending": pending, "rejected": rejected,
    })))
}

#[derive(Deserialize)]
struct SettingsReq {
    address: String,
    imap_host: String,
    imap_port: u16,
    security: String,
    username: String,
    /// Vide : inchangé.
    password: Option<String>,
    keep_days: i32,
}

/// Dossier des messages traités ; certains serveurs n'en acceptent que sous la boîte de réception.
async fn make_folder(s: &mut Imap) -> ApiResult<String> {
    for name in [FOLDER.to_string(), format!("INBOX.{FOLDER}"), format!("INBOX/{FOLDER}")] {
        let _ = s.create(&name).await;
        if s.select(&name).await.is_ok() {
            let _ = s.subscribe(&name).await;
            return Ok(name);
        }
    }
    Err(ApiError::bad_request("mail_folder_failed"))
}

async fn put_settings(State(state): State<AppState>, user: AuthUser, Json(p): Json<SettingsReq>) -> ApiResult<Json<serde_json::Value>> {
    require_super_admin(&user)?;
    let pool = &state.pool;
    let address = p.address.trim().to_lowercase();
    if address.len() > 200 || address.parse::<lettre::Address>().is_err() || address.contains('+') {
        return Err(ApiError::bad_request("mail_invalid_address"));
    }
    if !(15..=365).contains(&p.keep_days) || !matches!(p.security.as_str(), "tls" | "starttls") || p.username.trim().is_empty() {
        return Err(ApiError::bad_request("invalid_value"));
    }
    let host = p.imap_host.trim().to_lowercase();
    if host.is_empty() || host.len() > 255 || host.contains(['/', ' ', ':']) {
        return Err(ApiError::bad_request("mail_invalid_host"));
    }
    let current = config(pool).await?;
    let new_password = p.password.as_deref().filter(|x| !x.is_empty());
    if let Some(c) = &current {
        let same = c.address == address && c.imap_host == host && c.imap_port == i32::from(p.imap_port) && c.security == p.security && c.username == p.username.trim() && new_password.is_none();
        if same {
            sqlx::query("UPDATE mail_intake SET keep_days = $1").bind(p.keep_days).execute(pool).await?;
            return get_settings(State(state), user).await;
        }
    }
    let password = match (new_password, &current) {
        (Some(x), _) => x.to_string(),
        // Un nouveau serveur ne reçoit jamais le mot de passe de l'ancien.
        (None, Some(c)) if c.imap_host == host => crate::crypto::decrypt(&c.password_enc).ok_or_else(|| ApiError::bad_request("mail_secret_unreadable"))?,
        _ => return Err(ApiError::bad_request("mail_password_required")),
    };
    let same_mailbox = current.is_some_and(|c| c.address == address && c.imap_host == host && c.username == p.username.trim());
    let smtp = crate::mail::config(pool).await;
    if !same_mailbox && smtp.is_none() {
        return Err(ApiError::bad_request("smtp_not_configured"));
    }
    let mut s = crate::mailbox::connect(&host, p.imap_port, &p.security, p.username.trim(), &password).await?;
    // Même boîte, nouveau mot de passe : les mails arrivés pendant la panne restent à traiter.
    if same_mailbox {
        let _ = s.logout().await;
        sqlx::query("UPDATE mail_intake SET imap_port = $1, security = $2, password_enc = $3, keep_days = $4, last_error = NULL")
            .bind(i32::from(p.imap_port))
            .bind(&p.security)
            .bind(crate::crypto::encrypt(&password))
            .bind(p.keep_days)
            .execute(pool)
            .await?;
        CONFIGURED.notify_one();
        return get_settings(State(state), user).await;
    }
    let smtp = smtp.ok_or_else(|| ApiError::bad_request("smtp_not_configured"))?;
    let folder = make_folder(&mut s).await?;
    let inbox = s.select("INBOX").await.map_err(imap_err)?;
    let first = next_uid(&mut s, inbox.uid_next).await?;
    let _ = s.logout().await;
    // Envoyé avant d'enregistrer : si l'essai ne part pas, la boîte en service reste en place.
    let token = Uuid::new_v4().simple().to_string()[..12].to_string();
    send_test(&smtp, &plus(&address, &test_tag(&token))).await?;
    sqlx::query(
        "INSERT INTO mail_intake (id, address, imap_host, imap_port, security, username, password_enc, folder, keep_days, test_token, uid_validity, first_uid, test_sent_at)
         VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
         ON CONFLICT (id) DO UPDATE SET address = $1, imap_host = $2, imap_port = $3, security = $4, username = $5, password_enc = $6, folder = $7, keep_days = $8,
            test_token = $9, uid_validity = $10, first_uid = $11, active = FALSE, test_sent_at = NOW(), last_check_at = NULL, last_error = NULL",
    )
    .bind(&address)
    .bind(&host)
    .bind(i32::from(p.imap_port))
    .bind(&p.security)
    .bind(p.username.trim())
    .bind(crate::crypto::encrypt(&password))
    .bind(&folder)
    .bind(p.keep_days)
    .bind(&token)
    .bind(inbox.uid_validity.map(i64::from))
    .bind(first)
    .execute(pool)
    .await?;
    CONFIGURED.notify_one();
    get_settings(State(state), user).await
}

/// Message d'essai vers l'adresse en « + », envoyé par le compte des notifications.
async fn send_test(smtp: &crate::mail::MailConfig, to: &str) -> ApiResult<()> {
    let text = "Looty checks that this mailbox accepts “+” addresses.".to_string();
    let mail = crate::mail::Email { to: to.to_string(), to_name: "Looty".into(), subject: "Looty test".into(), html: format!("<p>{text}</p>"), text };
    crate::mail::send(smtp, &mail).await
}

async fn retest(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<serde_json::Value>> {
    require_super_admin(&user)?;
    let c = config(&state.pool).await?.ok_or(ApiError::NotFound)?;
    let smtp = crate::mail::config(&state.pool).await.ok_or_else(|| ApiError::bad_request("smtp_not_configured"))?;
    send_test(&smtp, &c.tagged(&c.test_tag())).await?;
    sqlx::query("UPDATE mail_intake SET test_sent_at = NOW()").execute(&state.pool).await?;
    get_settings(State(state), user).await
}

async fn delete_settings(State(state): State<AppState>, user: AuthUser) -> ApiResult<StatusCode> {
    require_super_admin(&user)?;
    let pool = &state.pool;
    sqlx::query("DELETE FROM mail_intake").execute(pool).await?;
    // Sans la boîte, plus rien à confirmer ni à relire.
    let waiting: Vec<Uuid> = sqlx::query_scalar("DELETE FROM mail_intake_messages WHERE status = 'pending' RETURNING user_id").fetch_all(pool).await?;
    for u in waiting.into_iter().collect::<std::collections::HashSet<_>>() {
        tell_pending(&state, u, None).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
#[path = "mail_intake_tests.rs"]
mod tests;
