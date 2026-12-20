//! Syntax-highlighted streaming code block (`CodeStream`) and typed terminal (`Terminal3D`)
//! with TS/JS/Rust/WGSL/TOML/Diff/Plain tokenization, line-focus dimming, blinking caret,
//! and deterministic dirty-hash stability.

use std::any::Any;
use std::collections::HashSet;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{Canvas2D, FontStyle, TextAlign, TextBaseline};
use crate::math::Color;
use crate::reactive::{Action, AnyProp, Prop};
use crate::stage::{Node3D, NodeContent};
use crate::units::Tween;

use super::{eval_f64, fnv1a64_init, hash_bool, hash_f32, hash_i64, hash_str, hash_u8, hash_usize};

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum CodeLanguage {
    #[default]
    Ts,
    Js,
    Rust,
    Wgsl,
    Toml,
    Diff,
    Plain,
}

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum CodeTheme {
    #[default]
    Light,
    Dark,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum CodeTokenKind {
    Plain,
    Keyword,
    String,
    Comment,
    Number,
    Type,
    DiffAdd,
    DiffDel,
    DiffHunk,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CodeToken {
    pub text: String,
    pub kind: CodeTokenKind,
}

impl CodeToken {
    #[inline]
    fn new(text: impl Into<String>, kind: CodeTokenKind) -> Self {
        Self {
            text: text.into(),
            kind,
        }
    }
}

const TS_KEYWORDS: &[&str] = &[
    "async", "await", "break", "case", "catch", "class", "const", "continue", "default", "delete",
    "do", "else", "enum", "export", "extends", "false", "finally", "for", "from", "function", "if",
    "implements", "import", "in", "instanceof", "interface", "let", "new", "null", "of",
    "override", "private", "protected", "public", "readonly", "return", "static", "super",
    "switch", "this", "throw", "true", "try", "type", "typeof", "undefined", "var", "void",
    "while", "yield",
];

const RUST_KEYWORDS: &[&str] = &[
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern",
    "false", "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub",
    "ref", "return", "self", "static", "struct", "super", "trait", "true", "type", "unsafe", "use",
    "where", "while",
];

const RUST_TYPES: &[&str] = &[
    "Self", "bool", "char", "f32", "f64", "i8", "i16", "i32", "i64", "i128", "isize", "str", "u8",
    "u16", "u32", "u64", "u128", "usize",
];

const WGSL_KEYWORDS: &[&str] = &[
    "alias", "break", "case", "const", "continue", "default", "discard", "else", "enable", "false",
    "fn", "for", "if", "let", "loop", "override", "return", "struct", "switch", "true", "var",
    "while",
];

const WGSL_TYPES: &[&str] = &[
    "bool",
    "f16",
    "f32",
    "i32",
    "u32",
    "vec2",
    "vec3",
    "vec4",
    "mat2x2",
    "mat3x3",
    "mat4x4",
    "array",
    "sampler",
    "texture_2d",
    "texture_storage_2d",
];

#[inline]
fn is_ident_start(c: char) -> bool {
    c.is_ascii_alphabetic() || c == '_' || c == '$' || c == '@'
}

#[inline]
fn is_ident_continue(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '$'
}

#[inline]
fn is_num_continue(c: char) -> bool {
    c.is_ascii_hexdigit() || matches!(c, 'x' | 'X' | '.' | '_')
}

#[inline]
fn is_pascal_case(word: &str) -> bool {
    let mut chars = word.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    first.is_ascii_uppercase() && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Tokenizes a single line of source code into syntax-highlighted spans.
pub fn tokenize_code_line(line: &str, language: CodeLanguage) -> Vec<CodeToken> {
    if language == CodeLanguage::Plain || line.is_empty() {
        return vec![CodeToken::new(line, CodeTokenKind::Plain)];
    }
    if language == CodeLanguage::Diff {
        if line.starts_with("@@") {
            return vec![CodeToken::new(line, CodeTokenKind::DiffHunk)];
        }
        if line.starts_with('+') {
            return vec![CodeToken::new(line, CodeTokenKind::DiffAdd)];
        }
        if line.starts_with('-') {
            return vec![CodeToken::new(line, CodeTokenKind::DiffDel)];
        }
        return vec![CodeToken::new(line, CodeTokenKind::Plain)];
    }

    let chars: Vec<(usize, char)> = line.char_indices().collect();
    let n = chars.len();
    let mut tokens = Vec::new();
    let mut i = 0;

    let slice = |start_idx: usize, end_idx: usize| -> &str {
        let b0 = chars[start_idx].0;
        let b1 = if end_idx < n {
            chars[end_idx].0
        } else {
            line.len()
        };
        &line[b0..b1]
    };

    while i < n {
        let ch = chars[i].1;
        let next = if i + 1 < n { Some(chars[i + 1].1) } else { None };

        // Comments
        if (language == CodeLanguage::Toml && ch == '#')
            || (language != CodeLanguage::Toml && ch == '/' && next == Some('/'))
        {
            tokens.push(CodeToken::new(slice(i, n), CodeTokenKind::Comment));
            break;
        }

        // Rust lifetimes vs char literals
        if language == CodeLanguage::Rust && ch == '\'' {
            if let Some(n1) = next
                && (n1.is_ascii_alphabetic() || n1 == '_')
            {
                let mut j = i + 2;
                while j < n && is_ident_continue(chars[j].1) {
                    j += 1;
                }
                if j < n && chars[j].1 == '\'' {
                    // Single-char literal like 'a' (rarely multi-char)
                    j += 1;
                    tokens.push(CodeToken::new(slice(i, j), CodeTokenKind::String));
                } else {
                    // Lifetime like 'a or 'static
                    tokens.push(CodeToken::new(slice(i, j), CodeTokenKind::Keyword));
                }
                i = j;
                continue;
            }
        }

        // Strings
        if ch == '"' || ch == '\'' || (ch == '`' && language != CodeLanguage::Rust) {
            let quote = ch;
            let mut j = i + 1;
            while j < n {
                if chars[j].1 == '\\' {
                    j = (j + 2).min(n);
                    continue;
                }
                if chars[j].1 == quote {
                    j += 1;
                    break;
                }
                j += 1;
            }
            tokens.push(CodeToken::new(slice(i, j), CodeTokenKind::String));
            i = j;
            continue;
        }

        // TOML section headers [section]
        if language == CodeLanguage::Toml && ch == '[' {
            if let Some(close) = (i + 1..n).find(|&k| chars[k].1 == ']') {
                tokens.push(CodeToken::new(slice(i, close + 1), CodeTokenKind::Keyword));
                i = close + 1;
                continue;
            }
        }

        // Numbers
        let prev_ident = i > 0 && is_ident_continue(chars[i - 1].1);
        if ch.is_ascii_digit() && !prev_ident {
            let mut j = i + 1;
            while j < n && is_num_continue(chars[j].1) {
                j += 1;
            }
            tokens.push(CodeToken::new(slice(i, j), CodeTokenKind::Number));
            i = j;
            continue;
        }

        // Identifiers / keywords / types
        if is_ident_start(ch) {
            let mut j = i + 1;
            while j < n && is_ident_continue(chars[j].1) {
                j += 1;
            }
            let word = slice(i, j);
            let kind = match language {
                CodeLanguage::Wgsl => {
                    if ch == '@' || WGSL_KEYWORDS.contains(&word) {
                        CodeTokenKind::Keyword
                    } else if WGSL_TYPES.contains(&word) || word.starts_with(|c: char| c.is_ascii_uppercase()) {
                        CodeTokenKind::Type
                    } else {
                        CodeTokenKind::Plain
                    }
                }
                CodeLanguage::Rust => {
                    if RUST_KEYWORDS.contains(&word) {
                        CodeTokenKind::Keyword
                    } else if RUST_TYPES.contains(&word) || is_pascal_case(word) {
                        CodeTokenKind::Type
                    } else {
                        CodeTokenKind::Plain
                    }
                }
                CodeLanguage::Toml => {
                    if word == "true" || word == "false" {
                        CodeTokenKind::Keyword
                    } else {
                        CodeTokenKind::Plain
                    }
                }
                CodeLanguage::Ts | CodeLanguage::Js => {
                    if TS_KEYWORDS.contains(&word) {
                        CodeTokenKind::Keyword
                    } else if is_pascal_case(word) {
                        CodeTokenKind::Type
                    } else {
                        CodeTokenKind::Plain
                    }
                }
                CodeLanguage::Diff | CodeLanguage::Plain => CodeTokenKind::Plain,
            };
            tokens.push(CodeToken::new(word, kind));
            i = j;
            continue;
        }

        // Punctuation / whitespace batch
        let mut j = i + 1;
        while j < n {
            let c = chars[j].1;
            if c.is_ascii_alphanumeric()
                || matches!(c, '_' | '$' | '@' | '"' | '\'' | '`' | '/' | '#' | '[')
            {
                break;
            }
            j += 1;
        }
        tokens.push(CodeToken::new(slice(i, j), CodeTokenKind::Plain));
        i = j;
    }

    tokens
}

struct CodePalette {
    bg: Color,
    border: Color,
    plain: Color,
    line_num: Color,
    keyword: Color,
    string: Color,
    comment: Color,
    number: Color,
    ty: Color,
    diff_add: Color,
    diff_add_bg: Color,
    diff_del: Color,
    diff_del_bg: Color,
    diff_hunk: Color,
    cursor: Color,
}

impl CodePalette {
    fn for_theme(theme: CodeTheme) -> Self {
        match theme {
            CodeTheme::Dark => Self {
                bg: Color::from_hex("#18181B"),
                border: Color::rgba(255, 255, 255, 0.12),
                plain: Color::from_hex("#F4F4F5"),
                line_num: Color::from_hex("#71717A"),
                keyword: Color::from_hex("#C084FC"),
                string: Color::from_hex("#34D399"),
                comment: Color::from_hex("#71717A"),
                number: Color::from_hex("#FBBF24"),
                ty: Color::from_hex("#60A5FA"),
                diff_add: Color::from_hex("#4ADE80"),
                diff_add_bg: Color::rgba(34, 197, 94, 0.16),
                diff_del: Color::from_hex("#F87171"),
                diff_del_bg: Color::rgba(239, 68, 68, 0.16),
                diff_hunk: Color::from_hex("#60A5FA"),
                cursor: Color::from_hex("#F4F4F5"),
            },
            CodeTheme::Light => Self {
                bg: Color::from_hex("#FFFFFF"),
                border: Color::rgba(24, 24, 27, 0.12),
                plain: Color::from_hex("#18181B"),
                line_num: Color::from_hex("#A1A1AA"),
                keyword: Color::from_hex("#7C3AED"),
                string: Color::from_hex("#059669"),
                comment: Color::from_hex("#71717A"),
                number: Color::from_hex("#D97706"),
                ty: Color::from_hex("#2563EB"),
                diff_add: Color::from_hex("#15803D"),
                diff_add_bg: Color::rgba(34, 197, 94, 0.14),
                diff_del: Color::from_hex("#B91C1C"),
                diff_del_bg: Color::rgba(239, 68, 68, 0.13),
                diff_hunk: Color::from_hex("#2563EB"),
                cursor: Color::from_hex("#18181B"),
            },
        }
    }

    #[inline]
    fn token_color(&self, kind: CodeTokenKind) -> Color {
        match kind {
            CodeTokenKind::Plain => self.plain,
            CodeTokenKind::Keyword => self.keyword,
            CodeTokenKind::String => self.string,
            CodeTokenKind::Comment => self.comment,
            CodeTokenKind::Number => self.number,
            CodeTokenKind::Type => self.ty,
            CodeTokenKind::DiffAdd => self.diff_add,
            CodeTokenKind::DiffDel => self.diff_del,
            CodeTokenKind::DiffHunk => self.diff_hunk,
        }
    }
}

#[derive(Clone, Debug)]
struct CodeStreamConfig {
    code: String,
    language: CodeLanguage,
    theme: CodeTheme,
    font_size: f32,
    line_height: f32,
    padding: f32,
    line_numbers: bool,
    focus_lines: Vec<usize>,
    show_cursor: bool,
    radius: f32,
}

struct CodeStreamContent {
    progress: Prop<f64>,
    visible_chars: Prop<f64>,
    cfg: Arc<RwLock<CodeStreamConfig>>,
}

impl CodeStreamContent {
    fn visible_char_count(&self, cfg: &CodeStreamConfig, t: f64, use_live: bool) -> usize {
        let total = cfg.code.chars().count();
        let vc = eval_f64(&self.visible_chars, t, use_live);
        if vc >= 0.0 {
            return (vc.floor() as isize).clamp(0, total as isize) as usize;
        }
        let prog = eval_f64(&self.progress, t, use_live).clamp(0.0, 1.0);
        (prog * total as f64).round() as usize
    }

    fn is_cursor_visible(
        cfg: &CodeStreamConfig,
        t: f64,
        vis_chars: usize,
        total_chars: usize,
    ) -> bool {
        if !cfg.show_cursor {
            return false;
        }
        if vis_chars < total_chars {
            return true;
        }
        ((t.max(0.0) * 2.0).floor() as i64) % 2 == 0
    }
}

fn take_chars(s: &str, count: usize) -> &str {
    match s.char_indices().nth(count) {
        Some((byte_idx, _)) => &s[..byte_idx],
        None => s,
    }
}

impl NodeContent for CodeStreamContent {
    fn kind_name(&self) -> &'static str {
        "codeStream"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.progress.clone()),
            Arc::new(self.visible_chars.clone()),
        ]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        let cfg = self.cfg.read();
        let total_chars = cfg.code.chars().count();
        let vis_chars = self.visible_char_count(&cfg, t, use_live);
        let cursor_on = Self::is_cursor_visible(&cfg, t, vis_chars, total_chars);
        let w = eval_f64(&node.width, t, use_live).round() as i64;
        let h = eval_f64(&node.height, t, use_live).round() as i64;

        let mut key = fnv1a64_init();
        key = hash_str(key, "code");
        key = hash_i64(key, w);
        key = hash_i64(key, h);
        key = hash_usize(key, vis_chars);
        key = hash_bool(key, cursor_on);
        key = hash_u8(key, cfg.theme as u8);
        key = hash_u8(key, cfg.language as u8);
        key = hash_f32(key, cfg.font_size);
        key = hash_f32(key, cfg.line_height);
        key = hash_f32(key, cfg.padding);
        key = hash_bool(key, cfg.line_numbers);
        key = hash_f32(key, cfg.radius);
        key = hash_usize(key, cfg.focus_lines.len());
        for &ln in &cfg.focus_lines {
            key = hash_usize(key, ln);
        }
        key = hash_str(key, &cfg.code);
        Some(key)
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        let cfg = self.cfg.read();
        let pal = CodePalette::for_theme(cfg.theme);
        let w = canvas.width();
        let h = canvas.height();
        let total_chars = cfg.code.chars().count();
        let vis_chars = self.visible_char_count(&cfg, t, use_live);
        let visible_code = take_chars(&cfg.code, vis_chars);
        let lines: Vec<&str> = visible_code.split('\n').collect();
        let all_line_count = cfg.code.split('\n').count().max(1);
        let line_step = cfg.font_size * cfg.line_height;
        let focus_set: Option<HashSet<usize>> = if cfg.focus_lines.is_empty() {
            None
        } else {
            Some(cfg.focus_lines.iter().copied().collect())
        };

        canvas.save();
        canvas.fill_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, cfg.radius, pal.bg);
        canvas.clip_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, cfg.radius);

        let style = FontStyle::mono(cfg.font_size, 500);
        let gutter_digits = all_line_count.to_string().len();
        let char_w = cfg.font_size * 0.6;
        let gutter_w = if cfg.line_numbers {
            gutter_digits as f32 * char_w + 22.0
        } else {
            0.0
        };
        let code_start_x = cfg.padding + gutter_w;

        let mut caret_x = code_start_x;
        let mut caret_y = cfg.padding;

        for (idx, line_text) in lines.iter().enumerate() {
            let y = cfg.padding + idx as f32 * line_step;
            if y > h {
                break;
            }
            let line_no = idx + 1;
            let line_alpha = match &focus_set {
                Some(set) if !set.contains(&line_no) => 0.35,
                _ => 1.0,
            };

            canvas.save();
            canvas.set_alpha(line_alpha);

            if cfg.language == CodeLanguage::Diff {
                if line_text.starts_with('+') {
                    canvas.fill_rect(0.0, y - 2.0, w, line_step, pal.diff_add_bg);
                } else if line_text.starts_with('-') {
                    canvas.fill_rect(0.0, y - 2.0, w, line_step, pal.diff_del_bg);
                }
            }

            if cfg.line_numbers {
                canvas.draw_text(
                    &line_no.to_string(),
                    cfg.padding + gutter_digits as f32 * char_w,
                    y,
                    &style,
                    pal.line_num,
                    TextAlign::Right,
                    TextBaseline::Top,
                );
            }

            let tokens = tokenize_code_line(line_text, cfg.language);
            let mut x = code_start_x;
            for tok in tokens {
                let col = pal.token_color(tok.kind);
                let measured = canvas.draw_text(
                    &tok.text,
                    x,
                    y,
                    &style,
                    col,
                    TextAlign::Left,
                    TextBaseline::Top,
                );
                let advance = if measured > 0.0 || tok.text.is_empty() {
                    measured
                } else {
                    tok.text.chars().count() as f32 * char_w
                };
                x += advance;
            }

            if idx == lines.len() - 1 {
                caret_x = x;
                caret_y = y;
            }

            canvas.restore();
        }

        if Self::is_cursor_visible(&cfg, t, vis_chars, total_chars) {
            let cw = (cfg.font_size * 0.14).max(2.0);
            canvas.fill_rect(
                caret_x + 1.0,
                caret_y + 1.0,
                cw,
                cfg.font_size * 1.12,
                pal.cursor,
            );
        }

        canvas.restore();
        canvas.stroke_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, cfg.radius, 1.0, pal.border);
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Typed handle for a syntax-highlighted streaming code card.
#[derive(Clone)]
pub struct CodeStream {
    pub node: Node3D,
    pub progress: Prop<f64>,
    pub visible_chars: Prop<f64>,
    cfg: Arc<RwLock<CodeStreamConfig>>,
}

