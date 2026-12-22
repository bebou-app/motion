import { clamp } from '../math.js';
import { Prop, type Action, type TweenOptions } from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';

export type CodeStreamLanguage = 'ts' | 'js' | 'wgsl' | 'toml' | 'diff' | 'plain';
export type CodeTheme = 'light' | 'dark';

export interface CodeStreamOptions extends Node3DOptions {
  code: string;
  language?: CodeStreamLanguage;
  theme?: CodeTheme;
  fontSize?: number;
  lineHeight?: number;
  padding?: number;
  lineNumbers?: boolean;
  progress?: number;
  visibleChars?: number;
  /** 1-based line numbers to keep at 100% opacity while dimming other lines to 0.35 */
  focusLines?: number[];
  showCursor?: boolean;
  radius?: number;
}

export type TerminalLineKind = 'cmd' | 'out' | 'ok' | 'err' | 'dim';

export type TerminalLine =
  | string
  | {
      text: string;
      kind?: TerminalLineKind;
    };

export interface Terminal3DOptions extends Node3DOptions {
  lines: TerminalLine[];
  prompt?: string;
  theme?: CodeTheme;
  fontSize?: number;
  lineHeight?: number;
  padding?: number;
  progress?: number;
  showCursor?: boolean;
  radius?: number;
}

const MONO_FONT_STACK = 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace';

interface Token {
  text: string;
  kind: 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'type' | 'diffAdd' | 'diffDel' | 'diffHunk';
}

const TS_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default', 'delete',
  'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'if',
  'implements', 'import', 'in', 'instanceof', 'interface', 'let', 'new', 'null', 'of', 'override',
  'private', 'protected', 'public', 'readonly', 'return', 'static', 'super', 'switch', 'this',
  'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'var', 'void', 'while', 'yield',
]);

const WGSL_KEYWORDS = new Set([
  'alias', 'break', 'case', 'const', 'continue', 'default', 'discard', 'else', 'enable', 'false',
  'fn', 'for', 'if', 'let', 'loop', 'override', 'return', 'struct', 'switch', 'true', 'var', 'while',
]);

const WGSL_TYPES = new Set([
  'bool', 'f16', 'f32', 'i32', 'u32', 'vec2', 'vec3', 'vec4', 'mat2x2', 'mat3x3', 'mat4x4',
  'array', 'sampler', 'texture_2d', 'texture_storage_2d',
]);

