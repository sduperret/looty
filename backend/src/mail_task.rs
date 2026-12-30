//! Un e-mail devient une tâche : titre, description et pièces jointes.
//! Sert au bouton « Créer une tâche » de la page Mail et à l'adresse de l'instance (`mail_intake`).

use axum::{
    extract::{Path, Query, State},
    routing::{get, post},
    Json, Router,
};
use mail_parser::{Message, MessageParser, MimeHeaders};
use serde::Deserialize;
use std::collections::HashSet;
use uuid::Uuid;

use crate::access::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const MAX_HTML: usize = 200_000;
const MAX_TEXT: usize = 50_000;
const MAX_FILES: usize = 20;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/accounts/{id}/folder/task-draft", get(draft))
        .route("/accounts/{id}/folder/task-attachments", post(copy_attachments))
}

/// Objet sans les préfixes de réponse et de transfert, à la longueur d'un titre de tâche.
pub fn title(subject: &str) -> String {
    let mut s = subject.split_whitespace().collect::<Vec<_>>().join(" ");
    while let Some((head, tail)) = s.split_once(':') {
        let head = head.trim().to_lowercase();
        if !matches!(head.as_str(), "re" | "ré" | "réf" | "fw" | "fwd" | "tr" | "aw" | "wg") {
            break;
        }
        s = tail.trim().to_string();
    }
    s.chars().filter(|c| !c.is_control()).take(255).collect::<String>().trim().to_string()
}

pub struct Body {
    pub html: String,
    /// Ce qui manque par rapport au message : `images`, `text`.
    pub removed: Vec<&'static str>,
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

pub(crate) fn text_to_html(text: &str) -> String {
    let link = |word: &str| {
        let e = esc(word);
        if word.starts_with("https://") || word.starts_with("http://") { format!("<a href=\"{e}\">{e}</a>") } else { e }
    };
    text.replace("\r\n", "\n")
        .split("\n\n")
        .filter(|p| !p.trim().is_empty())
        .map(|p| {
            let lines: Vec<String> = p.trim().lines().map(|l| l.split(' ').map(link).collect::<Vec<_>>().join(" ")).collect();
            format!("<p>{}</p>", lines.join("<br>"))
        })
        .collect()
}

/// HTML d'un e-mail réduit à ce que garde l'éditeur. Les tableaux de mise en page deviennent des lignes.
fn simplify(html: &str) -> String {
    const KEPT: &[&str] = &["p", "br", "strong", "b", "em", "i", "u", "s", "a", "ul", "ol", "li", "blockquote", "pre", "code", "h1", "h2", "h3", "hr"];
    const LAYOUT: &[&str] = &["div", "table", "thead", "tbody", "tr", "td", "th"];
    let clean = |html: &str, tags: HashSet<&'static str>| {
        ammonia::Builder::default()
            .tags(tags)
            .generic_attributes(HashSet::new())
            .url_schemes(["http", "https", "mailto"].into_iter().collect())
            .link_rel(Some("noopener noreferrer nofollow"))
            .clean(html)
            .to_string()
    };
    let normalized = clean(html, KEPT.iter().chain(LAYOUT).copied().collect());
    // Hors d'un tableau : l'analyseur HTML sortirait un <br> placé entre deux cellules.
    let mut lined = normalized.replace(['\n', '\r'], " ").replace("</td>", " ").replace("</th>", " ").replace("</tr>", "<br>").replace("</div>", "<br>");
    for tag in ["<div>", "<table>", "</table>", "<thead>", "</thead>", "<tbody>", "</tbody>", "<tr>", "<td>", "<th>"] {
        lined = lined.replace(tag, "");
    }
    let mut out = clean(&lined, KEPT.iter().copied().collect());
    while out.contains("  ") {
        out = out.replace("  ", " ");
    }
    out = out.replace("<br> <br>", "<br><br>");
    while out.contains("<br><br><br>") {
        out = out.replace("<br><br><br>", "<br><br>");
    }
    out.trim().to_string()
}

fn part_body(msg: &Message, removed: &mut Vec<&'static str>) -> String {
    let html = msg.html_part(0).filter(|p| p.is_text_html()).and_then(|_| msg.body_html(0));
    if let Some(h) = &html {
        if h.to_lowercase().contains("<img") {
            removed.push("images");
        }
        let simple = simplify(h);
        if simple.len() <= MAX_HTML {
            return simple;
        }
    }
    let text = msg.body_text(0).unwrap_or_default();
    if text.chars().count() > MAX_TEXT {
        removed.push("text");
        return text_to_html(&text.chars().take(MAX_TEXT).collect::<String>());
    }
    text_to_html(&text)
}

/// Texte du message, puis celui des messages transférés en pièce jointe avec leur auteur.
pub fn body(msg: &Message) -> Body {
    let mut removed = Vec::new();
    let mut html = part_body(msg, &mut removed);
    for inner in msg.attachments().filter_map(|p| p.message()).take(3) {
        let from = inner.from().and_then(|f| f.first());
        let who = [from.and_then(|a| a.name()).unwrap_or(""), from.and_then(|a| a.address()).unwrap_or("")].iter().filter(|s| !s.is_empty()).map(|s| esc(s)).collect::<Vec<_>>().join(" · ");
        html.push_str(&format!("<hr><p><strong>{who}</strong><br>{}</p>", esc(inner.subject().unwrap_or(""))));
        html.push_str(&part_body(inner, &mut removed));
    }
    removed.sort_unstable();
    removed.dedup();
    Body { html, removed }
}