impl_node_builders!(CodeStream);

impl CodeStream {
    pub fn new(code: impl Into<String>) -> Self {
        let progress = Prop::new(1.0);
        let visible_chars = Prop::new(-1.0);
        let cfg = Arc::new(RwLock::new(CodeStreamConfig {
            code: code.into(),
            language: CodeLanguage::Ts,
            theme: CodeTheme::Light,
            font_size: 15.0,
            line_height: 1.55,
            padding: 24.0,
            line_numbers: true,
            focus_lines: Vec::new(),
            show_cursor: true,
            radius: 12.0,
        }));
        let content = CodeStreamContent {
            progress: progress.clone(),
            visible_chars: visible_chars.clone(),
            cfg: Arc::clone(&cfg),
        };
        let node = Node3D::new(content).size(840.0, 520.0).cast_shadow(true);
        Self {
            node,
            progress,
            visible_chars,
            cfg,
        }
    }

    pub fn language(self, language: CodeLanguage) -> Self {
        self.cfg.write().language = language;
        self
    }

    pub fn theme(self, theme: CodeTheme) -> Self {
        self.cfg.write().theme = theme;
        self
    }

    pub fn font_size(self, size: f32) -> Self {
        self.cfg.write().font_size = size.max(1.0);
        self
    }

    pub fn line_height(self, lh: f32) -> Self {
        self.cfg.write().line_height = lh.max(0.5);
        self
    }

