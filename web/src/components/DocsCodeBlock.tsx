'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import CodeEditor, { type CodeEditorHandle, type CodeLanguage } from '@/components/CodeEditor';

interface DocsCodeBlockProps {
  title: string;
  code: string;
  language: CodeLanguage;
  ariaLabel?: string;
}

export default function DocsCodeBlock({ title, code, language, ariaLabel }: DocsCodeBlockProps) {
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = useCallback(() => {
    navigator.clipboard?.writeText(code);
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1500);
  }, [code]);

  return (
    <div className="doc-code-card">
      <div className="doc-code-head">
        <h3>{title}</h3>
        <div className="doc-code-tools">
          <button
            type="button"
            className="btn chip-btn doc-copy-btn"
            onClick={() => editorRef.current?.toggleSearch()}
            aria-label={`Search ${title}`}
          >
            Find
          </button>
          <button
            type="button"
            className={`btn chip-btn doc-copy-btn${copied ? ' is-copied' : ''}`}
            onClick={handleCopy}
            aria-label={`Copy ${title}`}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <CodeEditor
        ref={editorRef}
        value={code}
        language={language}
        readOnly
        className="doc-code-editor"
        ariaLabel={ariaLabel ?? title}
      />
    </div>
  );
}
