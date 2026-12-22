/**
 * Zero-dependency, sub-15ms live TypeScript scene compiler for Bebou Motion v2.
 *
 * Strips TypeScript syntax in a single linear scanner pass without corrupting
 * string literals, template literals, regex literals, or comments, and evaluates
 * the resulting JavaScript with the full `bebou-motion` runtime injected in scope.
 */

import * as beatsMod from './beats.js';
import * as blocksMod from './blocks/index.js';
import * as camera3dMod from './camera3d.js';
import * as gpuStage3dMod from './gpuStage3d.js';
import * as looksMod from './looks/index.js';
import * as mathMod from './math.js';
import * as nodesMod from './nodes/index.js';
import * as primitivesMod from './primitives.js';
import * as reactiveMod from './reactive.js';
import * as soundtrackMod from './soundtrack.js';
import * as stageMod from './stage.js';
import * as timelineMod from './timeline.js';
import * as webgpuMod from './webgpu.js';
import type { Stage } from './stage.js';

export type LiveSceneFn = (stage: Stage) => Record<string, unknown> | void;

export interface CompileLiveSceneSuccess {
  ok: true;
  sceneFn: LiveSceneFn;
  elapsedMs: number;
  strippedJs: string;
}

export interface CompileLiveSceneFailure {
  ok: false;
  error: string;
  line?: number;
  elapsedMs: number;
}

export type CompileLiveSceneResult = CompileLiveSceneSuccess | CompileLiveSceneFailure;

type TokenKind =
  | 'ident'
  | 'number'
  | 'string'
  | 'template'
  | 'regex'
  | 'punct'
  | 'comment'
  | 'ws'
  | 'eof';

interface Token {
  kind: TokenKind;
  text: string;
  start: number;
  end: number;
}

const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'typeof',
  'void',
  'delete',
  'in',
  'instanceof',
  'of',
  'new',
  'yield',
  'await',
  'else',
  'do',
]);

const REGEX_PREV_PUNCT = new Set([
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '?',
  '!',
  '=',
  '==',
  '===',
  '!=',
  '!==',
  '+',
  '-',
  '*',
  '/',
  '%',
  '**',
  '&',
  '&&',
  '|',
  '||',
  '^',
  '~',
  '<',
  '<=',
  '>',
  '>=',
  '<<',
  '>>',
  '>>>',
  '+=',
  '-=',
  '*=',
  '/=',
  '=>',
  '??',
  '...',
]);

const TWO_CHAR_PUNCT = new Set([
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '**',
  '<<',
  '>>',
  '?.',
  '&=',
  '|=',
  '^=',
]);

const THREE_CHAR_PUNCT = new Set(['===', '!==', '...', '>>>', '<<=', '>>=', '**=', '&&=', '||=', '??=']);

function isIdentStart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    c === 95 ||
    c === 36 ||
    c > 127
  );
}

function isIdentPart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return isIdentStart(ch) || (c >= 48 && c <= 57);
}

function preserveNewlines(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') out += '\n';
  }
  return out;
}

/**
 * Tokenizes source code into flat tokens while keeping strings, comments,
 * regex literals, and template literal text chunks intact.
 */
