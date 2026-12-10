# Implementation decisions and validation

Date: 2026-10-30

## Scope and architecture

The repository initially contained requirements, UI references, and a renderer evaluation, without application code or an existing framework. This implementation chooses React and TypeScript for the interaction layer, Electron for desktop packaging, and EmbedPDF's PDFium worker engine for PDF rendering and text geometry. The same renderer runs in a browser for development and touch-device evaluation. This is an implementation choice, not a retroactive change to the product requirements.

PDF rendering runs in a worker. The WASM engine ships with the application; document bytes stay local until the user submits selected context to a configured model endpoint. Each PDF window owns a separate document handle and independent page, zoom, rotation, and scrolling state. Handles are closed when windows unmount. Only the active page of each mounted PDF window is rasterized.

An interaction node represents one question and one answer. Regular conversation bases support multiple turns and freeze their history in outgoing references. Later main-chat messages do not change an existing branch. Document sources and answered interaction nodes remain immutable as context contributors. References carry the source identity, selection kind, original quote, page index, text offsets, normalized unrotated page geometry, optional polygon, and optional region image. Image snapshots preserve figures and scanned content. Ordinary text offsets support relocation after text reflow.

## Graph semantics

The logical graph consists of each node's incoming references. Position, window size, arrow control points, collapsed flags, and archive timestamps are presentation fields, never context eligibility rules.

Context traversal visits only incoming references. An unrelated base or sibling branch cannot enter a request just because it is visible, nearby, or archived. Joint questions have one entry for each shared ancestor, distinct contributions for each selected input, and the complete source path for each contribution. The user can inspect this structure before submitting. Quotes and images from earlier upstream selections remain available to later continuations.

The arrow reducer has three results:

- Empty space creates a draft with empty question and answer fields at the endpoint.
- A draft destination receives additional deduplicated references without losing typed text.
- An answered destination returns a pending placement description without modifying the graph. Only a later pointer press on empty space commits the new joint question.

Input validation rejects missing sources, unfinished question sources, invalid destination states, self-links, and cycles. The persisted workspace validator rejects duplicate IDs, missing or cross-canvas references, invalid geometry, unsupported versions, and unsafe image URLs.

## Decisions for previously open details

These are reversible product conventions for this version, not confirmed requirements beyond the original document:

| Open detail                      | Implemented convention                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Selection target                 | The drag's starting surface distinguishes content from whole windows. One selection menu exposes text, rectangle, and lasso shapes for both targets.               |
| Partial drafts                   | Additional references are allowed before submission, preserving typed text.                                                                                        |
| Generating / failed destinations | Reject new inputs. Stop/retry/edit remains explicit.                                                                                                               |
| Pending cancellation             | Escape or the banner's close button cancels without graph changes.                                                                                                 |
| Occupied placement position      | Keep waiting and request an empty position.                                                                                                                        |
| Placement anchor                 | Top-left of the newly created node.                                                                                                                                |
| Node scope                       | One question and answer per node; follow-ups create new nodes.                                                                                                     |
| Branch archive                   | Include the explicitly selected root and descendants whose every incoming source is inside the selection. Stop at junctions with outside parents.                  |
| Collapse scope                   | Explicitly selected answered intermediate nodes only; never automatic. A fallback expand-all control keeps hidden segments recoverable.                            |
| Ink interpretation               | Recognition is an opt-in switch within the pen tool. Closed enclosures and single-stroke arrows with a backtracking head are recognized. Other strokes remain ink. |
| Pen focus                        | Use pointer events and focus the new input. Software-keyboard behavior is left to the host and requires iPad validation.                                           |
| Generation and undo              | Disable graph undo/redo while a request is active to avoid restoring an inconsistent streaming state.                                                              |

## Persistence and model transport

IndexedDB stores the current versioned workspace and original PDF blobs. Writes are serialized; save errors are visible. Imported bundles are validated before a transaction commits their workspace and assets. API credentials are kept separately in React memory. Generated text is saved incrementally. A persisted `generating` status becomes a retryable error on load and retains received text.

