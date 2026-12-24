//! HTML de l'éditeur léger (description d'une tâche) vers Markdown. Tolérant : une balise inconnue garde son texte.

use super::html::{attr, tokenize, Tok};

const MAX_DEPTH: usize = 40;

struct Writer {
    toks: Vec<Tok>,
    pos: usize,
    depth: usize,
}

struct Part {
    list: bool,
    text: String,
}

/// Markdown à publier hors de Looty : les images internes en sont retirées, car illisibles sans compte, et les
/// mentions perdent leur `@`, qui désignerait quelqu'un d'autre.
pub fn html_to_markdown(html: &str) -> String {
    let mut w = Writer { toks: tokenize(html), pos: 0, depth: 0 };
    let mut parts = vec![];
    while w.pos < w.toks.len() {
        parts.extend(w.blocks(""));
    }
    join(&parts, "\n\n")
}

fn join(parts: &[Part], before_list: &str) -> String {
    let mut out = String::new();
    for p in parts {
        if !out.is_empty() {
            out.push_str(if p.list { before_list } else { "\n\n" });
        }
        out.push_str(&p.text);
    }
    out
}

fn is_block(tag: &str) -> bool {
    matches!(tag, "p" | "div" | "ul" | "ol" | "li" | "blockquote" | "pre" | "hr" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "table" | "thead" | "tbody" | "tr" | "td" | "th")
}

fn external(url: &str) -> bool {
    ["http://", "https://", "mailto:"].iter().any(|p| url.starts_with(p))
}