function fnv1a32(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = clamp(r, 0, Math.min(w, h) * 0.5);
  ctx.beginPath();
  if (rad <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function tokenizeCodeLine(line: string, language: CodeStreamLanguage): Token[] {
  if (language === 'plain' || line.length === 0) {
    return [{ text: line, kind: 'plain' }];
  }
  if (language === 'diff') {
    if (line.startsWith('@@')) return [{ text: line, kind: 'diffHunk' }];
    if (line.startsWith('+')) return [{ text: line, kind: 'diffAdd' }];
    if (line.startsWith('-')) return [{ text: line, kind: 'diffDel' }];
    return [{ text: line, kind: 'plain' }];
  }

  const tokens: Token[] = [];
  const len = line.length;
  let i = 0;

  while (i < len) {
    const ch = line[i];

    // Comments
    if ((language === 'toml' && ch === '#') || (language !== 'toml' && ch === '/' && line[i + 1] === '/')) {
      tokens.push({ text: line.slice(i), kind: 'comment' });
      break;
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      tokens.push({ text: line.slice(i, j), kind: 'string' });
      i = j;
      continue;
    }

    // TOML section headers [section]
    if (language === 'toml' && ch === '[') {
      const close = line.indexOf(']', i);
      if (close !== -1) {
        tokens.push({ text: line.slice(i, close + 1), kind: 'keyword' });
        i = close + 1;
        continue;
      }
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < len && /[0-9a-fA-FxX._]/.test(line[j])) j++;
      tokens.push({ text: line.slice(i, j), kind: 'number' });
      i = j;
      continue;
    }

    // Identifiers / keywords / types
    if (/[A-Za-z_$@]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_$]/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (language === 'wgsl') {
        if (ch === '@' || WGSL_KEYWORDS.has(word)) {
          tokens.push({ text: word, kind: 'keyword' });
        } else if (WGSL_TYPES.has(word) || /^[A-Z]/.test(word)) {
          tokens.push({ text: word, kind: 'type' });
        } else {
          tokens.push({ text: word, kind: 'plain' });
        }
      } else if (language === 'toml') {
        if (word === 'true' || word === 'false') {
          tokens.push({ text: word, kind: 'keyword' });
        } else {
          tokens.push({ text: word, kind: 'plain' });
        }
      } else {
        if (TS_KEYWORDS.has(word)) {
          tokens.push({ text: word, kind: 'keyword' });
        } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) {
          tokens.push({ text: word, kind: 'type' });
        } else {
          tokens.push({ text: word, kind: 'plain' });
        }
      }
      i = j;
      continue;
    }

    // Punctuation / whitespace batch
    let j = i + 1;
    while (j < len && !/[A-Za-z0-9_$@"'`/#\[]/.test(line[j])) j++;
    tokens.push({ text: line.slice(i, j), kind: 'plain' });
    i = j;
  }

  return tokens;
}

function getCodePalette(theme: CodeTheme) {
  if (theme === 'dark') {
    return {
      bg: '#18181B',
      border: 'rgba(255, 255, 255, 0.12)',
      plain: '#F4F4F5',
      lineNum: '#71717A',
      keyword: '#C084FC',
      string: '#34D399',
      comment: '#71717A',
      number: '#FBBF24',
      type: '#60A5FA',
      diffAdd: '#4ADE80',
      diffAddBg: 'rgba(34, 197, 94, 0.16)',
      diffDel: '#F87171',
      diffDelBg: 'rgba(239, 68, 68, 0.16)',
      diffHunk: '#60A5FA',
      cursor: '#F4F4F5',
    };
  }
  return {
    bg: '#FFFFFF',
    border: 'rgba(24, 24, 27, 0.12)',
    plain: '#18181B',
    lineNum: '#A1A1AA',
    keyword: '#7C3AED',
    string: '#059669',
    comment: '#71717A',
    number: '#D97706',
    type: '#2563EB',
    diffAdd: '#15803D',
    diffAddBg: 'rgba(34, 197, 94, 0.14)',
    diffDel: '#B91C1C',
    diffDelBg: 'rgba(239, 68, 68, 0.13)',
    diffHunk: '#2563EB',
    cursor: '#18181B',
  };
}

/**
 * Syntax-highlighted streaming code block with diff support, line focus dimming,
 * blinking caret, and GPU dirty-hash stability between cursor blink phases.
 */
export class CodeStream extends Node3D {
  public override readonly type = 'codeStream';

  public code: string;
  public language: CodeStreamLanguage;
  public theme: CodeTheme;
  public fontSize: number;
  public lineHeight: number;
  public padding: number;
  public lineNumbers: boolean;
  public readonly progress: Prop<number>;
  public readonly visibleChars: Prop<number>;
  public focusLines?: number[];
  public showCursor: boolean;
  public radius: number;

  constructor(opts: CodeStreamOptions) {
    super({
      ...opts,
      width: opts.width ?? 840,
      height: opts.height ?? 520,
      castShadow: opts.castShadow ?? true,
    });
    this.code = opts.code;
    this.language = opts.language ?? 'ts';
    this.theme = opts.theme ?? 'light';
    this.fontSize = opts.fontSize ?? 15;
    this.lineHeight = opts.lineHeight ?? 1.55;
    this.padding = opts.padding ?? 24;
    this.lineNumbers = opts.lineNumbers ?? true;
    this.progress = new Prop<number>(opts.progress ?? 1, 'number');
    this.visibleChars = new Prop<number>(opts.visibleChars ?? -1, 'number');
    this.focusLines = opts.focusLines;
    this.showCursor = opts.showCursor ?? true;
    this.radius = Math.max(0, opts.radius ?? 12);
  }

  /** Animates `progress` from `0` to `1` to type out the code block. */
  stream(opts: TweenOptions = {}): Action {
    return this.progress.fromTo(0, 1, {
      duration: 1.6,
      ease: 'linear',
      ...opts,
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.progress, this.visibleChars];
  }

  getVisibleCharCount(t: number): number {
    const vc = this.visibleChars.at(t);
    if (vc >= 0) {
      return clamp(Math.floor(vc), 0, this.code.length);
    }
    return Math.round(clamp(this.progress.at(t), 0, 1) * this.code.length);
  }

  private isCursorVisibleAt(t: number, visChars: number): boolean {
    if (!this.showCursor) return false;
    if (visChars < this.code.length) return true;
    return Math.floor(Math.max(0, t) * 2) % 2 === 0;
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const visChars = this.getVisibleCharCount(t);
    const cursorOn = this.isCursorVisibleAt(t, visChars) ? 1 : 0;
    const focusKey = this.focusLines?.join(',') ?? '';
    return `code:${w}x${h}:${visChars}:${cursorOn}:${this.theme}:${this.language}:${this.fontSize}:${this.lineHeight}:${this.padding}:${this.lineNumbers ? 1 : 0}:${this.radius}:${focusKey}:${fnv1a32(this.code)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const pal = getCodePalette(this.theme);
    const visChars = this.getVisibleCharCount(t);
    const visibleCode = this.code.slice(0, visChars);
    const lines = visibleCode.split('\n');
    const allLineCount = this.code.split('\n').length;
    const lineStep = this.fontSize * this.lineHeight;
    const focusSet = this.focusLines && this.focusLines.length > 0 ? new Set(this.focusLines) : null;

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, this.radius);
    ctx.fillStyle = pal.bg;
    ctx.fill();
    ctx.clip();

    ctx.font = `500 ${this.fontSize}px ${MONO_FONT_STACK}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';

    const gutterDigits = String(Math.max(1, allLineCount)).length;
    const charW = this.fontSize * 0.6;
    const gutterW = this.lineNumbers ? gutterDigits * charW + 22 : 0;
    const codeStartX = this.padding + gutterW;

    let caretX = codeStartX;
    let caretY = this.padding;

    for (let idx = 0; idx < lines.length; idx++) {
      const lineText = lines[idx];
      const y = this.padding + idx * lineStep;
      if (y > h) break;

      const lineNo = idx + 1;
      const lineAlpha = focusSet && !focusSet.has(lineNo) ? 0.35 : 1;

      ctx.save();
      ctx.globalAlpha = lineAlpha;

      if (this.language === 'diff') {
        if (lineText.startsWith('+')) {
          ctx.fillStyle = pal.diffAddBg;
          ctx.fillRect(0, y - 2, w, lineStep);
        } else if (lineText.startsWith('-')) {
          ctx.fillStyle = pal.diffDelBg;
          ctx.fillRect(0, y - 2, w, lineStep);
        }
      }

      if (this.lineNumbers) {
        ctx.fillStyle = pal.lineNum;
        ctx.textAlign = 'right';
        ctx.fillText(String(lineNo), this.padding + gutterDigits * charW, y);
        ctx.textAlign = 'left';
      }

      const tokens = tokenizeCodeLine(lineText, this.language);
      let x = codeStartX;
      for (const tok of tokens) {
        ctx.fillStyle = pal[tok.kind];
        ctx.fillText(tok.text, x, y);
        const measured = typeof ctx.measureText === 'function' ? ctx.measureText(tok.text).width : tok.text.length * charW;
        x += measured;
      }

      if (idx === lines.length - 1) {
        caretX = x;
        caretY = y;
      }

      ctx.restore();
    }

    if (this.isCursorVisibleAt(t, visChars)) {
      ctx.fillStyle = pal.cursor;
      ctx.fillRect(caretX + 1, caretY + 1, Math.max(2, this.fontSize * 0.14), this.fontSize * 1.12);
    }

    ctx.restore();

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, this.radius);
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
}

interface NormalizedTerminalLine {
  text: string;
  kind: TerminalLineKind;
}

/**
 * Streaming 3D terminal block with typed prompt/output/ok/err/dim lines,
 * reactive `progress`, and GPU dirty-hash caching.
 */
export class Terminal3D extends Node3D {
  public override readonly type = 'terminal3d';

  public lines: TerminalLine[];
  public prompt: string;
  public theme: CodeTheme;
  public fontSize: number;
  public lineHeight: number;
  public padding: number;
  public readonly progress: Prop<number>;
  public showCursor: boolean;
  public radius: number;

  constructor(opts: Terminal3DOptions) {
    super({
      ...opts,
      width: opts.width ?? 760,
      height: opts.height ?? 420,
      castShadow: opts.castShadow ?? true,
    });
    this.lines = opts.lines;
    this.prompt = opts.prompt ?? '$ ';
    this.theme = opts.theme ?? 'dark';
    this.fontSize = opts.fontSize ?? 14;
    this.lineHeight = opts.lineHeight ?? 1.55;
    this.padding = opts.padding ?? 22;
    this.progress = new Prop<number>(opts.progress ?? 1, 'number');
    this.showCursor = opts.showCursor ?? true;
    this.radius = Math.max(0, opts.radius ?? 12);
  }

  /** Animates `progress` from `0` to `1` to stream terminal lines. */
  run(opts: TweenOptions = {}): Action {
    return this.progress.fromTo(0, 1, {
      duration: 1.4,
      ease: 'linear',
      ...opts,
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.progress];
  }

  private normalizedLines(): NormalizedTerminalLine[] {
    return this.lines.map((line, i) =>
      typeof line === 'string'
        ? { text: line, kind: i === 0 ? 'cmd' : 'out' }
        : { text: line.text, kind: line.kind ?? 'out' }
    );
  }

  private getTotalChars(norm: NormalizedTerminalLine[]): number {
    let total = 0;
    for (const l of norm) {
      total += l.text.length + 1;
    }
    return Math.max(0, total - (norm.length > 0 ? 1 : 0));
  }

  private isCursorVisibleAt(t: number, visChars: number, totalChars: number): boolean {
    if (!this.showCursor) return false;
    if (visChars < totalChars) return true;
    return Math.floor(Math.max(0, t) * 2) % 2 === 0;
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const norm = this.normalizedLines();
    const totalChars = this.getTotalChars(norm);
    const visChars = Math.round(clamp(this.progress.at(t), 0, 1) * totalChars);
    const cursorOn = this.isCursorVisibleAt(t, visChars, totalChars) ? 1 : 0;
    const contentKey = fnv1a32(norm.map((l) => `${l.kind}:${l.text}`).join('\n'));
    return `term:${w}x${h}:${visChars}:${cursorOn}:${this.theme}:${this.prompt}:${this.fontSize}:${this.radius}:${contentKey}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const isDark = this.theme === 'dark';
    const bg = isDark ? '#18181B' : '#FFFFFF';
    const border = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(24, 24, 27, 0.12)';
    const colors: Record<TerminalLineKind, string> = isDark
      ? {
          cmd: '#F4F4F5',
          out: '#D4D4D8',
          ok: '#4ADE80',
          err: '#F87171',
          dim: '#71717A',
        }
      : {
          cmd: '#18181B',
          out: '#3F3F46',
          ok: '#15803D',
          err: '#B91C1C',
          dim: '#71717A',
        };
    const promptColor = isDark ? '#60A5FA' : '#2563EB';

    const norm = this.normalizedLines();
    const totalChars = this.getTotalChars(norm);
    const visChars = Math.round(clamp(this.progress.at(t), 0, 1) * totalChars);
    const lineStep = this.fontSize * this.lineHeight;
    const charW = this.fontSize * 0.6;

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, this.radius);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.clip();

    ctx.font = `500 ${this.fontSize}px ${MONO_FONT_STACK}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';

    let remaining = visChars;
    let caretX = this.padding;
    let caretY = this.padding;

    for (let i = 0; i < norm.length; i++) {
      if (remaining <= 0 && i > 0) break;
      const line = norm[i];
      const y = this.padding + i * lineStep;
      if (y > h) break;

      let x = this.padding;
      if (line.kind === 'cmd' && this.prompt) {
        ctx.fillStyle = promptColor;
        ctx.fillText(this.prompt, x, y);
        const pw = typeof ctx.measureText === 'function' ? ctx.measureText(this.prompt).width : this.prompt.length * charW;
        x += pw;
      }

      const slice = line.text.slice(0, Math.max(0, remaining));
      ctx.fillStyle = colors[line.kind];
      ctx.fillText(slice, x, y);
      const sw = typeof ctx.measureText === 'function' ? ctx.measureText(slice).width : slice.length * charW;
      caretX = x + sw;
      caretY = y;

      remaining -= line.text.length + 1;
    }

    if (this.isCursorVisibleAt(t, visChars, totalChars)) {
      ctx.fillStyle = isDark ? '#F4F4F5' : '#18181B';
      ctx.fillRect(caretX + 2, caretY + 1, Math.max(2, this.fontSize * 0.52), this.fontSize * 1.1);
    }

    ctx.restore();

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, this.radius);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
}