    pub fn padding(self, padding: f32) -> Self {
        self.cfg.write().padding = padding.max(0.0);
        self
    }

    pub fn line_numbers(self, show: bool) -> Self {
        self.cfg.write().line_numbers = show;
        self
    }

    pub fn focus_lines(self, lines: impl Into<Vec<usize>>) -> Self {
        self.cfg.write().focus_lines = lines.into();
        self
    }

    pub fn show_cursor(self, show: bool) -> Self {
        self.cfg.write().show_cursor = show;
        self
    }

    pub fn radius(self, radius: f32) -> Self {
        self.cfg.write().radius = radius.max(0.0);
        self
    }

    pub fn initial_progress(self, progress: f64) -> Self {
        self.progress.set_initial(progress);
        self
    }

    /// Animates `progress` from `0.0` to `1.0` to type out the code block.
    pub fn stream(&self, tween: impl Into<Tween>) -> Action {
        self.progress.from_to(0.0, 1.0, tween)
    }

    /// Streams the code block using TypeScript defaults (`1.6s`, linear).
    pub fn stream_default(&self) -> Action {
        self.stream(Tween::dur(1.6).linear())
    }
}

// ---------------------------------------------------------------------------
// Terminal3D
// ---------------------------------------------------------------------------

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum TerminalLineKind {
    Cmd,
    #[default]
    Out,
    Ok,
    Err,
    Dim,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TerminalLine {
    pub text: String,
    /// `None` preserves TS default normalization (line 0 -> `Cmd`, subsequent -> `Out`).
    pub kind: Option<TerminalLineKind>,
}

impl TerminalLine {
    pub fn new(text: impl Into<String>, kind: TerminalLineKind) -> Self {
        Self {
            text: text.into(),
            kind: Some(kind),
        }
    }

    pub fn cmd(text: impl Into<String>) -> Self {
        Self::new(text, TerminalLineKind::Cmd)
    }

    pub fn out(text: impl Into<String>) -> Self {
        Self::new(text, TerminalLineKind::Out)
    }

    pub fn ok(text: impl Into<String>) -> Self {
        Self::new(text, TerminalLineKind::Ok)
    }

    pub fn err(text: impl Into<String>) -> Self {
        Self::new(text, TerminalLineKind::Err)
    }

    pub fn dim(text: impl Into<String>) -> Self {
        Self::new(text, TerminalLineKind::Dim)
    }
}

impl From<&str> for TerminalLine {
    fn from(s: &str) -> Self {
        Self {
            text: s.to_string(),
            kind: None,
        }
    }
}

impl From<String> for TerminalLine {
    fn from(text: String) -> Self {
        Self { text, kind: None }
    }
}

#[derive(Clone, Debug)]
struct TerminalConfig {
    lines: Vec<TerminalLine>,
    prompt: String,
    theme: CodeTheme,
    font_size: f32,
    line_height: f32,
    padding: f32,
    show_cursor: bool,
    radius: f32,
}

struct Terminal3DContent {
    progress: Prop<f64>,
    cfg: Arc<RwLock<TerminalConfig>>,
}

impl Terminal3DContent {
    fn normalized_lines(cfg: &TerminalConfig) -> Vec<(&str, TerminalLineKind)> {
        cfg.lines
            .iter()
            .enumerate()
            .map(|(i, l)| {
                let kind = l.kind.unwrap_or(if i == 0 {
                    TerminalLineKind::Cmd
                } else {
                    TerminalLineKind::Out
                });
                (l.text.as_str(), kind)
            })
            .collect()
    }

    fn total_chars(norm: &[(&str, TerminalLineKind)]) -> usize {
        if norm.is_empty() {
            return 0;
        }
        let sum: usize = norm.iter().map(|(t, _)| t.chars().count() + 1).sum();
        sum.saturating_sub(1)
    }

    fn is_cursor_visible(
        cfg: &TerminalConfig,
        t: f64,
        vis_chars: usize,
        total_chars: usize,
    ) -> bool {
        if !cfg.show_cursor {
            return false;
        }
        if vis_chars < total_chars {
            return true;
        }
        ((t.max(0.0) * 2.0).floor() as i64) % 2 == 0
    }
}

impl NodeContent for Terminal3DContent {
    fn kind_name(&self) -> &'static str {
        "terminal3d"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![Arc::new(self.progress.clone())]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        let cfg = self.cfg.read();
        let norm = Self::normalized_lines(&cfg);
        let total = Self::total_chars(&norm);
        let vis = (eval_f64(&self.progress, t, use_live).clamp(0.0, 1.0) * total as f64).round()
            as usize;
        let cursor_on = Self::is_cursor_visible(&cfg, t, vis, total);
        let w = eval_f64(&node.width, t, use_live).round() as i64;
        let h = eval_f64(&node.height, t, use_live).round() as i64;

        let mut key = fnv1a64_init();
        key = hash_str(key, "term");
        key = hash_i64(key, w);
        key = hash_i64(key, h);
        key = hash_usize(key, vis);
        key = hash_bool(key, cursor_on);
        key = hash_u8(key, cfg.theme as u8);
        key = hash_str(key, &cfg.prompt);
        key = hash_f32(key, cfg.font_size);
        key = hash_f32(key, cfg.radius);
        for (text, kind) in &norm {
            key = hash_u8(key, *kind as u8);
            key = hash_str(key, text);
        }
        Some(key)
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        let cfg = self.cfg.read();
        let is_dark = cfg.theme == CodeTheme::Dark;
        let bg = if is_dark {
            Color::from_hex("#18181B")
        } else {
            Color::from_hex("#FFFFFF")
        };
        let border = if is_dark {
            Color::rgba(255, 255, 255, 0.12)
        } else {
            Color::rgba(24, 24, 27, 0.12)
        };
        let prompt_color = if is_dark {
            Color::from_hex("#60A5FA")
        } else {
            Color::from_hex("#2563EB")
        };
        let line_color = |kind: TerminalLineKind| -> Color {
            if is_dark {
                match kind {
                    TerminalLineKind::Cmd => Color::from_hex("#F4F4F5"),
                    TerminalLineKind::Out => Color::from_hex("#D4D4D8"),
                    TerminalLineKind::Ok => Color::from_hex("#4ADE80"),
                    TerminalLineKind::Err => Color::from_hex("#F87171"),
                    TerminalLineKind::Dim => Color::from_hex("#71717A"),
                }
            } else {
                match kind {
                    TerminalLineKind::Cmd => Color::from_hex("#18181B"),
                    TerminalLineKind::Out => Color::from_hex("#3F3F46"),
                    TerminalLineKind::Ok => Color::from_hex("#15803D"),
                    TerminalLineKind::Err => Color::from_hex("#B91C1C"),
                    TerminalLineKind::Dim => Color::from_hex("#71717A"),
                }
            }
        };

        let norm = Self::normalized_lines(&cfg);
        let total = Self::total_chars(&norm);
        let vis = (eval_f64(&self.progress, t, use_live).clamp(0.0, 1.0) * total as f64).round()
            as usize;
        let w = canvas.width();
        let h = canvas.height();
        let line_step = cfg.font_size * cfg.line_height;
        let char_w = cfg.font_size * 0.6;
        let style = FontStyle::mono(cfg.font_size, 500);

        canvas.save();
        canvas.fill_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, cfg.radius, bg);
        canvas.clip_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, cfg.radius);

        let mut remaining = vis as isize;
        let mut caret_x = cfg.padding;
        let mut caret_y = cfg.padding;

        for (i, &(text, kind)) in norm.iter().enumerate() {
            if remaining <= 0 && i > 0 {
                break;
            }
            let y = cfg.padding + i as f32 * line_step;
            if y > h {
                break;
            }

            let mut x = cfg.padding;
            if kind == TerminalLineKind::Cmd && !cfg.prompt.is_empty() {
                let pw = canvas.draw_text(
                    &cfg.prompt,
                    x,
                    y,
                    &style,
                    prompt_color,
                    TextAlign::Left,
                    TextBaseline::Top,
                );
                x += if pw > 0.0 {
                    pw
                } else {
                    cfg.prompt.chars().count() as f32 * char_w
                };
            }

            let take = remaining.max(0) as usize;
            let slice = take_chars(text, take);
            let sw = canvas.draw_text(
                slice,
                x,
                y,
                &style,
                line_color(kind),
                TextAlign::Left,
                TextBaseline::Top,
            );
            caret_x = x + if sw > 0.0 || slice.is_empty() {
                sw
            } else {
                slice.chars().count() as f32 * char_w
            };
            caret_y = y;

            remaining -= text.chars().count() as isize + 1;
        }

        if Self::is_cursor_visible(&cfg, t, vis, total) {
            let cursor_col = if is_dark {
                Color::from_hex("#F4F4F5")
            } else {
                Color::from_hex("#18181B")
            };
            let cw = (cfg.font_size * 0.52).max(2.0);
            canvas.fill_rect(
                caret_x + 2.0,
                caret_y + 1.0,
                cw,
                cfg.font_size * 1.1,
                cursor_col,
            );
        }

        canvas.restore();
        canvas.stroke_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, cfg.radius, 1.0, border);
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Typed handle for a streaming 3D terminal card.
#[derive(Clone)]
pub struct Terminal3D {
    pub node: Node3D,
    pub progress: Prop<f64>,
    cfg: Arc<RwLock<TerminalConfig>>,
}

