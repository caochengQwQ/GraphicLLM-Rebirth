# GraphicLLM Rebirth

A local-first desktop and iPadOS workspace for reading, asking focused questions, exploring independent branches, and explicitly combining sources. The interface is in Chinese. Engineering documentation is in English.

This implementation follows [the product requirements](docs/requirements.md) and the conditional web-technology recommendation in [the PDF renderer evaluation](docs/pdf-renderer-evaluation.md).

## Run

Use Node.js 22.16 or newer and npm.

```sh
npm ci
npm run desktop
```

The desktop command builds the application and opens an Electron window. For browser development:

```sh
npm run dev
```

Open `http://127.0.0.1:5173`. Use `npm run desktop:dev` for a desktop window connected to the development server, or `npm run desktop:pack` to create an unpacked desktop application under `release/`. Desktop signing and store distribution are not configured.

On the development Mac, the generated Apple Silicon application is `release/mac-arm64/GraphicLLM.app`. It is a local, unsigned build.

## iPadOS

The native iPad app bundles the renderer and PDFium for offline launch. It supports iPadOS 17+, portrait/landscape, resizable iPad windows, Apple Pencil input, Files imports, native model streaming, and system save/share sheets. Desktop and iPad exchange the same `.gllm` format.

The development-signed iPad package and Mac installation helper are in `release/ipad/`. Connect the registered iPad, trust the Mac, enable Developer Mode on iPad, then open **Install GraphicLLM.command**. Development signing expires; check `release/ipad/build-info.json` for the exact date and eligible devices. Opening an IPA directly in iPad Files does not install it.

Build requirements: macOS, full Xcode with an iPadOS simulator runtime, Node.js, and XcodeGen (`brew install xcodegen`). The scripts select Xcode per command without changing global developer settings.

```sh
npm run ipad:sim
npm run test:tablet
npm run test:ipad
npm run ipad:pack -- --team YOUR_TEAM_ID
npm run ipad:install
```

`ipad:sim` creates/reuses a dedicated **GraphicLLM iPad** simulator. `ipad:pack` requires a valid Apple development account/team in Xcode and a registered device; it produces a signed `.app`, `.ipa`, and installation helper. It does not publish to App Store or TestFlight. See [iPad build and validation notes](docs/ipad.md).

On iPad, drag a finger on blank space to pan and within material to scroll. Pinch with two fingers to zoom. In **手写**, Apple Pencil draws while finger contact navigates; enable **手指** to draw with a finger. Long-press blank space or tap **⋯** for canvas actions. Exports stay in **On My iPad → GraphicLLM → Exports**, even if the share sheet is canceled. Importing a `.gllm` from Files first saves the current workspace under **Backups**.

## Use

1. Right-click empty canvas space, or use **画布菜单**. Create a blank question, start a regular **AI 对话基底**, or import PDF, Markdown, plain text, and conversation JSON with **添加来源**. A canvas does not require a source.
2. Select text within a source and drag **引用** to empty canvas space. The right-side circular handle references the entire source.
3. Type directly in the new node. Creating a reference never submits a question. Submit with **提问** or Cmd/Ctrl+Enter.
4. Drag another source to a draft to add an input. Drag to an answered node, then press on empty canvas space to place a joint follow-up. Escape cancels pending placement.
5. Use **上下文** to inspect direct selections, shared ancestors, individual branch contributions, and source paths.
6. Use the node menu to archive a node or its exclusive branch. Restore items from the separate **归档** page. Collapse an intermediate answered node to an expandable marker on its connecting arrow.

The selection panel separates **文本**, **矩形**, and **自由** shapes from independent **框选节点** and **框选笔迹** switches. The Pencil palette shares these settings. Text mode selects visible text normally and falls back to a rectangle when the pointer does not select text. Region selection can include nodes and ink together. Their selection uses one action bar, supports moving the group, and can delete it in one undoable operation. Source regions remain referenceable when the gesture does not select an enabled object. Shift-click node headers to select several nodes. Drag headers to move windows, their lower-right handles to resize, and small circles on arrows to adjust routing.