fn escape(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    for (i, &c) in chars.iter().enumerate() {
        let near = |f: fn(&char) -> bool| (i > 0 && f(&chars[i - 1]), chars.get(i + 1).is_some_and(f));
        let special = match c {
            '\\' | '*' | '`' | '[' | ']' | '<' => true,
            '_' => near(|c| c.is_alphanumeric()) != (true, true),
            '~' => near(|c| *c == '~') != (false, false),
            _ => false,
        };
        if special {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

fn escape_line(line: &str) -> String {
    let line = line.trim();
    let digits = line.len() - line.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    if digits > 0 && [". ", ") "].iter().any(|m| line[digits..].starts_with(m)) {
        return format!("{}\\{}", &line[..digits], &line[digits..]);
    }
    let heading = line.starts_with('#') && line.trim_start_matches('#').starts_with(' ');
    let underline = !line.is_empty() && (line.bytes().all(|b| b == b'-') || line.bytes().all(|b| b == b'='));
    if heading || underline || line.starts_with('>') || ["- ", "+ "].iter().any(|m| line.starts_with(m)) {
        return format!("\\{line}");
    }
    line.to_string()
}

fn paragraph(text: &str) -> String {
    text.trim().lines().map(escape_line).collect::<Vec<_>>().join("\n")
}

fn wrap(inner: &str, mark: &str) -> String {
    let core = inner.trim();
    if core.is_empty() {
        return inner.to_string();
    }
    let start = &inner[..inner.len() - inner.trim_start().len()];
    let end = &inner[inner.trim_end().len()..];
    format!("{start}{mark}{core}{mark}{end}")
}

fn ticks(text: &str, min: usize) -> String {
    let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    "`".repeat(if longest >= min { longest + 1 } else { min })
}

fn prefix(text: &str, first: &str, next: &str) -> String {
    let mut out = String::new();
    for (i, l) in text.lines().enumerate() {
        if i > 0 {
            out.push('\n');
        }
        out.push_str(format!("{}{l}", if i == 0 { first } else { next }).trim_end());
    }
    out
}

impl Writer {
    fn blocks(&mut self, stop: &str) -> Vec<Part> {
        let mut out = vec![];
        let mut text = String::new();
        let flush = |text: &mut String, out: &mut Vec<Part>| {
            let p = paragraph(&std::mem::take(text));
            if !p.is_empty() {
                out.push(Part { list: false, text: p });
            }
        };
        self.depth += 1;
        while let Some(tok) = self.toks.get(self.pos) {
            match tok {
                Tok::Close(t) if t == stop => {
                    self.pos += 1;
                    break;
                }
                Tok::Open(t, _) if is_block(t) => {
                    flush(&mut text, &mut out);
                    self.block(&mut out);
                }
                _ => text.push_str(&self.inline_token()),
            }
        }
        self.depth -= 1;
        flush(&mut text, &mut out);
        out
    }

    fn block(&mut self, out: &mut Vec<Part>) {
        let Some(Tok::Open(tag, attrs)) = self.toks.get(self.pos) else { return };
        let (tag, start) = (tag.clone(), attr(attrs, "start").and_then(|s| s.parse().ok()).unwrap_or(1usize));
        self.pos += 1;
        if self.depth > MAX_DEPTH {
            return;
        }
        let mut push = |list: bool, text: String| {
            if !text.is_empty() {
                out.push(Part { list, text });
            }
        };
        match tag.as_str() {
            "hr" => {
                self.pos += 1;
                push(false, "---".into());
            }
            "pre" => {
                let lang = match self.toks.get(self.pos) {
                    Some(Tok::Open(t, a)) if t == "code" => attr(a, "class").and_then(|c| c.split_whitespace().find_map(|c| c.strip_prefix("language-"))).unwrap_or_default().to_string(),
                    _ => String::new(),
                };
                let code = self.raw("pre");
                let fence = ticks(&code, 3);
                push(false, format!("{fence}{lang}\n{}\n{fence}", code.trim_end_matches('\n')));
            }
            "ul" | "ol" => push(true, self.list(&tag, start)),
            "blockquote" => {
                let inner = join(&self.blocks(&tag), "\n\n");
                push(false, prefix(&inner, "> ", "> "));
            }
            h if h.len() == 2 && h.starts_with('h') => {
                let level = h[1..].parse().unwrap_or(1);
                let inner = self.inline(&tag).split_whitespace().collect::<Vec<_>>().join(" ");
                push(false, if inner.is_empty() { inner } else { format!("{} {inner}", "#".repeat(level)) });
            }
            _ => {
                let inner = self.blocks(&tag);
                out.extend(inner);
            }
        }
    }

    fn list(&mut self, tag: &str, start: usize) -> String {
        let mut items = vec![];
        while let Some(tok) = self.toks.get(self.pos) {
            match tok {
                Tok::Close(t) if t == tag => {
                    self.pos += 1;
                    break;
                }
                Tok::Open(t, a) if t == "li" => {
                    let check = attr(a, "data-checked").map_or("", |c| if c == "true" { "[x] " } else { "[ ] " });
                    self.pos += 1;
                    let inner = join(&self.blocks("li"), "\n");
                    let mark = if tag == "ol" { format!("{}. ", start + items.len()) } else { "- ".into() };
                    items.push(prefix(&format!("{check}{inner}\n"), &mark, &" ".repeat(mark.len())));
                }
                _ => self.pos += 1,
            }
        }
        items.join("\n")
    }

    fn inline(&mut self, stop: &str) -> String {
        let mut out = String::new();
        self.depth += 1;
        while let Some(tok) = self.toks.get(self.pos) {
            match tok {
                Tok::Close(t) if t == stop => {
                    self.pos += 1;
                    break;
                }
                // Balise jamais fermée : le bloc suivant n'en fait pas partie.
                Tok::Open(t, _) | Tok::Close(t) if is_block(t) => break,
                _ => out.push_str(&self.inline_token()),
            }
        }
        self.depth -= 1;
        out
    }

    fn inline_token(&mut self) -> String {
        let i = self.pos;
        self.pos += 1;
        let (tag, attrs) = match &self.toks[i] {
            Tok::Text(t) => return escape(&t.replace(['\n', '\r'], " ")),
            Tok::Close(_) => return String::new(),
            Tok::Open(t, a) => (t.clone(), a.clone()),
        };
        if self.depth > MAX_DEPTH {
            return String::new();
        }
        match tag.as_str() {
            "br" => "\n".into(),
            "img" => match attr(&attrs, "src") {
                Some(src) if external(src) => format!("![{}](<{src}>)", escape(attr(&attrs, "alt").unwrap_or_default())),
                _ => String::new(),
            },
            "input" => String::new(),
            "code" => {
                let code = self.raw("code");
                let t = ticks(&code, 1);
                let pad = if t.len() > 1 { " " } else { "" };
                if code.is_empty() { code } else { format!("{t}{pad}{code}{pad}{t}") }
            }
            "strong" | "b" => wrap(&self.inline(&tag), "**"),
            "em" | "i" => wrap(&self.inline(&tag), "*"),
            "s" | "del" | "strike" => wrap(&self.inline(&tag), "~~"),
            "a" => {
                let text = self.inline("a");
                match attr(&attrs, "href").filter(|h| external(h)) {
                    Some(h) if text == escape(h) => h.to_string(),
                    Some(h) if !text.trim().is_empty() => format!("[{text}](<{}>)", h.replace(['<', '>'], "")),
                    _ => text,
                }
            }
            "span" if attr(&attrs, "data-type") == Some("mention") => self.inline("span").trim_start_matches('@').to_string(),
            _ => self.inline(&tag),
        }
    }

    fn raw(&mut self, stop: &str) -> String {
        let mut out = String::new();
        while let Some(tok) = self.toks.get(self.pos) {
            self.pos += 1;
            match tok {
                Tok::Close(t) if t == stop => break,
                Tok::Text(t) => out.push_str(t),
                _ => {}
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::html_to_markdown as md;

    #[test]
    fn everything_the_task_editor_writes_becomes_markdown() {
        let html = "<h2>But</h2><p>Un <strong>gras </strong>et <em>penché</em>, <s>barré</s>, <code>a_b</code><br>suite, <a target=\"_blank\" href=\"https://e.org/a_b\">https://e.org/a_b</a> et <a href=\"https://e.org\">lien</a></p>\
<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li></ul><ol start=\"3\"><li><p>trois</p></li><li><p>quatre</p></li></ol>\
<ul data-type=\"taskList\"><li data-checked=\"true\" data-type=\"taskItem\"><label><input type=\"checkbox\" checked=\"checked\"><span></span></label><div><p>fait</p></div></li><li data-checked=\"false\" data-type=\"taskItem\"><label><input type=\"checkbox\"><span></span></label><div><p>reste</p></div></li></ul>\
<blockquote><p>cité</p><p>encore</p></blockquote><pre><code class=\"language-rust\">let a = 1 &lt; 2;\n\n*p</code></pre><hr><p>fin</p>";
        let want = "## But\n\nUn **gras** et *penché*, ~~barré~~, `a_b`\nsuite, https://e.org/a_b et [lien](<https://e.org>)\n\n- a\n  - b\n- c\n\n3. trois\n4. quatre\n\n- [x] fait\n- [ ] reste\n\n> cité\n>\n> encore\n\n```rust\nlet a = 1 < 2;\n\n*p\n```\n\n---\n\nfin";
        assert_eq!(md(html), want);
    }

    #[test]
    fn what_only_makes_sense_in_looty_stays_there() {
        assert_eq!(md("<p>Voir <span class=\"mention\" data-type=\"mention\" data-id=\"1\">@Ana</span> et <a data-type=\"page-mention\" href=\"/w/1/doc/2\">Notes</a></p>"), "Voir Ana et Notes");
        assert_eq!(md("<p>a</p><img src=\"/uploads/x.png\"><img src=\"https://e.org/x.png\" alt=\"vue\">"), "a\n\n![vue](<https://e.org/x.png>)");
    }

    #[test]
    fn plain_text_is_not_read_as_markdown() {
        assert_eq!(md("<p># non</p><p>- non</p><p>1. non</p><p>a*b*c d_e _f_ &lt;b&gt; #12</p>"), "\\# non\n\n\\- non\n\n1\\. non\n\na\\*b\\*c d_e \\_f\\_ \\<b> #12");
        assert_eq!(md("<pre><code>```</code></pre>"), "````\n```\n````");
        assert_eq!(md("<p>titre<br>-</p>"), "titre\n\\-");
        assert_eq!(md(""), "");
    }

    #[test]
    fn broken_or_very_deep_html_does_not_crash() {
        assert!(md(&"<div><b><ul><li>".repeat(50_000)).len() < 100);
        assert_eq!(md(&"&".repeat(500_000)).len(), 500_000);
        assert_eq!(md("<p>a<b>b</p><p>c</p></div>"), "a**b**\n\nc");
    }
}
