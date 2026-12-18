# Motion Web Studio (`motion.bebou.app`)

Interactive programmatic motion studio and documentation site for **`motion.bebou.app`**, powered by the open-source `bebou-motion` engine in the repository root (`..`). See `../AGENTS.md` for engine rules.

## Commands

- Build the engine first at the repo root (`npm run build`), then from `web/`:
- `npm run dev`: runs Next.js dev server
- `npm run ci`: runs `npm test && npm run typecheck && npm run build`

## Architecture

- Core rendering (Canvas 2D primitives, analytical spring physics, WebGPU WGSL lighting/optical/game/anime shaders, and WebCodecs + Mediabunny MP4 export) lives in the repository root (`../src`) — do not duplicate engine logic in `web/`.
- Playback advances strictly by real elapsed time (`dt` clamped to `0.05 s`) and locks natively to display VSync (`requestAnimationFrame`) across 60–340 Hz monitors, with optional 60/30 fps caps and dynamic `720p / 1080p / 4K` WebGPU resolution scaling.
- Static showcase assets live in `public/takes/` and `public/trailers/` so the studio and `/docs` render live at 1080p/4K with zero `<video>` tags and no backend.
- Studio (`/`) is a viewport-locked (`100dvh`) 3-column desktop web app matching `diagrams.bebou.app` chrome (left collapsible CodeMirror 6 editor + collapsible playable Examples tray, middle auto-fitted 16:9 WebGPU stage + docked timeline, right collapsible Render & Shader inspector; full-width overlay drawers on mobile).
- `/docs` is a multi-page static documentation site (`DocsShell.tsx`, persistent left sidebar, right TOC rail, Prev/Next pager) across `/docs`, `/docs/examples`, `/docs/shaders`, and `/docs/reference`. All code blocks and editors use shared CodeMirror 6 `<CodeEditor>` (`src/components/CodeEditor.tsx`).
- English only; minimal Bebou style (`#FFD23F`, `#2B1A10`, `#D3336A`, light/dark mode, 320–390 px mobile checks, header links to `bebou.app` and `@pierre_paci`).