Use **手写** for ink. Enable **识别手势** for closed enclosures and single-stroke arrows: draw the shaft, reach the intended endpoint, and backtrack to draw an arrowhead. Both recognized and dragged arrows use the same destination state machine. Unrecognized strokes remain ink. Undo reverses recognized graph operations and ink. Ink uses a dedicated Canvas 2D layer and perfect-freehand smoothing. Coalesced samples do not trigger React renders or read layout; completed paths are cached. Physical Pencil latency still requires device evaluation.

| Shortcut                                              | Action                                   |
| ----------------------------------------------------- | ---------------------------------------- |
| V                                                     | Selection tool                           |
| H / hold Space / right-drag blank canvas / arrow keys | Pan                                      |
| W A S D                                               | Pan (off by default; enable in **设置**) |
| P                                                     | Pen                                      |
| F                                                     | Fit visible windows                      |
| Cmd/Ctrl + wheel; pinch                               | Zoom around pointer / fingers            |
| Cmd/Ctrl + Z                                          | Undo                                     |
| Shift + Cmd/Ctrl + Z                                  | Redo                                     |
| Escape                                                | Cancel placement or selection            |
| Cmd/Ctrl + Enter                                      | Submit the current draft                 |

Double-click a canvas tab to rename it. The plus button creates a separate canvas.

Each tab has an **×** close button. Closing preserves the entire canvas; restore the last closed tab with the adjacent restore button or Cmd/Ctrl+Shift+T. Closing the final tab opens a new empty canvas. Closed tabs survive restarts and workspace exports.

Regular AI conversation bases support multiple turns with user/assistant message history. Select their text or answers to create independent branches. Branches retain the base conversation version captured when referenced, so later main-chat messages do not silently enter existing branches.

Document and conversation menus offer **窗口化**, **固定左侧**, and **固定右侧**. Each side holds one full-height source; docking a replacement returns the previous source to its floating window. Drag the free edge to resize. Older top/bottom or duplicate docks reopen as floating windows.

PDFs use continuous vertical scrolling with nearby pages rendered on demand. Reading positions persist. Scrolling a side moves only its selected-region branches and their descendants; whole-source references stay independent. Center scrolling advances both documents, with each side stopping at its own boundary. Nodes inheriting selections from both sides, including their descendants, belong to the center and move only with canvas navigation. Their arrow roots still follow the corresponding source selections.

Referenced text and regions retain translucent highlights in their arrow color. The canvas menu provides **引用高亮透明度**, saved per canvas. Floating source arrows follow visible selections and fall back to the node boundary when those selections scroll out of view.

Ink uses a canvas-wide overlay and crosses window boundaries in either direction. Samples over content retain source/page anchors; outside samples remain attached to the canvas. Both portions stay in one stroke and can be undone together.

| Shortcut             | Action                                |
| -------------------- | ------------------------------------- |
| Cmd/Ctrl + T         | New empty canvas                      |
| Cmd/Ctrl + W         | Close the active canvas tab           |
| Cmd/Ctrl + Shift + T | Restore the most recently closed tab  |
| Cmd/Ctrl + C / X / V | Copy / cut / paste selected nodes     |
| Cmd/Ctrl + S         | Save a portable workspace             |
| Ctrl + Y             | Redo, in addition to Cmd/Ctrl+Shift+Z |

Text fields retain native editing and undo. The desktop application fully handles tab shortcuts; normal browsers may reserve Cmd/Ctrl+T/W. Modal dialogs do not pass workspace commands through to the canvas.