function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  const len = src.length;
  let i = 0;
  let prevSig: Token | null = null;
  // Stack tracking brace depth inside template `${ ... }` expressions
  const templateBraceStack: number[] = [];

  const pushSig = (tok: Token) => {
    tokens.push(tok);
    prevSig = tok;
  };
  const getPrevSig = (): Token | null => prevSig;

  while (i < len) {
    const ch = src[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      const start = i;
      i++;
      while (i < len && (src[i] === ' ' || src[i] === '\t' || src[i] === '\r' || src[i] === '\n')) {
        i++;
      }
      tokens.push({ kind: 'ws', text: src.slice(start, i), start, end: i });
      continue;
    }

    // Line comment
    if (ch === '/' && src[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < len && src[i] !== '\n') i++;
      tokens.push({ kind: 'comment', text: src.slice(start, i), start, end: i });
      continue;
    }

    // Block comment
    if (ch === '/' && src[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++;
      if (i < len) i += 2;
      tokens.push({ kind: 'comment', text: src.slice(start, i), start, end: i });
      continue;
    }

    // String literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i++;
      while (i < len && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < len) {
          i += 2;
        } else {
          i++;
        }
      }
      if (i < len) i++;
      pushSig({ kind: 'string', text: src.slice(start, i), start, end: i });
      continue;
    }

    // Template literal start (`...` or `...${)
    if (ch === '`') {
      const start = i;
      i++;
      while (i < len) {
        if (src[i] === '\\' && i + 1 < len) {
          i += 2;
        } else if (src[i] === '`') {
          i++;
          break;
        } else if (src[i] === '$' && src[i + 1] === '{') {
          i += 2;
          templateBraceStack.push(0);
          break;
        } else {
          i++;
        }
      }
      pushSig({ kind: 'template', text: src.slice(start, i), start, end: i });
      continue;
    }

    // Resume template literal after closing `}` of `${ ... }`
    if (ch === '}' && templateBraceStack.length > 0 && templateBraceStack[templateBraceStack.length - 1] === 0) {
      templateBraceStack.pop();
      const start = i;
      i++;
      while (i < len) {
        if (src[i] === '\\' && i + 1 < len) {
          i += 2;
        } else if (src[i] === '`') {
          i++;
          break;
        } else if (src[i] === '$' && src[i + 1] === '{') {
          i += 2;
          templateBraceStack.push(0);
          break;
        } else {
          i++;
        }
      }
      pushSig({ kind: 'template', text: src.slice(start, i), start, end: i });
      continue;
    }

    // Track nested `{` / `}` inside template `${ ... }`
    if (ch === '{' && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1]++;
    } else if (ch === '}' && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1]--;
    }

    // Regex literal heuristic
    const prev = getPrevSig();
    if (
      ch === '/' &&
      (!prev ||
        (prev.kind === 'ident' && REGEX_PREV_KEYWORDS.has(prev.text)) ||
        (prev.kind === 'punct' && REGEX_PREV_PUNCT.has(prev.text)) ||
        (prev.kind === 'template' && prev.text.endsWith('${')))
    ) {
      const start = i;
      i++;
      let inClass = false;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) {
          i += 2;
        } else if (c === '[') {
          inClass = true;
          i++;
        } else if (c === ']') {
          inClass = false;
          i++;
        } else if (c === '/' && !inClass) {
          i++;
          while (i < len && isIdentPart(src[i])) i++;
          break;
        } else if (c === '\n') {
          break;
        } else {
          i++;
        }
      }
      pushSig({ kind: 'regex', text: src.slice(start, i), start, end: i });
      continue;
    }

    // Number literal
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < len && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      const start = i;
      i++;
      while (i < len && (isIdentPart(src[i]) || src[i] === '.')) {
        if ((src[i] === 'e' || src[i] === 'E') && (src[i + 1] === '+' || src[i + 1] === '-')) {
          i += 2;
        } else {
          i++;
        }
      }
      pushSig({ kind: 'number', text: src.slice(start, i), start, end: i });
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(src[i])) i++;
      pushSig({ kind: 'ident', text: src.slice(start, i), start, end: i });
      continue;
    }

    // Punctuation
    const three = src.slice(i, i + 3);
    if (THREE_CHAR_PUNCT.has(three)) {
      pushSig({ kind: 'punct', text: three, start: i, end: i + 3 });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR_PUNCT.has(two)) {
      pushSig({ kind: 'punct', text: two, start: i, end: i + 2 });
      i += 2;
      continue;
    }
    pushSig({ kind: 'punct', text: ch, start: i, end: i + 1 });
    i++;
  }

  tokens.push({ kind: 'eof', text: '', start: len, end: len });
  return tokens;
}

const INVALID_GENERIC_ARG_TOKENS = new Set([
  ';',
  '&&',
  '||',
  '===',
  '!==',
  '==',
  '!=',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '=',
]);

const AS_DISALLOWED_PREV = new Set(['.', 'const', 'let', 'var', 'function', 'class', 'import', 'export']);
const AS_DISALLOWED_NEXT = new Set([':', '=', ',', ';', ')', ']', '}']);

const TYPE_CONTINUATION_TAIL = new Set(['|', '&', '=', ',', '(', '{', '[', '<', '=>', '?', ':', 'extends', 'infer', 'keyof', 'typeof', 'readonly']);

