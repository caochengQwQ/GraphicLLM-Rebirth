# Implementation Architecture and Validation (0.5)

Updated: 2026-12-22 (version 0.5.0; reading view, fork boundary, and `.gllm` reading-state import remap)

Authoritative 0.5 refactor spec: [fix-plan.zh-CN.md](fix-plan.zh-CN.md)
User manual (Chinese): [user-manual.zh-CN.md](user-manual.zh-CN.md)
Latest refactor summary: [updates/20261210_v0.5_refactor.md](updates/20261210_v0.5_refactor.md)
Historical 0.1–0.4.5 log: [history/implementation-0.1-0.4.5.md](history/implementation-0.1-0.4.5.md)

## Architecture Overview

GraphicLLM uses React 19 + TypeScript for the renderer, Electron for macOS/desktop packaging, Capacitor + Swift for iPadOS, and EmbedPDF's local PDFium WASM worker for PDF rasterization and text geometry. Zero network font fallbacks or remote telemetry are used; documents and assets remain local until explicitly submitted to a user-configured model endpoint.

### Data Model and Four-Domain Store

The graph schema (v2) unifies all nodes into `document` (PDF, Markdown, plain text, image) and `dialog` (multi-turn `turns: Turn[]`). State is split into four orthogonal domains in `src/core/store.ts`:

1. **`GraphDocument`**: Normalized by ID (`workspace`, `canvasesById`, `nodesById`, `inkById`). Persisted via sharded debounced writes into IndexedDB `graphicllm-v2` with content-addressed SHA-256 binary `assets`.
2. **`GenerationRuntime`**: Transient per-node streaming state (`streamingAnswer`, `toolStatus`, `abortController`), excluded from undo history.
3. **`CanvasViewState`**: Per-canvas `viewport`, per-node scroll/page/zoom/rotation state, docking state, view-layer dock offsets (`F` / `F₀`), and `referenceOpacity`, persisted independently in `view_state` (800 ms debounce + `pagehide`/`visibilitychange` flush).
4. **`InteractionState`**: Ephemeral selection, arrow dragging/placing, cut preview, focus scope, and read-only lease flag.

History (`src/core/history.ts`) records per-canvas entity-level inverse patches (never whole-workspace snapshots) through a unified command bus (`executeHistoryCommand`). Every `beginRun` (first turn, follow-up, or retry) prunes node existence and `references` history entries so AI answers cannot be reverted or lost via undo/redo. Before applying any undo/redo entry, the store checks the resulting graph with the same `graphError` rule used when opening a workspace, and drops entries that would leave dangling or cyclic references. Opening a legacy v1 database runs pure `migrateV1ToV2()` into `graphicllm-v2` while preserving the original `graphicllm` database untouched. Single-writer Web Locks + Electron `requestSingleInstanceLock` prevent multi-tab/multi-instance storage clobbering.

### Context Assembly, PDF Tools, and Model Transport

- **Deterministic Context (`src/core/context.ts`, `src/services/modelContext.ts`)**: Serializes immutable upstream DAG material blocks in topological `(seq, id)` order for prefix cache stability, separates shared ancestors from branch contributions in joint questions, and passes `prompt_cache_key` for OpenAI endpoints.
- **PDF On-Demand Reading (`src/services/pdfTools.ts`, `src/services/ai.ts`)**: Extracts deterministic local PDF overviews (`document_manifests` + `document_pages`) on import/open. Exposes two read-only tools (`search_source`, `read_pages` with `text` / `image` modes) across both OpenAI Responses (`store: false`, preserving `reasoning.encrypted_content`) and Chat Completions (merging tool images into one trailing `user` message after all `tool` messages), with a 20-round `tool_choice: 'none'` circuit breaker, automatic local BM25 fallback when tools are unsupported (400/422), and intermediate tool-round preamble discarding.
- **Timeouts & Compression (`src/core/compression.ts`, `src/services/ai.ts`)**: Per-round 900 s pre-first-chunk timeout cleared on the first SSE chunk, followed by a 90 s idle watchdog; Electron and iOS native bridges do not impose a fixed total-stream cap so long active streams are never killed prematurely. Linear unbranched pure-text history segments above context budget are summarized deterministically (`temperature: 0`) and cached in `compressions`.
- **Credentials & Security**: Fake demo replies are completely removed. API keys are never written to workspace state or `.gllm` archives; desktop stores them via Electron `safeStorage` (`0o600` atomic writes, `allowedSender` IPC checks), iPadOS stores them via Keychain (`GraphicLLMNative.swift`), and web builds keep keys memory-only.

### Canvas, Docking, Ink, and Warm Paper Workbench