Node copies preserve internal references and anchored ink. In the same canvas, unselected upstream nodes remain references to their originals. Across canvases, necessary ancestors are copied as hidden background sources, accessible through context inspection or the archive; unrelated siblings are excluded. Cut marks nodes until paste. Same-canvas paste moves originals; cross-canvas cut archives originals to preserve downstream references. Escape cancels the pending cut. PDF clipboard transfer requires the original assets in the loaded workspace.

## Ink editing and capture windows

Version 0.4 adds a stroke eraser (**E**), rectangle/lasso ink selection, selected-stroke movement, duplication, deletion, and **用笔迹提问**. The selection menu distinguishes selecting content/nodes from selecting ink. Erasing and moving are single undoable operations. Drawing uses a stable brush for live and committed strokes, so ending a stroke does not replace it with a different line renderer. Existing anchored ink remains compatible.

Menus use Floating UI portals, stay in screen coordinates under canvas zoom, flip/shift away from edges, and close on an outside press or Escape. Touch canvas menus open only from a stationary blank-space long press in text-selection mode, or the explicit toolbar menu. Pen/eraser/region selection gestures do not invoke the blank-space menu. Apple Pencil double-tap and squeeze use UIKit's delegate and respect the system's preferred action. Squeeze requires compatible hardware and iPadOS 17.5+.

The sidebar button **打开独立摘录窗口** opens **摘录助手**, a separate Electron window, browser popup, or iPad UIWindowScene. It never runs the main workspace's autosave loop. Paste, choose, or drag in an image, select a crop, then choose **添加图片节点**, **新建问题**, or **提问**. Captured questions have no incoming references; their image is an explicit attachment. A vision-capable model is required to interpret images. The helper displays the resulting answer and can reopen the main canvas.

Desktop Electron can capture the current monitor, hide the helper while taking the snapshot, and show a separate region-selection overlay. macOS requires screen-recording permission. Only an explicit capture-button action requests a screen image. Browser capture uses the browser's display picker and stops all capture tracks immediately after taking one frame. **iPad does not expose a public API for an ordinary app to screenshot another app**: take a system screenshot, copy/paste it or drag it into the helper, then crop. The helper can sit beside a reading app in the system's window/split layout.

On mobile, lasso and region tools accept Pencil input while fingers pan/zoom the canvas or scroll materials. Single taps still select nodes and finger drags on headers still move nodes. The Pencil squeeze palette shares the toolbar's three selection shapes and independent node/ink switches. Node selection works from source content as well as empty space. The explicit finger-ink switch affects drawing/erasing only; it does not turn fingers into lasso input.

Native/desktop capture requests enter a durable inbox and are acknowledged only after the main workspace saves the new node. Capture IDs prevent duplicate insertion after a retry. The helper cannot issue model requests or overwrite the main workspace. Original desktop/iPad `.gllm` files continue to load; updated files also preserve attached screenshots and optional stroke width.

## Models and storage

Version 0.4.2 adds complete Markdown reading bases. Import `.md` or `.markdown` through **添加来源**, file drop, or iPad Files, or paste Markdown and use **预览效果** before adding it. Headings, links, lists, GFM tables/task lists/strikethrough, highlighted fenced code, and inline/display math render in document bases, AI answers, capture receipts, and PDF reading copies. KaTeX and its fonts are bundled for offline use. Embedded raster images display locally; HTTPS images load only after pressing **加载外链图片**. Relative companion-image files are not resolved automatically. `.txt` and the paste dialog's **纯文本** option preserve literal text. `.gllm` retains original Markdown and its format; older sources remain compatible.

Selecting text displays **引用提问** without requiring a pointer release on the canvas. Click it or a whole-source output handle to create and focus a question in visible empty space between fixed panels; dragging still lets you choose its position or add an input to an existing question. The selection identifies the question's focus. The model receives the complete referenced node and its explicit upstream path, while unrelated nodes remain excluded. Arrows and selection outlines render above both floating and fixed source content. Automatic placement keeps the current camera when a visible vacancy exists, and widens the view only when the center is too narrow or full. A wheel gesture that starts on the canvas keeps panning when nodes move beneath the cursor; an idle gap, pointer relocation, or a new press permits a new scroll owner.

