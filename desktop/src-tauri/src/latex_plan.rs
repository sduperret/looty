//! Order of the TeX tools for one compilation. The same file is in `backend/src`, `bridge/src` and `desktop/src-tauri/src`
//! (three separate crates): change the three together.
//!
//! `latexmk` is never used: it obeys a `latexmkrc` found in the project, which is Perl code, and passes names read in
//! the document (`\bibliography{…}`) to a shell. Here every tool is started directly, without a shell.

use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

/// Engine runs at most, whatever the document asks for.
const MAX_PASSES: u32 = 6;
/// Auxiliary files looked at (several bibliographies or indexes).
const MAX_AUX: usize = 20;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tool {
    Engine,
    Biber,
    Bibtex,
    Makeindex,
}

impl Tool {
    /// Program to look for (`None`: the engine chosen for the project).
    pub fn program(self) -> Option<&'static str> {
        match self {
            Tool::Engine => None,
            Tool::Biber => Some("biber"),
            Tool::Bibtex => Some("bibtex"),
            Tool::Makeindex => Some("makeindex"),
        }
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Step {
    pub tool: Tool,
    pub args: Vec<String>,
}

/// A file name as an argument: never read as an option (`-output-directory=…`), a format (`&…`) or a macro (`\…`).
pub fn file_arg(name: &str) -> String {
    if name.starts_with(['-', '&', '\\']) {
        format!("./{name}")
    } else {
        name.to_string()
    }
}

/// Variables of the parent process a TeX tool may see. The others can hold secrets, and LuaTeX documents can read them.
#[allow(dead_code)]
pub fn keep_env(name: &str) -> bool {
    let n = name.to_ascii_uppercase();
    n.starts_with("TEXMF")
        || n.starts_with("LC_")
        || matches!(
            n.as_str(),
            "PATH"
                | "LANG"
                | "TZ"
                | "LD_LIBRARY_PATH"
                | "OSFONTDIR"
                | "FONTCONFIG_FILE"
                | "FONTCONFIG_PATH"
                | "SOURCE_DATE_EPOCH"
                | "SYSTEMROOT"
                | "SYSTEMDRIVE"
                | "WINDIR"
                | "COMSPEC"
                | "PATHEXT"
                | "TEMP"
                | "TMP"
                | "APPDATA"
                | "LOCALAPPDATA"
                | "PROGRAMDATA"
                | "USERPROFILE"
                | "HOMEDRIVE"
                | "HOMEPATH"
        )
}

/// Content of a regular file. A link is refused: a document must not be able to point an output at another file.
pub fn read_regular(path: &Path) -> Option<Vec<u8>> {
    std::fs::symlink_metadata(path)
        .ok()
        .filter(|m| m.is_file())?;
    std::fs::read(path).ok()
}

pub fn read_text(path: &Path) -> Option<String> {
    read_regular(path).map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// Decides the next tool from the files the previous ones left in `dir`.
pub struct Plan {
    dir: PathBuf,
    main: String,
    base: String,
    /// `.bbl` files sent with the project (a ready-made bibliography, kept when its `.bib` is absent).
    shipped: HashSet<String>,
    queue: VecDeque<Step>,
    seen: HashMap<String, u64>,
    passes: u32,
    extra: u32,
}

impl Plan {
    /// `main`: path of the main file, relative to `dir`.
    pub fn new(dir: &Path, main: &str) -> Plan {
        let base = Path::new(main)
            .file_stem()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "main".into());
        let mut plan = Plan {
            dir: dir.to_path_buf(),
            main: main.to_string(),
            base,
            shipped: names(dir, "bbl").into_iter().collect(),
            queue: VecDeque::new(),
            seen: HashMap::new(),
            passes: 0,
            extra: 0,
        };
        plan.engine();
        plan
    }

    /// Name of the outputs, without extension.
    pub fn base(&self) -> &str {
        &self.base
    }

    fn engine(&mut self) {
        let flags = [
            "-interaction=nonstopmode",
            "-file-line-error",
            "-no-shell-escape",
            "-halt-on-error",
        ];
        let args = flags
            .iter()
            .map(|f| f.to_string())
            .chain([file_arg(&self.main)])
            .collect();
        self.queue.push_back(Step {
            tool: Tool::Engine,
            args,
        });
        self.passes += 1;
    }

    /// Next tool to run, `None` when the document is finished. `engine_ok`: result of the last engine run.
    pub fn next(&mut self, engine_ok: bool) -> Option<Step> {
        if let Some(step) = self.queue.pop_front() {
            return Some(step);
        }
        if !engine_ok || self.passes >= MAX_PASSES {
            return None;
        }
        let tools = self.tools();
        if !tools.is_empty() {
            self.queue.extend(tools);
            // The tool output is read by one pass, the references to it by the next one.
            self.extra = 2;
        }
        if self.extra == 0 && !self.needs_rerun() {
            return None;
        }
        self.extra = self.extra.saturating_sub(1);
        self.engine();
        self.queue.pop_front()
    }

    /// Bibliographies and indexes whose input changed since they were last made.
    fn tools(&mut self) -> Vec<Step> {
        let mut out = Vec::new();
        let base = self.base.clone();
        if let Some(bcf) = read_regular(&self.dir.join(format!("{base}.bcf"))) {
            if self.changed("bcf", &bcf) {
                out.push(Step {
                    tool: Tool::Biber,
                    args: vec!["--noconf".into(), file_arg(&base)],
                });
            }
        }
        for name in names(&self.dir, "aux") {
            let Some(aux) = read_text(&self.dir.join(format!("{name}.aux"))) else {
                continue;
            };
            let bibs: Vec<&str> = aux
                .lines()
                .filter_map(|l| l.strip_prefix("\\bibdata{")?.split('}').next())
                .flat_map(|l| l.split(','))
                .map(str::trim)
                .collect();
            if bibs.is_empty()
                || (self.shipped.contains(&name) && !bibs.iter().any(|b| self.has_bib(b)))
            {
                continue;
            }
            // The rest of the file (labels, contents) does not change the bibliography.
            let input: String = aux
                .lines()
                .filter(|l| {
                    ["\\citation", "\\bibdata", "\\bibstyle", "\\@input"]
                        .iter()
                        .any(|p| l.starts_with(p))
                })
                .collect();
            if self.changed(&format!("aux {name}"), input.as_bytes()) {
                out.push(Step {
                    tool: Tool::Bibtex,
                    args: vec![file_arg(&name)],
                });
            }
        }
        for name in names(&self.dir, "idx") {
            let idx = read_regular(&self.dir.join(format!("{name}.idx"))).unwrap_or_default();
            if !idx.is_empty() && self.changed(&format!("idx {name}"), &idx) {
                out.push(Step {
                    tool: Tool::Makeindex,
                    args: vec![file_arg(&format!("{name}.idx"))],
                });
            }
        }
        out
    }

    fn has_bib(&self, name: &str) -> bool {
        self.dir.join(name).is_file() || self.dir.join(format!("{name}.bib")).is_file()
    }

    fn changed(&mut self, key: &str, content: &[u8]) -> bool {
        let mut h = DefaultHasher::new();
        content.hash(&mut h);
        let h = h.finish();
        self.seen.insert(key.to_string(), h) != Some(h)
    }

    fn needs_rerun(&self) -> bool {
        let log = read_text(&self.dir.join(format!("{}.log", self.base))).unwrap_or_default();
        [
            "Rerun to get",
            "Label(s) may have changed",
            "Please rerun",
            "Rerun LaTeX",
        ]
        .iter()
        .any(|k| log.contains(k))
    }
}

/// Names, without extension, of the regular files `*.ext` at the root of the directory.
fn names(dir: &Path, ext: &str) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out: Vec<String> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| {
            Some(
                e.file_name()
                    .to_str()?
                    .strip_suffix(ext)?
                    .strip_suffix('.')?
                    .to_string(),
            )
        })
        .collect();
    out.sort();
    out.truncate(MAX_AUX);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Dir {
            let d = std::env::temp_dir().join(format!("looty-plan-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&d);
            std::fs::create_dir_all(&d).unwrap();
            Dir(d)
        }
        fn write(&self, name: &str, text: &str) {
            std::fs::write(self.0.join(name), text).unwrap();
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Runs the plan; `after` plays the tools. Returns their order.
    fn play(d: &Dir, main: &str, mut after: impl FnMut(&Step, usize)) -> Vec<Tool> {
        let mut plan = Plan::new(&d.0, main);
        let mut out = Vec::new();
        while let Some(step) = plan.next(true) {
            out.push(step.tool);
            after(&step, out.len());
        }
        out
    }

    #[test]
    fn a_simple_document_runs_once() {
        let d = Dir::new("simple");
        assert_eq!(
            play(&d, "main.tex", |_, _| d.write("main.log", "ok")),
            [Tool::Engine]
        );
        assert_eq!(Plan::new(&d.0, "a/b.tex").base(), "b");
    }

    #[test]
    fn a_failed_engine_run_stops() {
        let d = Dir::new("fail");
        let mut plan = Plan::new(&d.0, "main.tex");
        assert!(plan.next(true).is_some());
        d.write("main.aux", "\\bibdata{refs}\n");
        assert!(plan.next(false).is_none());
    }

    #[test]
    fn bibliographies_and_indexes_run_once_per_change() {
        let d = Dir::new("bib");
        let order = play(&d, "main.tex", |s, _| {
            if s.tool == Tool::Engine {
                d.write(
                    "main.aux",
                    "\\citation{k}\n\\bibstyle{plain}\n\\bibdata{refs}\n",
                );
                d.write("web.aux", "\\citation{w}\n\\bibdata{web}\n");
                d.write("chap.aux", "\\newlabel{a}{}\n");
                d.write("main.idx", "\\indexentry{a}{1}\n");
            }
        });
        assert_eq!(
            order,
            [
                Tool::Engine,
                Tool::Bibtex,
                Tool::Bibtex,
                Tool::Makeindex,
                Tool::Engine,
                Tool::Engine
            ]
        );

        let d = Dir::new("biber");
        let order = play(&d, "main.tex", |s, _| {
            if s.tool == Tool::Engine {
                d.write("main.bcf", "<x/>")
            }
        });
        assert_eq!(
            order,
            [Tool::Engine, Tool::Biber, Tool::Engine, Tool::Engine]
        );
    }

    #[test]
    fn a_ready_made_bibliography_is_kept() {
        let d = Dir::new("bbl");
        d.write("main.bbl", "ready");
        assert_eq!(
            play(&d, "main.tex", |_, _| d
                .write("main.aux", "\\bibdata{refs}\n")),
            [Tool::Engine]
        );
        d.write("refs.bib", "@book{}");
        assert!(play(&d, "main.tex", |_, _| ()).contains(&Tool::Bibtex));
    }

    #[test]
    fn an_endless_rerun_is_cut() {
        let d = Dir::new("loop");
        assert_eq!(
            play(&d, "main.tex", |_, _| d
                .write("main.log", "Rerun to get cross-references right"))
            .len(),
            MAX_PASSES as usize
        );
    }

    #[test]
    fn names_are_never_options() {
        let d = Dir::new("args");
        d.write("-x.aux", "\\bibdata{refs}\n");
        let mut plan = Plan::new(&d.0, "-output-format=dvi.tex");
        assert_eq!(
            plan.next(true).unwrap().args.last().unwrap(),
            "./-output-format=dvi.tex"
        );
        assert_eq!(plan.next(true).unwrap().args, ["./-x"]);
        assert_eq!(file_arg("&latex.tex"), "./&latex.tex");
        assert_eq!(file_arg("chap/a.tex"), "chap/a.tex");
    }

    #[test]
    fn secrets_are_not_given_to_tex() {
        for ko in [
            "DATABASE_URL",
            "LOOTY_SECRET_KEY",
            "OIDC_CLIENT_SECRET",
            "SMTP_PASSWORD",
            "LOOTY_TURN_SECRET",
            "HOME",
        ] {
            assert!(!keep_env(ko), "{ko}");
        }
        assert!(keep_env("PATH") && keep_env("Path") && keep_env("LC_ALL"));
    }

    #[cfg(unix)]
    #[test]
    fn links_are_not_read() {
        let d = Dir::new("link");
        d.write("secret", "s");
        std::os::unix::fs::symlink(d.0.join("secret"), d.0.join("main.log")).unwrap();
        assert!(read_regular(&d.0.join("main.log")).is_none());
        assert!(read_regular(&d.0.join("secret")).is_some());
    }
}