- **Modular Canvas**: `CanvasView.tsx` orchestrates modular hooks (`useDockingView`, `usePointerRouter`, `useSelection`, `useInkGestures`, `usePlacement`, `useLayoutDrag`, `useCanvasClipboard`) and memoized `NodeWindow` / `TurnView` components with selective per-ID selectors.
- **App Shell**: `src/App.tsx` composes hooks and views in `src/app/` (`useCanvasNavigation`, `useWorkspaceFiles`, `useSources`, `useGeneration`, `useArchive`, `useAppListeners`, `createNodeActions`, `runExport`, `AppHeader`, `ArchivePage`, `DeleteDialog`), keeping rendering, state management, and service layers cleanly separated.
- **Reading View & Fork Boundary**: Dedicated `src/components/reading/` mode shares the same graph and ink store with canvas/split views, supporting 6-color edge bookmarks and jump-back anchors; `NodeWindow` / `EdgeLayer` / `ReferenceChip` surface turn-level fork boundaries and one-click jump-back when parent dialogs continue past a branched turn.
- **View-Layer Docking**: Single-dock region branches follow document scrolling purely in the view layer (`F ← F + (-Δs - p) / zoom`) without mutating persisted `node.y` or route coordinates.
- **Geometry & Interactions**: Outer-normal cubic Bézier routing handles facing, narrow-gap, and overlapping (same-side C-curve) layouts; fixed S (`360×260`) / M (`520×480`) / L (`680×760`) dialog sizes with automatic follow-up composer collapse when `height < 340` (expandable via the paper-plane footer button); unified selection tool, two-stroke arrow and paused-enclosure gestures with 4 s undo-to-ink correction, and character-anchored `TextInkAnchor` (`≤ 4 px` reflow drift).
- **Warm Paper Workbench (`src/styles.css`)**: Strict design-token palette (`#F5F4F0` warm paper canvas, `#FFFFFF` cards, `#0D9488` teal accent), zero `rgba()`/`hsla()`, zero `< 12 px` typography, `:focus-visible`-only outlines, and strict Chinese UI copy governance (`docs/fix-plan.zh-CN.md` §7.2).

### Multi-Workspace, Search, and Unified Export

- **Workspaces & Files**: Multi-workspace drawer with create, `.gllm` import (open as new / merge canvas / replace with automatic backup; remapping canvas, node, turn, ink, dock, and reading-view IDs), rename, duplicate, backup restore, and Electron opaque-token file binding for in-place `Cmd/Ctrl+S`. Restoring a backup clears the binding, and a file is bound to at most one workspace. Queued captures record the workspace they were submitted from; only that workspace sends them, with its own address and key. When stored records fail validation, damaged view state is reset silently; other damage is reported and `workspaceRepair.ts` can repair it item by item (startup page and workspace drawer), saving the original records as an export-only backup. Export refuses content that exceeds the `.gllm` import limits (250 MB file, 500 MB unpacked, 150 MB per entry).
- **Search**: `Cmd/Ctrl+K` global workspace search (filtering scope/kind/archive, searching titles, text, turns, references, and `document_pages`) and `Cmd/Ctrl+F` in-node/PDF search.
- **Export**: Unified export dialog supporting `.gllm` project bundles, topological Markdown (`.md` or image `.zip`), native vector print-to-PDF (`webContents.printToPDF` on Electron / `window.print()` with `@media print` elsewhere), and 2× pure-Canvas PNG (warm paper or white background). Legacy bitmap PDF export dependencies (`html-to-image`, `html2canvas`, `jspdf`) have been removed.

## Validation Coverage (0.5)

- **Build**: `npm run build` (`tsc -b && vite build && copy-notices`) — PASS.
- **Formatting**: `npm run format:check` (Prettier) — PASS.
- **Unit tests**: `npm test` (Vitest) — **28 test files / 260 tests PASS**, covering damaged-record repair, random operation sequences that must always leave an openable workspace (`FUZZ_RUNS` raises the count), v1→v2 migration, entity patch history & follow-up/retry protection, deterministic DAG context & missing-`turnId` fallback, compression, dual-protocol PDF tool loops & >900 s active stream / preamble discard, outer-normal edge geometry, edge clarity & interaction, reading view, ink gestures, search, and multi-workspace `.gllm` export/import (including reading-state ID remapping).
- **CI**: `.github/workflows/check.yml` runs formatting, build, unit, Chromium, tablet WebKit, and hidden desktop tests on every branch push.
- **Desktop E2E**: `npm run test:e2e` (Playwright Chromium) — **146 / 146 PASS** across 22 spec files (workspace flows, reading view, docking, edge anchors, fork boundaries, ink capture, Markdown/KaTeX, and selection).
- **iPad Touch E2E**: `npm run test:tablet` (Playwright WebKit tablet emulation) — **31 / 31 PASS** across 4 spec files (continuous pen, edge inspector, reading view, and tablet interactions).
- **Electron Native Smoke**: `npm run test:desktop` and `npm run test:capture` — isolated renderer, `safeStorage`, local SSE bridge, PDFium rendering, native `printToPDF`, `.gllm` export, capture window handoff, and cross-feature workflows (undo then restart, capture ownership across workspaces, restore then save). Windows are rendered but never shown or focused (`scripts/background-electron.cjs`), except when testing a packaged app through `GRAPHICLLM_TEST_EXECUTABLE`.
- **iPadOS Native Compile**: `xcodebuild -project ios/App/App.xcodeproj -scheme App -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO build` — **BUILD SUCCEEDED** (see [ipad.md](ipad.md) for device/signing scope).

## Deferred / Remaining Scope

- **Low-level handwriting latency optimizations** (`getPredictedEvents()`, Canvas 2D `desynchronized: true` incremental redraw, iPad native `PKCanvasView` transient ink layer) are explicitly deferred to the next phase.
- **iPad development signing & distribution** (`P3-2`) is excluded from this refactor.
- **Physical Apple Pencil & live user validation** (`P3-4`) remains to be evaluated on hardware.
- **Main bundle size (~1.2 MB minified)**: measured 2026-12-11 — moving the Markdown/KaTeX/highlight pipeline out of the main chunk saves at most ~11 ms (≈15%) of empty-workspace startup (~37 ms at 4× CPU throttle) and nothing once Markdown content is on screen, so it was not split.
