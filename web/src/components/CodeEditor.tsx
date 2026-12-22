'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  syntaxHighlighting,
  type StreamParser,
} from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import {
  closeSearchPanel,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
  searchPanelOpen,
} from '@codemirror/search';
import { tags } from '@lezer/highlight';

export type CodeLanguage = 'typescript' | 'toml' | 'json' | 'javascript' | 'shell';

export interface CodeEditorHandle {
  toggleSearch: () => void;
  openSearch: () => void;
}

export interface CodeEditorProps {
  value: string;
  language: CodeLanguage;
  readOnly?: boolean;
  ariaLabel?: string;
  className?: string;
  onChange?: (next: string) => void;
}

const tomlWithHeaders: StreamParser<unknown> = {
  ...toml,
  token(stream, state) {
    const s = state as { lhs: boolean; inString: boolean; inArray: number };
    const atHeader =
      (s.lhs || (stream.sol() && !s.inString && s.inArray === 0)) && stream.peek() === '[';
    const tok = toml.token(stream, s);
    if (tok === 'atom' && atHeader) return 'heading';
    return tok;
  },
};

const shellWithNpx: StreamParser<unknown> = {
  ...shell,
  token(stream, state) {
    const tok = shell.token(stream, state as never);
    if (!tok && stream.current() === 'npx') return 'builtin';
    return tok;
  },
};

const tomlLang = StreamLanguage.define(tomlWithHeaders);
const shellLang = StreamLanguage.define(shellWithNpx);
const tsLang = javascript({ typescript: true });
const jsLang = javascript();
const jsonLang = json();

function getLanguageExtension(language: CodeLanguage): Extension {
  switch (language) {
    case 'typescript':
      return tsLang;
    case 'toml':
      return tomlLang;
    case 'json':
      return jsonLang;
    case 'javascript':
      return jsLang;
    case 'shell':
      return shellLang;
  }
}

// Theme tokens map to CSS variables in globals.css so light and dark modes stay in sync automatically.
const bebouHighlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [tags.heading, tags.labelName], color: 'var(--syn-section)', fontWeight: '700' },
  {
    tag: [tags.propertyName, tags.attributeName, tags.definition(tags.variableName)],
    color: 'var(--syn-key)',
    fontWeight: '500',
  },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--syn-string)' },
  { tag: [tags.number, tags.bool, tags.atom, tags.null], color: 'var(--syn-number)', fontWeight: '600' },
  {
    tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.standard(tags.variableName)],
    color: 'var(--syn-keyword)',
    fontWeight: '600',
  },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--syn-fn)' },
  { tag: [tags.operator, tags.punctuation, tags.bracket, tags.squareBracket, tags.brace], color: 'var(--syn-punct)' },
]);

const bebouBaseTheme = EditorView.theme({
  '&': {
    backgroundColor: 'transparent',
    color: 'var(--ink)',
    fontSize: '12px',
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '1.55',
    overflow: 'auto',
  },
  '.cm-content': {
    padding: '10px 12px 10px 8px',
    caretColor: 'var(--accent)',
  },
  '.cm-line': {
    padding: '0 4px',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--code-gutter)',
    color: 'var(--muted)',
    borderRight: '1px solid var(--line)',
    userSelect: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    padding: '0 10px 0 8px',
    minWidth: '34px',
    fontSize: '11px',
    opacity: '0.78',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--code-active-line)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--code-active-line)',
    color: 'var(--ink)',
    fontWeight: '600',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--accent)',
    borderLeftWidth: '2px',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--code-selection)',
  },
  '.cm-selectionMatch': {
    backgroundColor: 'var(--code-match)',
    borderRadius: '2px',
  },
  '.cm-searchMatch': {
    backgroundColor: 'var(--code-match)',
    outline: '1px solid rgba(196, 44, 97, 0.35)',
    borderRadius: '2px',
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'var(--code-match-active)',
    color: '#2B1A10',
    outline: '1px solid rgba(138, 79, 0, 0.55)',
  },
  '.cm-matchingBracket': {
    backgroundColor: 'var(--code-match)',
    outline: '1px solid var(--accent)',
    borderRadius: '2px',
  },
});

const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { value, language, readOnly = false, ariaLabel, className = '', onChange },
  ref
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartmentRef = useRef<Compartment>(new Compartment());
  const onChangeRef = useRef(onChange);
  const syncingRef = useRef(false);

  onChangeRef.current = onChange;

  useImperativeHandle(
    ref,
    () => ({
      toggleSearch() {
        const view = viewRef.current;
        if (!view) return;
        if (searchPanelOpen(view.state)) {
          closeSearchPanel(view);
        } else {
          openSearchPanel(view);
        }
      },
      openSearch() {
        const view = viewRef.current;
        if (!view) return;
        openSearchPanel(view);
      },
    }),
    []
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const extensions: Extension[] = [
      lineNumbers(),
      highlightSpecialChars(),
      drawSelection(),
      bracketMatching(),
      highlightSelectionMatches(),
      search({ top: true }),
      syntaxHighlighting(bebouHighlightStyle),
      bebouBaseTheme,
      langCompartmentRef.current.of(getLanguageExtension(language)),
      EditorView.contentAttributes.of({
        'aria-label': ariaLabel ?? `${language.toUpperCase()} code`,
        spellcheck: 'false',
        autocorrect: 'off',
        autocapitalize: 'off',
      }),
    ];

    if (readOnly) {
      extensions.push(
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        keymap.of(searchKeymap)
      );
    } else {
      extensions.push(
        history(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !syncingRef.current) {
            onChangeRef.current?.(update.state.doc.toString());
          }
        })
      );
    }

    const state = EditorState.create({
      doc: value,
      extensions,
    });

    const view = new EditorView({
      state,
      parent: host,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once per readOnly/ariaLabel identity; value & language sync via effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, ariaLabel]);

  // Sync language dynamically (e.g. TOML <-> JSON switch in Studio) without recreating editor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartmentRef.current.reconfigure(getLanguageExtension(language)),
    });
  }, [language]);

  // Sync external value changes (Reset, scene switch, format switch) without disturbing typing
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (value === current) return;
    syncingRef.current = true;
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
    });
    syncingRef.current = false;
  }, [value]);

  return (
    <div
      ref={hostRef}
      className={`code-editor${readOnly ? ' is-readonly' : ''}${className ? ` ${className}` : ''}`}
    />
  );
});

export default CodeEditor;