Both supported model protocols use server-sent events with UTF-8 decoding across arbitrary chunks. The parser handles CRLF, comments, multiple data lines, and termination events. Failed requests, incomplete responses, output truncation, timeouts, and user cancellation remain visible in the question node. The application never silently substitutes a demo response for a failed remote request.

The desktop shell uses context isolation, disabled Node integration in the renderer, a sandboxed preload, a constrained asset protocol, a content security policy, external-navigation controls, and narrow model and native-edit IPC interfaces. The model bridge validates its caller, endpoint scheme, loopback exceptions, path suffix, and payload size. Redirects are not followed by the bridge.

Official protocol references used during implementation:

- [Image inputs and vision](https://developers.openai.com/api/docs/guides/images-vision)
- [Responses text delta events](https://developers.openai.com/api/reference/resources/responses/streaming-events#response.output_text.delta)

## Validation coverage

Unit tests cover sibling exclusion, deduplicated shared history, distinct same-source selections, visibility-independent inheritance, source validation, cycles, all destination states, exclusive branch scope, collapsed-edge projection, page rotation, conservative gesture classification, SSE fragmentation, image payloads, failures, and persistence recovery.

Browser tests exercise actual pointer dragging, focused in-node input, multiple sources, two-stage placement, Escape cancellation, focused answer selection, demo streaming, archive/restore on a separate page, collapsing and expanding, independent tabs, text-source import, content rectangles versus whole-node marquee, pen recognition, PDFium rendering with real pixel assertions, page rotation, region-image snapshots, persistence, remote-protocol failure/retry, credential exclusion, and workspace export/restore. Screenshots are generated under `test-results/` for visual inspection.

The initial release passed 28 unit tests and 17 end-to-end scenarios. The follow-up adds unit and browser coverage for tab recovery, clipboard dependency mapping, free questions, live conversation history, docking, boundary-crossing ink, and PDF export. This includes browser-simulated pen pointer events, a two-finger pinch, multiple PDF views, and PDF files with intrinsic rotation metadata. These simulated inputs establish interaction equivalence, not physical pen latency or iPad keyboard behavior. The dependency audit after updating Electron and Vitest reported zero known vulnerabilities.

The macOS desktop smoke test also passed with an isolated profile: production assets loaded from the application protocol, the renderer had no Node.js access, the model bridge streamed a response from a local HTTP test service, and a local PDF produced visible colored pixels through PDFium. The test did not send data to a paid provider or modify the user's normal application profile.

## Remaining device and product evaluation

- The iPadOS package and simulator checks are implemented in version 0.3.0. Physical Apple Pencil latency, pressure behavior, and real-device multitasking still require hardware evaluation; simulated inputs do not establish handwriting quality.
- Recognition currently supports deliberate single-stroke arrows, not arbitrary diagrams or multi-stroke handwriting interpretation. Keep recognition off for ordinary writing and use Undo to correct recognition.
- Embedded text extraction follows PDFium's reading order. Chinese line breaks, multi-column papers, unusual crop boxes, and PDFs with missing embedded fonts still need a representative document corpus. Network font fallback is disabled; documents relying on unembedded regional fonts may render incompletely.
- Password-protected PDF import does not yet expose a password-entry flow. Rendering errors are reported without replacing existing sources.
- Entire source text is sent along the actual upstream paths. There is a visible 24 MB request-size guard, but no token budgeting, automatic summarization, or model-specific context-window estimator.
- Imported conversation JSON supports a `messages` array or a top-level message array of text `role` / `content` objects. Vendor-specific conversation exports require conversion to that format.
- There is no collaboration server, cloud synchronization, cross-canvas reference mechanism, or App Store distribution. These were not specified as confirmed requirements.
- API behavior is verified with controlled streams and a local mock service, without using a paid account or claiming answer quality from a live provider.

## Follow-up behavior and persistence

The redundant action row is removed. Empty-space context menus and a toolbar overflow button expose source import, free questions, regular conversation bases, automatic layout, paste, and file actions. The toolbar button keeps these actions accessible without a mouse right button.

Tabs have separate persisted open/closed state. Closing retains the canvas and its assets; a stack records restoration order and former tab positions. Graph undo preserves current tab navigation. Native Electron accelerators route tab commands and graph undo to the application; text-field undo is delegated back to Chromium. Copy/cut/paste use native clipboard events with a validated custom node MIME payload and a readable plain-text fallback. A cut is committed only on paste. Cross-canvas transfer duplicates required ancestors as archived background sources and archives cut originals, maintaining all existing downstream references. Transferred PDF assets are reused from the workspace store.

Regular conversation bases send role-preserving user/assistant histories for subsequent model turns. Imported transcript text is retained as a prefix. Outgoing references store a conversation snapshot; context traversal uses that snapshot even if the base later continues. Older references without a snapshot are frozen before the first subsequent main-chat turn.

Fixed panels are rendered in a screen-space layer while the ordinary graph remains in world coordinates. Edge anchors and hit testing project panel locations into world coordinates. The free-edge resize changes only dock thickness; the original floating rectangle is retained. As of 0.4.4, only left/right docking is supported and each side holds one source. Ink is rendered above both layers. Each captured sample may carry a normalized source/page anchor, so one stroke can mix attached and free canvas samples without being clipped at the window boundary.

The `.gllm` container stores a JSON manifest and original PDF binaries in ZIP entries. Imports bound expanded entry sizes and validate the complete workspace before committing. Legacy JSON files are still supported. PDF export renders an overview plus paginated complete text and referenced region images, including archived/collapsed nodes. The resulting A4 reading copy is rasterized at double resolution; it is not an editable or text-searchable replacement for the `.gllm` project. Large PDF sources contribute extracted text, not a full-resolution reproduction of every original page. Original PDF binaries remain in the project.

PDF visual verification found and corrected a missing SVG fill attribute in the overview arrows. The sample export contains four A4 pages with Chinese text, page numbering, complete source and answer text, and no clipped body text. The desktop test now also exercises actual Cmd keyboard input for tab close/reopen, node copy/cut/paste, and native text undo/redo in an isolated profile.

Final follow-up validation passed: 36 unit tests, 24 browser end-to-end scenarios, and the desktop smoke test including native clipboard/accelerators, text undo, actual PDF download, `.gllm` download with original assets, and credential exclusion. The dependency audit reported zero known vulnerabilities. Version 0.2.0 was packaged locally for macOS Apple Silicon.

## iPadOS release 0.3.0

The Capacitor iOS target packages all renderer/PDFium assets locally. `GraphicLLMViewController` registers a narrow native plugin. `ModelStream` uses ephemeral URLSession requests with ordered raw-byte chunks, cancellation, status propagation, and no redirects. HTTPS is required except for loopback; credentials, query strings, fragments, unsupported endpoint paths, and control characters in keys are rejected. API keys remain memory-only. The JavaScript adapter retains the existing Responses/Chat SSE parsers.

Files imports use coordinated, security-scoped reads and the existing validators; external documents are read into app storage without changing the originals. Native workspace imports write a recovery backup before replacement. Exports write to Documents/Exports and then present the iPad system share sheet; canceling sharing leaves the saved file available. Workspaces, original PDFs, and snapshots remain in local IndexedDB between launches. The app does not synchronize storage with the desktop automatically.

Coarse-pointer controls have larger targets and safe-area padding. Finger navigation and Pencil ink have separate pointer ownership; a palm cannot cancel or extend an active stroke. Two-finger pinch cancels a pending single-finger gesture, and additional contacts are ignored. The optional finger-ink button restores touch drawing. Empty-space long press opens the same canvas menu as desktop right click. Keyboard/viewport changes reveal the focused floating editor by adjusting the viewport rather than moving the node itself. Native Cmd+T/W/Shift+T/S commands supplement WebKit's normal text editing and existing graph shortcuts.

The target is iPad-only, requires iPadOS 17+, supports all four orientations and window resizing, declares the `.gllm` document type, exposes its Documents folder through Files, and includes the filesystem privacy manifest. `scripts/ipad.mjs` provides reproducible simulator, test, device packaging, and installation commands. Generated production assets are copied by Capacitor; native source/target structure is regenerated from `ios/App/project.yml`.

See [the iPad report](ipad.md) for exact validation coverage and development-signing limitations.

Final iPad validation passed 40 JavaScript unit tests, 24 desktop-browser scenarios, 6 iPad WebKit scenarios, 7 native XCTest integration/UI checks, and the Electron smoke test. Inspection of actual iPad PDF output exposed WebKit dropping nested images in SVG foreignObject rendering. The native export now uses a WKWebView canvas snapshot and HTML canvas page rasterization; verified output includes both the live PDF overview and complete text. Native PDF tests retain rendered-page attachments and assert the overview is not blank. Dependency audit reports zero known vulnerabilities.

## Ink and independent capture release 0.4.0

The previous ink implementation copied the full point list into React state on every pointer event, queried source layout for every coalesced sample, and rendered a separate SVG line for each segment. This made rendering work grow with both sample frequency and existing ink. The replacement buffers coalesced samples, captures source/clip geometry once at gesture start, and paints a separate live Canvas 2D layer once per animation frame. `perfect-freehand` supplies pressure-aware smoothing. The committed layer caches Path2D geometry per stroke and invalidates anchored geometry when source layout changes. Live and committed strokes use the same brush end behavior. Data is committed and autosaved at stroke completion, preserving immediate save semantics.

Ink erasing uses swept segment hit testing so a fast eraser cannot skip a stroke between events. Rectangle/lasso ink selection is distinct from source selection, supports move/copy/delete, and can rasterize selected ink into a sourceless image question. Source/page anchoring is retained when moving or copying visible ink. Hidden segments are not discarded. Tool actions remain undoable in one step.

Floating UI handles menu placement and viewport collision. Menus render outside transformed node layers. A capture-phase outside-press adapter handles the canvas's intentionally stopped pointer propagation; Escape dismisses menus. Native tap highlights and sticky touch hover fills no longer create misplaced gray highlights. Long-press context menus are restricted to blank-space text-selection mode. Native `UIPencilInteraction` maps the user's double-tap/squeeze preferences to eraser, previous-tool, or palette actions; disabled/system-shortcut preferences are not intercepted.

The independent capture helper is a separate process-isolated Electron renderer, browser popup, or iPad scene. The iPad scene's role is injected at document start into the actual Capacitor user-content controller, before the renderer chooses its root. Only one native scene runs the main workspace; the helper never initializes or autosaves the workspace store. Each iPad window uses its own UIKit keyboard layout guide rather than resizing all WebViews from a global key-window frame.

Desktop screen capture uses Electron desktopCapturer and a temporary monitor overlay; automated checks substitute a controlled image and never record the developer's screen. Browser capture uses getDisplayMedia and immediately stops every track after one frame. iPad supports user-provided screenshots via paste, drag, and the image picker; it does not attempt private cross-app screen-capture APIs or continuous recording. Apple Pencil hardware gestures require actual compatible hardware for final evaluation.

Capture delivery uses atomic files in an app-local inbox on native/desktop and IndexedDB plus BroadcastChannel in the browser. Main-window acknowledgment follows durable workspace persistence. Stable capture IDs make retries idempotent. The helper reads saved results without modifying workspace state and stops polling after completion. Screenshot nodes can be materials or questions with no references; attachments enter both supported model request formats along explicit upstream paths, excluding unrelated images. PDF/.gllm exports retain the images. Model credentials remain confined to the main window's memory.

Validation adds stroke sweep/selection and image-context unit tests; menu dismissal/placement, sampled-ink DOM/layout work, eraser/selection operations, and independent capture-to-answer browser tests; native Pencil event routing and actual two-scene capture handoff; and a desktop capture smoke test with a controlled screen source and IPC sender checks. The performance regression dispatches 1,200 samples and verifies zero layout reads during sampling and zero non-canvas DOM mutations. This measures the removed JavaScript bottleneck, not physical Pencil-to-pixel latency.

Final 0.4 verification: 45 JavaScript unit tests, 29 distinct browser scenarios (the original 24 plus 5 ink/capture scenarios), 6 iPad WebKit scenarios, and 8 native XCTest checks passed. Both Electron smoke flows passed, including the controlled screenshot overlay. Native visual inspection additionally caught double keyboard compensation; the outer WKWebView viewport is now pinned and the focused editor's visible region is kept above the keyboard. Native UI tests assert editor position after rotation. The dependency audit reports zero known vulnerabilities. These checks do not measure physical Apple Pencil latency.

## Mobile refinement 0.4.1

The user clarified that selection tools should belong to the Pencil while fingers remain navigation input, with single-node tapping and node-header movement as exceptions. Pointer routing now resolves interactive controls and finger header drags before canvas tools, then routes remaining touch input to canvas pan or document scroll regardless of the selected lasso/region mode. Pencil and mouse retain tool dispatch. Dedicated node lasso ignores content surfaces and selects whole nodes. The shared Pencil squeeze palette includes this tool. Three additional WebKit scenarios verify the new separation and the native scene test verifies palette activation. Existing ink/capture behavior remains in place.

## Markdown and workspace interaction release 0.4.2

Markdown files are document bases. Both `.md` and `.markdown` imports retain original source text, and pasted material has a Markdown/plain-text choice and preview. The shared memoized ReactMarkdown renderer adds GFM, local KaTeX with bundled fonts, explicit-language code highlighting, scoped heading navigation, and embedded raster images. Remote HTTPS images require a load button; companion relative image files are reported as unresolved. Raw HTML remains text, unsafe URL protocols remain inert, and KaTeX trust stays disabled. The pinned KaTeX override uses the patched 0.18 release line for both the renderer and math tokenizer. Plain-text files use preserved whitespace. Optional document-format metadata is validated; legacy nodes retain their original Markdown rendering behavior.

Wide tables, code blocks, and display math can scroll horizontally on touch without moving the canvas. Vertical motion still scrolls the enclosing material. MathML and image controls are excluded consistently from reference text offsets so accessibility output and image loading cannot shift citation anchors. Formulas retain MathML for assistive technology. PDF reading copies share the renderer, wait for local fonts, and preserve plain-text whitespace.

Text selection changes expose reference actions even when native selection does not produce a canvas pointer-up. Clicking a source/reference action creates a focused draft at a collision-free position near the inputs; a movement threshold retains explicit drag placement. Keyboard activation follows the same creation path. Existing windows do not move. Selection is the question focus, while the request includes full referenced-node content and explicit ancestors; this scope is stated in both serialized context and model instructions. Unrelated branches stay excluded.

Permanent deletion removes selected nodes, references to them, and attached ink strokes in one undoable graph operation. It also cancels active interaction and generation for the removed nodes. Downstream nodes remain, with the deleted links removed. The existing bounded in-memory undo stack can restore the operation during the session. Persistence and `.gllm` contain only the resulting workspace; neither stores deletion tombstones or undo history. Reopening or importing resets undo. Node menus, multi-selection controls, and archive entries expose deletion separately from archiving. Cmd/Ctrl+Backspace and Delete act on selection and preserve native text-field editing.

Persistent edges, live gestures, and the active selection outline now live in canvas-level layers above floating and docked windows. These layers ignore pointer hits except explicit routing/collapse controls. The selected-source popover is also in screen space, removing transformed-parent occlusion. Sidebar tooltips use Floating UI with a 100 ms hover delay, keyboard focus, and viewport collision handling.

Default canvas titles use the smallest unused positive number among open default-titled canvases. Closed tabs do not reserve a number. Reopening a conflicting default title selects a free number while keeping its contents and identity.

Capture helpers start with synchronization disabled. They explicitly send `syncToCanvas: false`; the main window runs any model request with its current provider and in-memory key, then stores the receipt in a separate local capture database. It never adds a node, changes canvas focus, or writes a helper receipt into the workspace. The helper can retain/crop/edit an image and display a streamed answer. Enabling synchronization affects subsequent submissions and retains the original durable workspace handoff. Older inbox entries without the flag retain their previous behavior. Electron and native validation preserve/check the flag. Independent receipts are excluded from `.gllm` exports and graph undo.

Release verification passed 53 JavaScript unit tests, 35 browser scenarios, 10 iPad WebKit scenarios, and 9 native XCTest checks. Native coverage includes real `.markdown` Files import with bundled math/code rendering and whole-source reference creation, plus a detached capture followed by opt-in canvas synchronization. This caught and corrected a missing synchronization flag in the native plugin's handoff serialization. The original simulator's BackBoard/Metal system process crashed during scene activation; the complete native suite passed on a fresh project-specific iPad simulator (`F1A6781F-5F5F-4926-9BBB-4291D23D7323`). Both Electron smoke flows and the packaged Mac smoke passed. Formatting, production builds, and the dependency audit passed, with zero known vulnerabilities. Physical-device installation of 0.4.2 was not performed.

## Orthogonal selection controls 0.4.3

Selection now has only three shape values (`text`, `rect`, `lasso`), alongside independent node and ink inclusion flags. A shared `SelectionOptions` component renders native radio inputs and switches in the toolbar popover and Pencil palette. Changing a filter does not change the shape. Both filters may be enabled together. The old specialized shape variants and the menu's instructional paragraph are removed; the app does not display the user's request as an operating requirement.

Text hit testing checks the visible character range returned by platform caret APIs, because those APIs otherwise snap whitespace and images to adjacent text. A gesture starting on a glyph keeps native text selection. Blank starts create a rectangle immediately; a pending native drag without a nonempty text selection falls back after the browser's default selection update. Text releases outside the canvas, cancellation, Escape, source references, and synthetic Pencil input are handled explicitly. Fingers continue to navigate rather than draw selection regions.

Region gestures snapshot their inclusion flags and ink geometry. Enabled nodes and strokes can be selected together; material regions remain referenceable when no enabled object is chosen. Small regions started inside material do not automatically capture the entire source window. One selection toolbar replaces overlapping node/ink action bars. Mixed movement uses a single history checkpoint and reanchors moved ink against the final node geometry. Mixed deletion removes nodes and selected independent strokes in one undoable change.

Validation passed 53 unit tests, 39 browser scenarios, 10 iPad WebKit scenarios, and 9 native XCTest checks. New browser coverage uses actual mouse glyph selection, immediate whitespace rectangle fallback, independently enabled filters, shared Pencil controls, and mixed anchored/free ink movement and deletion with one-step undo. The native suite exercises the new Pencil panel directly. Physical Pencil feel is not inferred from simulator input.

The 0.4.3 desktop capture smoke, source desktop smoke, packaged Mac smoke, formatting checks, and signed iPad package verification also passed. Mac and iPad update artifacts are available under `release/`; no physical-device installation was performed.

## Continuous reading and scroll ownership 0.4.4

PDF documents render a continuous vertical sequence of page frames. Nearby pages load raster and text layers through an intersection observer; distant canvases release their bitmap storage while retaining page geometry for reference relocation. Rotation and zoom apply to the sequence. The page indicator follows the viewport center. Per-node scroll positions persist in the workspace; legacy page indices restore an equivalent initial reading position. Source/page keys distinguish handwriting anchors across all simultaneously mounted pages.

Docking is limited to one full-height source on each side. Selecting an occupied side releases the previous panel while retaining its floating rectangle. Validation migrates older top/bottom and duplicate docks to floating windows without removing content or references. The free edge remains resizable.

Selected-region references establish a scroll owner. Descendants inherit the union of upstream owners, while whole-source references to a dock do not establish ownership. A branch with one owner moves by that document's actual scroll delta, converted from screen pixels through the canvas zoom. A branch with both owners belongs to the center; independent side scrolling never moves it. Joint descendants inherit the same rule. A compact joint badge identifies this state.

Center wheel/drag navigation advances both docked documents and the graph in one update. Each document reports its actual clamped distance. Single-owner branches compensate for global vertical pan so they stop with their own document at either boundary; other branches continue. Side scrolling changes only that side and its owned branches. Routed arrows move with their targets. Navigation does not create undo entries, and history recovery preserves current reading positions and boundary compensation.

Floating arrows anchor to the visible selection geometry. A fully clipped selection uses an automatic node-boundary anchor toward the destination. Docked selection anchors retain their content height while scrolling, including outside the panel viewport. Persistent text-line, rectangle, and free-region overlays share a stable reference color with arrowheads and reference chips. Highlight opacity is adjustable per canvas and survives saving/reopening. Text offsets resolve against rendered text after reflow; geometry and highlighter elements are excluded from citation offsets.

PDF asset records now use ArrayBuffer storage to avoid a WebKit IndexedDB Blob-preparation failure exposed by the continuous-document test. Asset reads remain compatible with older Blob records. Portable imports convert the assets before starting the atomic write transaction, and exported `.gllm` files retain the original PDF bytes. Browser validation covers both stored representations.

Validation passed 58 JavaScript unit tests, 46 browser scenarios, 12 iPad WebKit scenarios, and 9 native XCTest checks. New coverage exercises independent side scrolling, top/bottom clamping under center navigation, joint descendants, whole-source independence, floating anchor fallback, stable highlight colors, saved transparency, long-document lazy rasterization, page-specific ink, and citation relocation. Native validation imports a three-page PDF through Files, scrolls continuously, exports the workspace, restores the reading position, and exports a PDF reading copy. Both Electron smoke flows and the packaged Mac smoke passed. The native result bundle is `build/ipad-test-1793411943731.xcresult`. No physical-device installation was performed.

The 0.4.4 device package uses build 8 and the existing registered-device development profile. Code-signature checks and SHA-256 verification passed. The Mac and iPad packages contain the same verified renderer bytes. The local signing profile expires on 2026-11-04 at 06:57:24 UTC.

## Visible reference placement and continuous navigation 0.4.5

Reference clicks now search inside the current central viewport, excluding fixed panels and the toolbar/action/control margins. The search considers obstacle boundaries and the live viewport transform rather than stored source rectangles or unbounded negative rows. Both whole-source and selected-text actions share this path. Docked input anchors are reprojected when fitting a narrow center. Existing nodes remain in place; an available visible vacancy preserves the camera. If the center cannot fit a question or is full, placement widens the view and reveals a vacant position.

Wheel navigation retains the owner chosen at the beginning of a scroll stream. Moving canvas content beneath a stationary cursor no longer transfers the operation into a node. The stream ends after a 220 ms idle gap, a deliberate cursor relocation, a new pointer press, zoom, or loss of focus. Material-started scrolling keeps native behavior within its original container and continues in that container when the target changes. Existing touch capture continues to own finger pans across fixed panels.

New tests cover both dock sides after scrolling, whole-source and text-selection clicks, obstruction avoidance, transformed viewports, narrow centers, full views, wheel ownership and release, and finger crossing into a fixed source. The native Markdown integration test now docks a long material, scrolls it, creates a whole-source question, and checks that its complete window is visible beside the source.

On mobile, reference placement remains pending briefly while the software keyboard settles. Focus/viewport changes refine only the new question's position and fit its complete window, rather than revealing only the textarea. Pointer navigation, scrolling, Escape, and loss of focus release that pending adjustment. The refinement does not add a history checkpoint or rearrange existing node coordinates. The native test exposed the keyboard-resize case and now verifies the complete window with space for controls.

Verification passed 62 unit tests, 51 browser scenarios, 14 iPad WebKit scenarios, and 9 native checks. The updated placement/keyboard browser scenarios were repeated after the native refinement. Both Electron smoke flows passed. The iOS 27.0 simulator runtime could not boot, so native validation used a separate iPad Pro 11-inch M4 simulator on iPadOS 26.5 (`7B6EAFAB-B128-4EB3-A2D6-566B6C24EA0A`). The UI test locates menu entries by accessible label across system role differences. The successful result bundle is `build/ipad-test-1793414159308.xcresult`; logs are under `output/ipad-0.4.5-*`. No physical-device installation was performed.

On 2026-10-31, the user requested physical installation. Version 0.4.5 (build 9) was installed over 0.4.1 on the registered iPad and launched successfully. Persistent application directories were backed up before installation; protected system launch snapshots were excluded after the full-container copy failed. A post-update WebKit storage copy retained the prior workspace record and all 14 previously observed identifiers. The device was not uninstalled or reset. Evidence is recorded under `output/ipad-0.4.5-install.json`, `output/ipad-0.4.5-device-launch.json`, and `output/ipad-0.4.5-data-verification.json`.
