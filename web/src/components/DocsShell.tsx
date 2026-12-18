'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { V2_TEMPLATES } from '@/lib/v2Templates';

export interface TocItem {
  id: string;
  label: string;
}

export interface PagerLink {
  href: string;
  label: string;
}

interface DocsShellProps {
  children: ReactNode;
  toc?: TocItem[];
  wide?: boolean;
  prev?: PagerLink;
  next?: PagerLink;
}

interface NavItem {
  href: string;
  label: string;
  subItems?: Array<{ href: string; label: string }>;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const DOCS_NAV: NavGroup[] = [
  {
    title: 'Getting Started',
    items: [{ href: '/docs', label: 'Overview & Quickstart' }],
  },
  {
    title: 'Live Showcase',
    items: [
      {
        href: '/docs/examples',
        label: `Live GPU Examples (${V2_TEMPLATES.length})`,
        subItems: V2_TEMPLATES.map((tpl) => ({
          href: `/docs/examples#${tpl.id}`,
          label: tpl.shortTitle,
        })),
      },
    ],
  },
  {
    title: 'Reference',
    items: [
      { href: '/docs/shaders', label: 'Signature Looks & WGSL' },
      { href: '/docs/reference', label: 'TypeScript Stage API' },
    ],
  },
];

function normalizePath(path: string | null): string {
  if (!path) return '/docs';
  const clean = path.replace(/\/+$/, '');
  return clean || '/';
}

export default function DocsShell({ children, toc, wide = false, prev, next }: DocsShellProps) {
  const pathname = normalizePath(usePathname());
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const hasToc = Boolean(!wide && toc && toc.length > 0);

  return (
    <div className="docs-shell">
      <header className="docs-topbar">
        <div className="docs-topbar-inner">
          <div className="docs-topbar-left">
            <button
              type="button"
              className="btn docs-menu-btn"
              aria-expanded={navOpen}
              aria-controls="docs-sidebar"
              onClick={() => setNavOpen((v) => !v)}
            >
              Menu
            </button>
            <Link className="docs-brand" href="/docs">
              <img src="/favicon.svg" alt="" width={28} height={28} />
              <span className="docs-brand-name">Motion Docs</span>
            </Link>
          </div>

          <nav className="top-links" aria-label="Links">
            <Link className="author-link" href="/">
              Studio
            </Link>
            <Link className="author-link active-nav" href="/docs">
              Docs
            </Link>
            <a className="author-link" href="https://bebou.app">
              bebou.app
            </a>
            <a
              className="author-link"
              href="https://github.com/bebou-app/motion"
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub
            </a>
            <a
              className="author-link"
              href="https://x.com/pierre_paci"
              target="_blank"
              rel="noopener noreferrer"
            >
              @pierre_paci
            </a>
          </nav>
        </div>
      </header>

      {navOpen && (
        <div
          className="docs-backdrop"
          aria-hidden="true"
          onClick={() => setNavOpen(false)}
        />
      )}

      <div className={`docs-body${wide ? ' docs-body-wide' : hasToc ? ' docs-body-toc' : ''}`}>
        <aside
          id="docs-sidebar"
          className={`docs-sidebar${navOpen ? ' is-open' : ''}`}
          aria-label="Documentation navigation"
        >
          <div className="docs-sidebar-head">
            <strong>Documentation</strong>
            <button
              type="button"
              className="btn chip-btn"
              aria-label="Close navigation menu"
              onClick={() => setNavOpen(false)}
            >
              ×
            </button>
          </div>

          <nav className="docs-nav-groups">
            {DOCS_NAV.map((group) => (
              <div key={group.title} className="docs-nav-group">
                <div className="docs-nav-title">{group.title}</div>
                <ul className="docs-nav-list">
                  {group.items.map((item) => {
                    const active = pathname === item.href;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          className={`docs-nav-link${active ? ' is-active' : ''}`}
                          aria-current={active ? 'page' : undefined}
                        >
                          {item.label}
                        </Link>
                        {item.subItems && (
                          <ul className="docs-nav-sublist">
                            {item.subItems.map((sub) => (
                              <li key={sub.href}>
                                <Link
                                  href={sub.href}
                                  className="docs-nav-sublink"
                                  onClick={() => setNavOpen(false)}
                                >
                                  {sub.label}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          <div className="docs-sidebar-foot">
            <Link className="docs-nav-link" href="/">
              Open Studio →
            </Link>
            <a
              className="docs-nav-link"
              href="https://github.com/bebou-app/motion"
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub Repository ↗
            </a>
          </div>
        </aside>

        <main className={`docs-main${wide ? ' docs-main-wide' : ''}`}>
          {children}

          {(prev || next) && (
            <nav className="docs-pager" aria-label="Documentation pagination">
              {prev ? (
                <Link className="docs-pager-card" href={prev.href}>
                  <span className="docs-pager-dir">← Previous</span>
                  <strong>{prev.label}</strong>
                </Link>
              ) : (
                <span />
              )}
              {next ? (
                <Link className="docs-pager-card docs-pager-next" href={next.href}>
                  <span className="docs-pager-dir">Next →</span>
                  <strong>{next.label}</strong>
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </main>

        {hasToc && toc && (
          <aside className="docs-toc" aria-label="On this page">
            <div className="docs-toc-title">On this page</div>
            <ul className="docs-toc-list">
              {toc.map((item) => (
                <li key={item.id}>
                  <a className="docs-toc-link" href={`#${item.id}`}>
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}