pub struct File {
    pub name: String,
    pub data: Vec<u8>,
}

pub fn files(msg: &Message) -> Vec<File> {
    msg.attachments()
        .map(|p| {
            let fallback = p.message().map(|m| format!("{}.eml", title(m.subject().unwrap_or("message")))).unwrap_or_else(|| "attachment".into());
            File { name: p.attachment_name().map(str::to_string).unwrap_or(fallback), data: p.contents().to_vec() }
        })
        .collect()
}

/// Joint les fichiers à la tâche ; renvoie le nom de ceux qui n'ont pas pu l'être.
pub async fn attach(state: &AppState, user: &AuthUser, task_id: Uuid, files: Vec<File>) -> ApiResult<Vec<String>> {
    let mut left_out = Vec::new();
    for (i, f) in files.into_iter().enumerate() {
        if i >= MAX_FILES || f.data.is_empty() {
            left_out.push(f.name);
            continue;
        }
        let saved = crate::upload::save_bytes(&f.name, &f.data).await?;
        crate::board::attach_saved(state, user, task_id, saved).await?;
    }
    Ok(left_out)
}

#[derive(Deserialize)]
struct MsgQuery {
    name: String,
    uid: u32,
}

async fn draft(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Query(q): Query<MsgQuery>) -> ApiResult<Json<serde_json::Value>> {
    let raw = crate::mailclient::raw_message(&state, &user, id, &q.name, q.uid).await?;
    let msg = MessageParser::default().parse(&raw).ok_or_else(|| ApiError::bad_request("mail_unreadable"))?;
    let b = body(&msg);
    let attachments: Vec<_> = files(&msg).iter().enumerate().map(|(index, f)| serde_json::json!({ "index": index, "name": f.name, "size": f.data.len() })).collect();
    Ok(Json(serde_json::json!({ "title": title(msg.subject().unwrap_or("")), "description": b.html, "removed": b.removed, "attachments": attachments })))
}

#[derive(Deserialize)]
struct CopyReq {
    name: String,
    uid: u32,
    task_id: Uuid,
    indexes: Vec<usize>,
}

async fn copy_attachments(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Json(p): Json<CopyReq>) -> ApiResult<Json<serde_json::Value>> {
    // Avant d'ouvrir la boîte : la tâche doit pouvoir être modifiée.
    crate::board::require_task_edit(&state.pool, &user, p.task_id).await?;
    let raw = crate::mailclient::raw_message(&state, &user, id, &p.name, p.uid).await?;
    let msg = MessageParser::default().parse(&raw).ok_or_else(|| ApiError::bad_request("mail_unreadable"))?;
    let chosen = files(&msg).into_iter().enumerate().filter(|(i, _)| p.indexes.contains(i)).map(|(_, f)| f).collect();
    let left_out = attach(&state, &user, p.task_id, chosen).await?;
    Ok(Json(serde_json::json!({ "left_out": left_out })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_loses_reply_and_forward_prefixes() {
        assert_eq!(title("Fwd: TR : Re: Devis  du site"), "Devis du site");
        assert_eq!(title("Projet: relire"), "Projet: relire");
        assert_eq!(title("Re:"), "");
        assert_eq!(title(&"é".repeat(400)).chars().count(), 255);
    }

    fn parse(raw: &str) -> Body {
        body(&MessageParser::default().parse(raw.as_bytes()).unwrap())
    }

    #[test]
    fn html_keeps_links_and_text_but_nothing_active() {
        let b = parse("Content-Type: text/html\r\n\r\n<TABLE><tr><td>A</td><td>B</td></tr><tr><td><a href=\"https://x.fr/a\" onclick=\"x()\">lien</a></td></tr></TABLE><script>alert(1)</script><img src=\"https://t.fr/p.gif\"><a href=\"javascript:x()\">non</a>");
        assert!(b.html.starts_with("A B <br>"), "{}", b.html);
        assert!(b.html.contains("href=\"https://x.fr/a\""), "{}", b.html);
        for bad in ["script", "alert", "onclick", "<img", "<td", "javascript"] {
            assert!(!b.html.contains(bad), "{bad}: {}", b.html);
        }
        assert_eq!(b.removed, ["images"]);
    }

    #[test]
    fn plain_text_is_escaped_and_split_in_paragraphs() {
        let b = parse("Content-Type: text/plain\r\n\r\nBonjour <b>\r\nvoir https://x.fr/?a=1&b=2\r\n\r\nFin");
        assert_eq!(b.html, "<p>Bonjour &lt;b&gt;<br>voir <a href=\"https://x.fr/?a=1&amp;b=2\">https://x.fr/?a=1&amp;b=2</a></p><p>Fin</p>");
        assert!(b.removed.is_empty());
    }

    #[test]
    fn a_message_forwarded_as_an_attachment_shows_its_author() {
        let raw = "Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nÀ voir\r\n--b\r\nContent-Type: message/rfc822\r\n\r\nFrom: Zoé <zoe@client.fr>\r\nSubject: Devis\r\n\r\nLe devis\r\n--b--\r\n";
        let msg = MessageParser::default().parse(raw.as_bytes()).unwrap();
        let b = body(&msg);
        assert!(b.html.contains("Zoé · zoe@client.fr") && b.html.contains("Le devis"), "{}", b.html);
        assert_eq!(files(&msg)[0].name, "Devis.eml");
    }
}