impl_node_builders!(Terminal3D);

impl Terminal3D {
    pub fn new(lines: impl IntoIterator<Item = impl Into<TerminalLine>>) -> Self {
        let progress = Prop::new(1.0);
        let cfg = Arc::new(RwLock::new(TerminalConfig {
            lines: lines.into_iter().map(Into::into).collect(),
            prompt: "$ ".to_string(),
            theme: CodeTheme::Dark,
            font_size: 14.0,
            line_height: 1.55,
            padding: 22.0,
            show_cursor: true,
            radius: 12.0,
        }));
        let content = Terminal3DContent {
            progress: progress.clone(),
            cfg: Arc::clone(&cfg),
        };
        let node = Node3D::new(content).size(760.0, 420.0).cast_shadow(true);
        Self {
            node,
            progress,
            cfg,
        }
    }

    pub fn prompt(self, prompt: impl Into<String>) -> Self {
        self.cfg.write().prompt = prompt.into();
        self
    }

    pub fn theme(self, theme: CodeTheme) -> Self {
        self.cfg.write().theme = theme;
        self
    }

    pub fn font_size(self, size: f32) -> Self {
        self.cfg.write().font_size = size.max(1.0);
        self
    }

    pub fn line_height(self, lh: f32) -> Self {
        self.cfg.write().line_height = lh.max(0.5);
        self
    }