/**
 * Strips TypeScript syntax from `source` in `<5 ms` without external dependencies.
 * Preserves strings, template literals, regex literals, comments, and line numbers.
 * Transforms `export default ...` into `return ...` so the output executes as a module body.
 */
export function stripTypeScript(source: string): string {
  const tokens = tokenize(source);
  const n = tokens.length;
  // Build index of significant (non-ws, non-comment) tokens for fast lookahead
  const sigIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    const k = tokens[i].kind;
    if (k !== 'ws' && k !== 'comment') {
      sigIndices.push(i);
    }
  }
  const sigCount = sigIndices.length;

  // Map raw token index -> position in sigIndices (or -1)
  const rawToSig = new Int32Array(n).fill(-1);
  for (let s = 0; s < sigCount; s++) {
    rawToSig[sigIndices[s]] = s;
  }

  // Track edits as ranges `[startRawIdx, endRawIdx)` -> replacement string
  // Using an array of output pieces indexed by raw token index for O(N) assembly
  const keep = new Uint8Array(n).fill(1);
  const replace = new Map<number, string>();

  const dropRange = (startRaw: number, endRawExclusive: number, preserveNl = true) => {
    for (let r = startRaw; r < endRawExclusive; r++) {
      keep[r] = 0;
      if (preserveNl && tokens[r].text.includes('\n')) {
        replace.set(r, preserveNewlines(tokens[r].text));
      }
    }
  };

  const tokAtSig = (s: number): Token => tokens[sigIndices[Math.min(Math.max(s, 0), sigCount - 1)]];

  const hasNewlineBetween = (sigA: number, sigB: number): boolean => {
    if (sigA < 0 || sigB >= sigCount) return false;
    const rawA = sigIndices[sigA];
    const rawB = sigIndices[sigB];
    for (let r = rawA + 1; r < rawB; r++) {
      if (tokens[r].text.includes('\n')) return true;
    }
    return false;
  };

  /** Finds matching closing delimiter for `(`, `[`, `{` starting at `openSig`. Returns -1 if unmatched. */
  const findMatchingBracket = (openSig: number, openCh: string, closeCh: string): number => {
    let depth = 0;
    for (let s = openSig; s < sigCount; s++) {
      const t = tokAtSig(s);
      if (t.kind === 'eof') return -1;
      if (t.kind === 'punct') {
        if (t.text === openCh) depth++;
        else if (t.text === closeCh) {
          depth--;
          if (depth === 0) return s;
        }
      }
    }
    return -1;
  };

  /**
   * Attempts to match a balanced generic `<...>` starting at `openSig`.
   * Returns closing `>` sig index or -1 if it does not look like a TS type parameter/argument list.
   */
  const matchAngleTypeList = (openSig: number, allowEquals = false): number => {
    if (tokAtSig(openSig).text !== '<') return -1;
    let angleDepth = 0;
    let parenDepth = 0;
    let braceDepth = 0;
    let bracketDepth = 0;

    for (let s = openSig; s < sigCount; s++) {
      const t = tokAtSig(s);
      if (t.kind === 'eof') return -1;
      if (t.kind === 'punct') {
        if (t.text === '(') parenDepth++;
        else if (t.text === ')') {
          if (parenDepth === 0) return -1;
          parenDepth--;
        } else if (t.text === '{') braceDepth++;
        else if (t.text === '}') {
          if (braceDepth === 0) return -1;
          braceDepth--;
        } else if (t.text === '[') bracketDepth++;
        else if (t.text === ']') {
          if (bracketDepth === 0) return -1;
          bracketDepth--;
        } else if (parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
          if (t.text === '<') {
            angleDepth++;
          } else if (t.text === '>') {
            angleDepth--;
            if (angleDepth === 0) return s;
          } else if (t.text === '>>') {
            angleDepth -= 2;
            if (angleDepth <= 0) return s;
          } else if (t.text === '>>>') {
            angleDepth -= 3;
            if (angleDepth <= 0) return s;
          } else if (
            (INVALID_GENERIC_ARG_TOKENS.has(t.text) ||
              t.text === '?' ||
              t.text === ':' ||
              t.text === '+' ||
              t.text === '-' ||
              t.text === '*' ||
              t.text === '/' ||
              t.text === '%' ||
              t.text === '!' ||
              t.text === '&&' ||
              t.text === '||' ||
              t.text === '??' ||
              t.text === '==' ||
              t.text === '!=' ||
              t.text === '===' ||
              t.text === '!==' ||
              t.text === '<=' ||
              t.text === '>=') &&
            !(allowEquals && t.text === '=')
          ) {
            return -1;
          }
        }
      }
    }
    return -1;
  };

  /**
   * Advances across a TypeScript type expression starting at `startSig`, stopping before any
   * token in `stopPuncts` at nesting depth 0 (or at a newline when `stopOnNewline` is true
   * and the type expression is complete). Returns the sig index of the stopping token.
   */
  const scanTypeExpression = (
    startSig: number,
    stopPuncts: Set<string>,
    stopOnNewline = false
  ): number => {
    let paren = 0;
    let brace = 0;
    let bracket = 0;
    let angle = 0;
    let s = startSig;

    while (s < sigCount) {
      const t = tokAtSig(s);
      if (t.kind === 'eof') break;

      const atTop = paren === 0 && brace === 0 && bracket === 0 && angle === 0;

      if (atTop && s > startSig && stopOnNewline && hasNewlineBetween(s - 1, s)) {
        const prev = tokAtSig(s - 1);
        const continues =
          TYPE_CONTINUATION_TAIL.has(prev.text) ||
          t.text === '|' ||
          t.text === '&' ||
          t.text === '?' ||
          t.text === ':' ||
          t.text === '[' ||
          t.text === '<';
        if (!continues) {
          break;
        }
      }

      if (atTop && t.kind === 'template' && t.text.startsWith('}')) {
        break;
      }
      if (atTop && t.kind === 'punct' && stopPuncts.has(t.text)) {
        // Allow `as Array<number>` when `<` is tightly attached to a type identifier,
        // while still stopping at relational `<` in `x as number < 10`.
        const isAttachedGenericOpen =
          t.text === '<' &&
          s > startSig &&
          tokAtSig(s - 1).kind === 'ident' &&
          tokens[sigIndices[s - 1]].end === t.start;
        if (!isAttachedGenericOpen) {
          break;
        }
      }
      if (atTop && t.kind === 'ident' && (t.text === 'in' || t.text === 'of')) {
        break;
      }

      if (t.kind === 'punct') {
        if (t.text === '(') paren++;
        else if (t.text === ')') {
          if (paren === 0) break;
          paren--;
        } else if (t.text === '{') brace++;
        else if (t.text === '}') {
          if (brace === 0) break;
          brace--;
        } else if (t.text === '[') bracket++;
        else if (t.text === ']') {
          if (bracket === 0) break;
          bracket--;
        } else if (t.text === '<') {
          angle++;
        } else if (t.text === '>') {
          if (angle > 0) angle--;
        } else if (t.text === '>>') {
          angle = Math.max(0, angle - 2);
        } else if (t.text === '>>>') {
          angle = Math.max(0, angle - 3);
        }
      }

      s++;
    }

    return s;
  };

  /**
   * Checks whether `(` at `openSig` is an arrow function parameter list:
   * `(...) =>` or `(...): ReturnType =>`.
   */
  const isArrowParamList = (openSig: number): boolean => {
    const closeSig = findMatchingBracket(openSig, '(', ')');
    if (closeSig === -1) return false;
    const afterClose = tokAtSig(closeSig + 1);
    if (afterClose.text === '=>') return true;
    if (afterClose.text === ':') {
      // Never mistake ternary true-branch `cond ? (1) : (b) => b` for an arrow return type
      if (openSig > 0 && tokAtSig(openSig - 1).text === '?') return false;
      const endType = scanTypeExpression(closeSig + 2, new Set(['=>', ';', '{', ')', ']', '}']));
      return tokAtSig(endType).text === '=>';
    }
    return false;
  };

  /** Strips type annotations inside a parameter list `( ... )` and optional `: ReturnType` after `)`. */
  const stripFunctionParamsAndReturn = (openParenSig: number, isArrow: boolean): number => {
    const closeParenSig = findMatchingBracket(openParenSig, '(', ')');
    if (closeParenSig === -1) return openParenSig + 1;

    // Walk parameters at depth 0 inside ( ... )
    let p = openParenSig + 1;
    let expectingParam = true;
    while (p < closeParenSig) {
      const pt = tokAtSig(p);
      if (expectingParam) {
        // Optional `...` rest spread or constructor access modifiers
        if (pt.text === '...') {
          p++;
          continue;
        }
        if (
          pt.kind === 'ident' &&
          (pt.text === 'public' ||
            pt.text === 'private' ||
            pt.text === 'protected' ||
            pt.text === 'readonly')
        ) {
          const next = tokAtSig(p + 1);
          if (next.kind === 'ident') {
            dropRange(sigIndices[p], sigIndices[p + 1]);
            p++;
            continue;
          }
        }
        // Skip binding name or destructuring pattern
        if (pt.kind === 'ident') {
          p++;
        } else if (pt.text === '{') {
          const endObj = findMatchingBracket(p, '{', '}');
          if (endObj === -1 || endObj > closeParenSig) break;
          p = endObj + 1;
        } else if (pt.text === '[') {
          const endArr = findMatchingBracket(p, '[', ']');
          if (endArr === -1 || endArr > closeParenSig) break;
          p = endArr + 1;
        } else {
          p++;
          continue;
        }

        // Optional `?` on optional parameter
        let annoStartSig = p;
        if (p < closeParenSig && tokAtSig(p).text === '?') {
          p++;
        }
        // `: Type` annotation
        if (p < closeParenSig && tokAtSig(p).text === ':') {
          const endTypeSig = scanTypeExpression(p + 1, new Set([',', '=', ')']));
          dropRange(sigIndices[annoStartSig], sigIndices[endTypeSig]);
          p = endTypeSig;
        } else if (annoStartSig < p) {
          // Optional `?` without `: Type`
          dropRange(sigIndices[annoStartSig], sigIndices[p]);
        }
        expectingParam = false;
      } else {
        // Inside default value expression `= ...` until `,` at depth 0
        if (pt.text === ',') {
          expectingParam = true;
          p++;
        } else if (pt.text === '(') {
          const c = findMatchingBracket(p, '(', ')');
          p = c === -1 ? closeParenSig : c + 1;
        } else if (pt.text === '{') {
          const c = findMatchingBracket(p, '{', '}');
          p = c === -1 ? closeParenSig : c + 1;
        } else if (pt.text === '[') {
          const c = findMatchingBracket(p, '[', ']');
          p = c === -1 ? closeParenSig : c + 1;
        } else {
          p++;
        }
      }
    }

    // Optional `: ReturnType` right after `)`
    const afterClose = closeParenSig + 1;
    if (tokAtSig(afterClose).text === ':') {
      const stopSet = isArrow ? new Set(['=>']) : new Set(['{', ';']);
      const endRetSig = scanTypeExpression(afterClose + 1, stopSet);
      const stopTok = tokAtSig(endRetSig);
      if ((isArrow && stopTok.text === '=>') || (!isArrow && (stopTok.text === '{' || stopTok.text === ';'))) {
        dropRange(sigIndices[afterClose], sigIndices[endRetSig]);
        return endRetSig;
      }
    }

    return closeParenSig + 1;
  };

  // Main pass across significant tokens
  let atStatementStart = true;

  for (let s = 0; s < sigCount; s++) {
    const rawIdx = sigIndices[s];
    if (!keep[rawIdx]) continue;
    const tok = tokens[rawIdx];
    if (tok.kind === 'eof') break;

    const prevSigTok = s > 0 ? tokAtSig(s - 1) : null;

    // 1. `import ...` / `import type ...`
    if (atStatementStart && tok.kind === 'ident' && tok.text === 'import') {
      // Skip dynamic import `import(...)`
      if (tokAtSig(s + 1).text !== '(') {
        let endSig = s + 1;
        while (endSig < sigCount) {
          const t = tokAtSig(endSig);
          if (t.kind === 'eof') break;
          if (t.text === ';') {
            endSig++;
            break;
          }
          if (t.kind === 'string') {
            // Side-effect import `import 'x'` or `... from 'x'`
            endSig++;
            if (tokAtSig(endSig).text === ';') endSig++;
            break;
          }
          endSig++;
        }
        const lastDroppedRaw = sigIndices[Math.max(s, endSig - 1)];
        dropRange(sigIndices[s], lastDroppedRaw + 1);
        s = endSig - 1;
        atStatementStart = true;
        continue;
      }
    }

    // 2. `export ...`
    if (atStatementStart && tok.kind === 'ident' && tok.text === 'export') {
      const next = tokAtSig(s + 1);
      if (next.kind === 'ident' && next.text === 'default') {
        // Transform `export default <expr>` -> `return <expr>`
        // Replace any newlines between `default` and `<expr>` with a space to prevent ASI
        replace.set(sigIndices[s], 'return');
        const nextExprRaw = sigIndices[Math.min(s + 2, sigCount - 1)];
        for (let r = sigIndices[s] + 1; r < nextExprRaw; r++) {
          keep[r] = 0;
        }
        replace.set(sigIndices[s + 1], ' ');
        s = s + 1;
        atStatementStart = false;
        continue;
      }
      if (next.kind === 'ident' && (next.text === 'interface' || next.text === 'type')) {
        // Drop `export ` and let the interface/type handler run on the next iteration
        dropRange(sigIndices[s], sigIndices[s] + 1);
        atStatementStart = true;
        continue;
      }
      if (
        next.kind === 'ident' &&
        (next.text === 'const' ||
          next.text === 'let' ||
          next.text === 'var' ||
          next.text === 'function' ||
          next.text === 'class' ||
          next.text === 'async')
      ) {
        dropRange(sigIndices[s], sigIndices[s] + 1);
        atStatementStart = true;
        continue;
      }
    }

    // 3. `interface Foo<T> extends Bar { ... }`
    if (atStatementStart && tok.kind === 'ident' && tok.text === 'interface') {
      const next = tokAtSig(s + 1);
      if (next.kind === 'ident') {
        let braceSig = s + 2;
        while (braceSig < sigCount && tokAtSig(braceSig).text !== '{' && tokAtSig(braceSig).kind !== 'eof') {
          braceSig++;
        }
        const closeBrace = findMatchingBracket(braceSig, '{', '}');
        if (closeBrace !== -1) {
          let endSig = closeBrace + 1;
          if (tokAtSig(endSig).text === ';') endSig++;
          dropRange(sigIndices[s], sigIndices[Math.max(s, endSig - 1)] + 1);
          s = endSig - 1;
          atStatementStart = true;
          continue;
        }
      }
    }

    // 4. `type Foo<T> = ...;`
    if (atStatementStart && tok.kind === 'ident' && tok.text === 'type') {
      const nameTok = tokAtSig(s + 1);
      if (nameTok.kind === 'ident') {
        let eqSig = s + 2;
        if (tokAtSig(eqSig).text === '<') {
          const closeAngle = matchAngleTypeList(eqSig, true);
          if (closeAngle !== -1) eqSig = closeAngle + 1;
        }
        if (tokAtSig(eqSig).text === '=') {
          let endSig = scanTypeExpression(eqSig + 1, new Set([';']), true);
          if (tokAtSig(endSig).text === ';') endSig++;
          dropRange(sigIndices[s], sigIndices[Math.max(s, endSig - 1)] + 1);
          s = endSig - 1;
          atStatementStart = true;
          continue;
        }
      }
    }

    // 5. Variable declarations: `const/let/var x: Type = ..., y: Type = ...`
    if (
      tok.kind === 'ident' &&
      (tok.text === 'const' || tok.text === 'let' || tok.text === 'var') &&
      prevSigTok?.text !== '.'
    ) {
      let cur = s + 1;
      while (cur < sigCount) {
        const bindTok = tokAtSig(cur);
        if (bindTok.kind === 'ident') {
          cur++;
        } else if (bindTok.text === '{') {
          const endObj = findMatchingBracket(cur, '{', '}');
          if (endObj !== -1) cur = endObj + 1;
          else break;
        } else if (bindTok.text === '[') {
          const endArr = findMatchingBracket(cur, '[', ']');
          if (endArr !== -1) cur = endArr + 1;
          else break;
        } else {
          break;
        }
        // Definite assignment assertion `let x!: number;`
        const annoStart = cur;
        if (tokAtSig(cur).text === '!') cur++;
        if (tokAtSig(cur).text === ':') {
          const endTypeSig = scanTypeExpression(cur + 1, new Set(['=', ';', ',', ')']), true);
          dropRange(sigIndices[annoStart], sigIndices[endTypeSig]);
          cur = endTypeSig;
        }
        // Advance past optional initializer `= expr` to check for `, nextDecl: Type`
        if (tokAtSig(cur).text === '=') {
          cur++;
          let pD = 0;
          let bD = 0;
          let brD = 0;
          while (cur < sigCount) {
            const it = tokAtSig(cur);
            if (it.kind === 'eof') break;
            if (pD === 0 && bD === 0 && brD === 0) {
              if (it.text === ',' || it.text === ';' || it.text === ')') break;
              if (hasNewlineBetween(cur - 1, cur) && it.kind === 'ident') {
                const prevIt = tokAtSig(cur - 1);
                if (prevIt.kind !== 'punct' || prevIt.text === ')' || prevIt.text === ']' || prevIt.text === '}') {
                  break;
                }
              }
            }
            if (it.text === '(') pD++;
            else if (it.text === ')') pD = Math.max(0, pD - 1);
            else if (it.text === '{') bD++;
            else if (it.text === '}') bD = Math.max(0, bD - 1);
            else if (it.text === '[') brD++;
            else if (it.text === ']') brD = Math.max(0, brD - 1);
            cur++;
          }
        }
        if (tokAtSig(cur).text === ',') {
          cur++;
          continue;
        }
        break;
      }
      atStatementStart = false;
      continue;
    }

    // 6. `function [name]<T>(params): ReturnType { ... }`
    if (tok.kind === 'ident' && tok.text === 'function' && prevSigTok?.text !== '.') {
      let cur = s + 1;
      if (tokAtSig(cur).text === '*') cur++;
      if (tokAtSig(cur).kind === 'ident') cur++;
      if (tokAtSig(cur).text === '<') {
        const closeAngle = matchAngleTypeList(cur, true);
        if (closeAngle !== -1 && tokAtSig(closeAngle + 1).text === '(') {
          dropRange(sigIndices[cur], sigIndices[closeAngle + 1]);
          cur = closeAngle + 1;
        }
      }
      if (tokAtSig(cur).text === '(') {
        stripFunctionParamsAndReturn(cur, false);
      }
      atStatementStart = false;
      continue;
    }

    // 7. Arrow function `(params): ReturnType => ...`
    if (tok.kind === 'punct' && tok.text === '(' && isArrowParamList(s)) {
      stripFunctionParamsAndReturn(s, true);
      atStatementStart = false;
      continue;
    }

    // 8. Generic call / `new` type arguments: `new Prop<number>(1)`, `foo<Bar>(x)`
    // Require `<` tightly attached to callee (no whitespace) so comparisons `fn(a < b, c > (d))` stay untouched
    if (
      tok.kind === 'punct' &&
      tok.text === '<' &&
      prevSigTok &&
      prevSigTok.end === tok.start &&
      (prevSigTok.kind === 'ident' || prevSigTok.text === ')' || prevSigTok.text === ']')
    ) {
      const closeAngle = matchAngleTypeList(s, false);
      if (closeAngle !== -1) {
        const afterAngle = tokAtSig(closeAngle + 1);
        if (afterAngle.text === '(' || afterAngle.kind === 'template') {
          dropRange(sigIndices[s], sigIndices[closeAngle + 1]);
          s = closeAngle;
          atStatementStart = false;
          continue;
        }
      }
    }

    // 9. `as Type` / `satisfies Type`
    if (
      tok.kind === 'ident' &&
      (tok.text === 'as' || tok.text === 'satisfies') &&
      prevSigTok &&
      !AS_DISALLOWED_PREV.has(prevSigTok.text) &&
      !AS_DISALLOWED_NEXT.has(tokAtSig(s + 1).text)
    ) {
      // Only treat as assertion if preceded by a value-ending token
      const validPrev =
        prevSigTok.kind === 'ident' ||
        prevSigTok.kind === 'number' ||
        prevSigTok.kind === 'string' ||
        prevSigTok.kind === 'template' ||
        prevSigTok.text === ')' ||
        prevSigTok.text === ']' ||
        prevSigTok.text === '}';
      if (validPrev) {
        const endTypeSig = scanTypeExpression(
          s + 1,
          new Set([
            ',', ';', ')', ']', '}', '?', ':', '+', '-', '*', '/', '%',
            '&&', '||', '??', '===', '!==', '==', '!=', '<', '>', '<=', '>=', '=',
          ]),
          true
        );
        if (endTypeSig > s + 1) {
          dropRange(sigIndices[s], sigIndices[endTypeSig]);
          s = endTypeSig - 1;
          atStatementStart = false;
          continue;
        }
      }
    }

    // Track statement boundaries
    if (tok.kind === 'punct' && (tok.text === ';' || tok.text === '{' || tok.text === '}')) {
      atStatementStart = true;
    } else if (hasNewlineBetween(s, s + 1) && tok.kind !== 'punct') {
      // Next token starts on a new line
      atStatementStart = true;
    } else if (tok.text === 'async') {
      // Keep statement-start flag for `export async function`
    } else {
      atStatementStart = false;
    }
  }

  // Reconstruct output
  let out = '';
  for (let r = 0; r < n - 1; r++) {
    const rep = replace.get(r);
    if (rep !== undefined) {
      out += rep;
    } else if (keep[r]) {
      out += tokens[r].text;
    }
  }
  return out;
}