The node menu and selection toolbar provide **删除此节点** / **删除选中节点**, separate from archiving. **Cmd/Ctrl+Backspace** or **Delete** removes selected nodes, their connecting references, and attached ink strokes. Existing downstream nodes remain. **Cmd/Ctrl+Z** restores a deletion within the current in-memory undo history. Deleted nodes and undo history are absent from `.gllm`; reopening or importing a workspace resets undo. Text fields keep their native deletion behavior.

New canvases use the smallest available positive **新画布 X** number among currently open tabs. Closed tabs do not reserve a number; reopening an old default title resolves a collision without changing canvas contents. Sidebar action tooltips appear after 100 ms.

The independent capture helper now starts with **同步到当前画布** off. Crops, prepared questions, and answers stay in the helper's separate local receipt store and do not alter the workspace or appear in `.gllm`. Enable the switch to add subsequent submissions to the current canvas. Model requests still use the main window's configured provider and in-memory credentials; the helper does not gain direct credential access.

Without a configured model service, you can still read imported documents, annotate with ink, organize the graph, and inspect existing workspaces offline. To generate new answers, configure **模型设置** with an OpenAI Responses endpoint, a Chat Completions-compatible service, or a local Ollama server (base URL, exact model ID, and API key where required). No particular model or paid service is assumed.

Selected PDF regions include cropped images; the configured model must support image input. Scanned PDFs have a visual-region path, but no local OCR engine is included. A whole scanned document without an image selection is reported as having no embedded text.

API keys remain in process memory and are omitted from local persistence and exports. Model requests are only made after submission. The desktop application sends requests through a narrow, validated main-process bridge; iPad uses a native URLSession stream; browser use requires a service that permits cross-origin requests. HTTPS is required except for loopback HTTP services.

The workspace, original PDFs, quotes, images, layout, ink, references, closed tabs, and visibility states are stored in IndexedDB. **保存与导出**, available in the sidebar and canvas menu, saves a portable `.gllm` file or exports the current canvas to PDF. `.gllm` is a ZIP container with a versioned JSON manifest and original PDF binaries. Older JSON bundles remain importable. Opening a workspace replaces the current workspace; save a backup first. Browser profiles and the desktop application have separate storage. Interrupted answers become retryable after reopening.

PDF export contains the current-view overview followed by paginated complete node text, conversations, references, and region snapshots, including archived/collapsed content. It is a rasterized reading copy at double resolution; `.gllm` retains editable state and original documents. Export does not upload content or require a model service.

## Verify

```sh
npx playwright install chromium
npm run check
npm run test:desktop
```

`check` builds the production renderer, tests graph/context/geometry/protocol/persistence behavior, and exercises real browser interactions with Playwright. `test:desktop` runs an isolated Electron profile in hidden windows and checks undo, workspace switching, and backup restore workflows as well as the production asset protocol, model request bridge, and PDFium pixels. Model tests use controlled responses rather than a paid account. See [implementation and validation notes](docs/implementation.md) for scope and remaining device work.

## Structure

- `src/core`: graph semantics, context planning, arrow rules, geometry, and workspace state.
- `src/services`: PDFium integration, selection geometry, persistence, model protocols, and desktop transport.
- `src/components`: spatial canvas, source/question windows, PDF viewer, and dialogs.
- `electron`: isolated desktop shell and model request bridge.
- `ios/App`: iPad application, native transport, XcodeGen configuration, and native tests.
- `tests`: invariant tests and end-to-end interaction tests.

PDFium is bundled locally through EmbedPDF's open-source engine packages. No CloudPDF server is used. Font fallback network requests are disabled. See [third-party notices](THIRD_PARTY_NOTICES.md).