    pub fn padding(self, padding: f32) -> Self {
        self.cfg.write().padding = padding.max(0.0);
        self
    }

    pub fn show_cursor(self, show: bool) -> Self {
        self.cfg.write().show_cursor = show;
        self
    }

    pub fn radius(self, radius: f32) -> Self {
        self.cfg.write().radius = radius.max(0.0);
        self
    }

    pub fn initial_progress(self, progress: f64) -> Self {
        self.progress.set_initial(progress);
        self
    }

    /// Animates `progress` from `0.0` to `1.0` to stream terminal lines.
    pub fn run(&self, tween: impl Into<Tween>) -> Action {
        self.progress.from_to(0.0, 1.0, tween)
    }

    /// Streams terminal lines using TypeScript defaults (`1.4s`, linear).
    pub fn run_default(&self) -> Action {
        self.run(Tween::dur(1.4).linear())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reactive::compile_act;

    #[test]
    fn tokenizes_ts_rust_wgsl_toml_and_diff() {
        let ts = tokenize_code_line("const stage: Stage = new Stage(); // ok", CodeLanguage::Ts);
        assert!(ts.iter().any(|t| t.text == "const" && t.kind == CodeTokenKind::Keyword));
        assert!(ts.iter().any(|t| t.text == "Stage" && t.kind == CodeTokenKind::Type));
        assert!(ts.iter().any(|t| t.kind == CodeTokenKind::Comment));

        let rs = tokenize_code_line("pub fn render<'a>(x: f32, v: Vec3) -> &'a str { \"hi\" }", CodeLanguage::Rust);
        assert!(rs.iter().any(|t| t.text == "pub" && t.kind == CodeTokenKind::Keyword));
        assert!(rs.iter().any(|t| t.text == "fn" && t.kind == CodeTokenKind::Keyword));
        assert!(rs.iter().any(|t| t.text == "'a" && t.kind == CodeTokenKind::Keyword));
        assert!(rs.iter().any(|t| t.text == "f32" && t.kind == CodeTokenKind::Type));
        assert!(rs.iter().any(|t| t.text == "Vec3" && t.kind == CodeTokenKind::Type));
        assert!(rs.iter().any(|t| t.text == "\"hi\"" && t.kind == CodeTokenKind::String));

        let wgsl = tokenize_code_line("@fragment fn main() -> vec4<f32> { return 1.0; }", CodeLanguage::Wgsl);
        assert!(wgsl.iter().any(|t| t.text == "@fragment" && t.kind == CodeTokenKind::Keyword));
        assert!(wgsl.iter().any(|t| t.text == "vec4" && t.kind == CodeTokenKind::Type));
        assert!(wgsl.iter().any(|t| t.text == "1.0" && t.kind == CodeTokenKind::Number));

        let toml = tokenize_code_line("[package] # meta", CodeLanguage::Toml);
        assert!(toml.iter().any(|t| t.text == "[package]" && t.kind == CodeTokenKind::Keyword));
        assert!(toml.iter().any(|t| t.kind == CodeTokenKind::Comment));

        assert_eq!(tokenize_code_line("+added", CodeLanguage::Diff)[0].kind, CodeTokenKind::DiffAdd);
        assert_eq!(tokenize_code_line("-removed", CodeLanguage::Diff)[0].kind, CodeTokenKind::DiffDel);
        assert_eq!(tokenize_code_line("@@ -1,2 +1,2 @@", CodeLanguage::Diff)[0].kind, CodeTokenKind::DiffHunk);
    }

    #[test]
    fn code_stream_and_terminal_render_and_stream() {
        let code = CodeStream::new("pub fn hi() -> u32 {\n    42\n}")
            .language(CodeLanguage::Rust)
            .theme(CodeTheme::Dark)
            .focus_lines(vec![1])
            .size(480.0, 200.0);

        compile_act(
            |a| {
                a.run(code.stream_default());
            },
            0.0,
        );
        code.progress.seek(0.5);
        let h_mid = code.content().dirty_hash(&code, 0.5, false).unwrap();
        let h_end = code.content().dirty_hash(&code, 1.6, false).unwrap();
        assert_ne!(h_mid, h_end);

        let mut c1 = Canvas2D::new(480.0, 200.0, 1.0);
        code.content().render_surface(&code, &mut c1, 1.6, false);
        let bright = c1
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[0] > 120 || p[1] > 120 || p[2] > 120)
            .count();
        assert!(bright > 50, "expected syntax-highlighted pixels, got {bright}");

        let term = Terminal3D::new(vec![
            TerminalLine::cmd("cargo test"),
            TerminalLine::ok("test result: ok."),
            TerminalLine::err("0 failed"),
        ])
        .size(420.0, 180.0);
        let mut c2 = Canvas2D::new(420.0, 180.0, 1.0);
        term.content().render_surface(&term, &mut c2, 0.0, false);
        let green = c2
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[1] > 150 && p[1] > p[0].saturating_add(40))
            .count();
        assert!(green > 10, "expected green ok text pixels, got {green}");
    }
}