const VALID_IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED_PARAM_NAMES = new Set(['default', 'class', 'function', 'return', 'var', 'let', 'const', 'import', 'export']);

let cachedDefaultScope: Record<string, unknown> | null = null;

function getDefaultRuntimeScope(): Record<string, unknown> {
  if (cachedDefaultScope) return cachedDefaultScope;
  cachedDefaultScope = {
    ...mathMod,
    ...timelineMod,
    ...soundtrackMod,
    ...reactiveMod,
    ...beatsMod,
    ...stageMod,
    ...camera3dMod,
    ...gpuStage3dMod,
    ...looksMod,
    ...nodesMod,
    ...blocksMod,
    ...primitivesMod,
    ...webgpuMod,
  };
  return cachedDefaultScope;
}

function extractErrorLine(err: unknown): number | undefined {
  if (!(err instanceof Error)) return undefined;
  const text = `${err.message}\n${err.stack ?? ''}`;
  // V8 / Node anonymous function stack frames look like `<anonymous>:LINE:COL`
  const match = text.match(/<anonymous>:(\d+):\d+/);
  if (match) {
    // `new Function` adds 2 header lines in V8 (`(function anonymous(...) {\n`)
    const rawLine = Number.parseInt(match[1], 10);
    if (Number.isFinite(rawLine) && rawLine > 0) {
      return Math.max(1, rawLine - 2);
    }
  }
  return undefined;
}

/**
 * Compiles a TypeScript Bebou Motion scene string into an executable `LiveSceneFn`
 * in `<5 ms` with zero external dependencies.
 */
export function compileLiveSceneTs(
  source: string,
  runtimeModule?: Record<string, unknown>
): CompileLiveSceneResult {
  const t0 = performance.now();
  try {
    const strippedJs = stripTypeScript(source);
    const scope = runtimeModule
      ? { ...getDefaultRuntimeScope(), ...runtimeModule }
      : getDefaultRuntimeScope();

    const keys: string[] = [];
    const values: unknown[] = [];
    for (const [k, v] of Object.entries(scope)) {
      if (VALID_IDENT_RE.test(k) && !RESERVED_PARAM_NAMES.has(k)) {
        keys.push(k);
        values.push(v);
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const factory = new Function(...keys, strippedJs);
    const exported = factory(...values);
    if (typeof exported !== 'function') {
      return {
        ok: false,
        error: 'Live scene must export a default function: `export default function(stage) { ... }`',
        elapsedMs: Math.max(0, performance.now() - t0),
      };
    }

    return {
      ok: true,
      sceneFn: exported as LiveSceneFn,
      elapsedMs: Math.max(0, performance.now() - t0),
      strippedJs,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: message,
      line: extractErrorLine(err),
      elapsedMs: Math.max(0, performance.now() - t0),
    };
  }
}
