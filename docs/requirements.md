# GraphicLLM Product and Interaction Requirements

Updated: 2026-10-28  
Scope: Product intent, user interaction, and context behavior

[中文版](requirements.zh-CN.md)

## 1 Purpose

GraphicLLM is a graph-based AI interaction environment for reading, questioning, and developing ideas. A user can point to specific content in a document or an existing conversation, explore questions in independent branches, and deliberately bring selected material back together.

The primary design objective is to make AI context and interaction follow the user's thinking process. Documents, handwriting, a spatial canvas, and an application shell support that objective. Product requirements and design reasoning must remain separate from implementation architecture and technology selection.

The experience should enable users to:

- Ask about a local passage without losing the surrounding discussion or disrupting other lines of inquiry.
- Explore several questions from the same passage independently.
- Continue from an entire interaction or select a smaller part of an answer for a focused follow-up.
- Combine multiple selected pieces of content into a new question.
- Trace a question or answer back to its sources and upstream context.
- Organize the visible workspace without inadvertently changing what an AI conversation inherits.

An App is preferred as the eventual product form. Relevant usage includes desktop keyboard and mouse, desktop pen-tablet input, and iPad with a stylus. A browser remains a valid reference platform or candidate foundation; the design is not restricted to a website.

## 2 Core concepts

| Concept | Meaning |
| --- | --- |
| Canvas | A spatial workspace containing source windows, interaction nodes, and their relationships. |
| Tab | An entry to a distinct canvas. Different tabs correspond to different canvases. |
| Base window | A source presented on the canvas, such as a document or an existing AI conversation. The user's term is “基底窗口”. |
| Interaction node | A consistent visual container for a question and its associated AI interaction. |
| Selected content | The passage, region, or other portion of a source that the user explicitly identifies. Selection is not limited to entire nodes. |
| Reference arrow | A relationship created from a source or selected content. Its endpoint also controls whether to create a node, add a source, or begin placement of a joint follow-up. |
| Upstream path | The relevant prior discussion and source context from which an interaction inherits. |
| Branch | An independent continuation of a shared source or prior discussion. |

The display container and the unit of reference are distinct: a node can contain substantial content, while a new question may refer to only a selected portion of it.

## 3 Context inheritance and independent branches

### 3.1 Default inheritance

When a user asks about selected content, the selection identifies the focus of the question. Its upstream context provides the background needed to understand that focus.

Different branches are independent by default. They can share the base document or conversation and their common parent path, but they do not automatically inherit the contents of sibling branches.

For example, if a common discussion produces branches A and B, a follow-up within A inherits A's relevant upstream path. The existence or visibility of B does not make B part of that follow-up's context.

### 3.2 Explicit combination

One selected passage can produce several question nodes. Conversely, one new question can inherit from several selected passages or source nodes. These selections can come from different parts of one source or from different base windows on the same canvas.

Combining sources is an explicit user action. The resulting node inherits the selected upstream inputs; the original branches retain their own context relationships.

Common ancestors are shared background. A joint question must preserve the distinction between shared history and the separate contributions of each selected branch.

### 3.3 Layout and visibility

Spatial proximity, moving a node, resizing a source window, adjusting an arrow's route, collapsing a segment, and archiving a node do not themselves change context inheritance.

Multiple base windows may coexist on one canvas. Their presence alone does not merge every source into every question. Context follows the actual references and upstream paths.

## 4 Tabs and multiple base windows

The workspace must support both simple and mixed configurations:

- One document as a base.
- One existing conversation as a base.
- Multiple documents on the same canvas.
- Multiple existing conversations on the same canvas.
- Documents and conversations mixed on the same canvas.

Several base windows can be rendered simultaneously. Users must be able to move and resize them freely. The design must not require all reading material to remain in a permanently pinned side pane.

Users can select content from different base windows and use those selections as inputs to the same question. A base window can also support several independent branches.

Tabs provide access to separate canvases. Each canvas has its own arrangement of base windows, nodes, and relationships. Cross-canvas referencing is not yet specified.

## 5 Selection and handwriting

### 5.1 Selection capabilities

Support text selection, rectangular selection, and custom-shaped or freeform selection. These methods must work with the relevant content in source windows and interaction nodes, including material for which a text-only selection is insufficient.

The interface must distinguish between selecting content inside a node and selecting one or more whole nodes. It must make the selection target understandable without splitting these into two separate tools.

Selecting a whole node and selecting a passage inside it must not accidentally produce the same reference scope. The exact gesture disambiguation is a design detail to validate, rather than a settled requirement.

### 5.2 Two ways to create an arrow with a pen

Pen input must support both of the following:

1. **Dragging an arrow:** use the pen in an equivalent way to a mouse to pull a reference arrow from a source or selection.
2. **Recognizing a hand-drawn arrow:** recognize a manually drawn arrow and interpret its source and endpoint as an interaction.

Recognizing the user's selection frame or enclosure is equally important. The intended flow is to select or circle relevant content and draw an arrow to continue the interaction naturally.

Both input paths must use the same destination rules described below. Hand-drawn arrows must support the interaction, rather than serving only as decorative ink.

### 5.3 Writing experience

Handwriting and annotation should remain comfortable during reading and discussion. Good pen feel matters on desktop pen tablets and iPad. The interface should support writing and quickly moving into a selection-and-arrow question without repeatedly navigating unrelated controls.

Recognition thresholds, the distinction between ordinary ink and an intentional command gesture, correction behavior, and the soft-keyboard response to pen-created nodes remain to be designed and validated.

## 6 Arrow destinations and node creation

Arrow creation is a central interaction. A completed arrow identifies the source and determines the next action through its destination.

| Destination | Required behavior | Placement and focus |
| --- | --- | --- |
| Empty canvas | Create a new blank interaction node that inherits the source. | Create it at the arrow endpoint and give its text input focus. |
| An already-created blank node | Add the new source to that same node so it inherits both upstream inputs. | Reuse the existing node; do not create another node for this addition. |
| A node that already contains an answer | Begin placement of a new joint follow-up using the new source and the answered node as upstream inputs. | After confirming the first arrow, show an outgoing arrow that follows the mouse. Create the new node only when the mouse is next pressed, at that position, then give it text input focus. |

### 6.1 Empty canvas

A user draws or drags an arrow from a selected source into empty canvas space. Once the arrow is completed, a blank node appears at its endpoint. The node already has its source relationship and is ready for the user to type a question directly inside it.

The user can continue drawing arrows from other locations. An arrow to another empty location creates another blank node there and transfers input focus to the newly created node.

### 6.2 Existing blank node

After creating a blank node from source A, the user can draw an arrow from source B into that existing blank node. This adds B as another upstream input. The node now inherits both sources without requiring the user to recreate the question or open a separate input window.

The explicit requirement concerns an existing blank node. Applying the same behavior to a partially typed but unsent draft is a useful extension shown in the mockups, but its exact behavior remains to be confirmed.

### 6.3 Existing answered node

Let A be the new source, B an existing answered node, and C the follow-up to be created.

1. The user draws an arrow from A to B and confirms that arrow.
2. The interface enters a pending placement state. A new arrow extends from B and follows the mouse.
3. C does not exist yet. No new question input is shown during this pending state.
4. The user moves the mouse to choose the new node's location.
5. On the next mouse press, create C at that position and give its text input focus.
6. C inherits A and B as upstream inputs. B's existing answer and context are preserved.

Confirming the first arrow on B must not immediately create C or automatically choose its position. The user explicitly determines the position with the subsequent mouse press.

The specific pen gesture that confirms the first arrow and completes the subsequent placement should preserve this same two-stage interaction. Its exact timing is not yet specified.

## 7 Input inside nodes and spatial control

New questions are entered directly inside the newly created node. A separate global composer, detached question dialog, or additional input window must not be required for this flow.

The new node is blank by default apart from its reference information. Creating a reference does not by itself submit a question. Once the user asks the question, its associated AI interaction is presented in the same node container.

Users must be able to continue from the whole interaction or select content within it for a more focused continuation. The number of conversational turns that one node should contain is not yet fixed.

Nodes and source windows support free spatial arrangement. Both automatic and manual layout are desired, including control over the arrangement of reference arrows. Visual layout changes must preserve the logical context relationships.

## 8 Archiving and collapsing

These are two different presentation operations. Neither operation removes references or excludes content from an otherwise applicable upstream context.

| State | Canvas presentation | Context and references | Recovery |
| --- | --- | --- | --- |
| Expanded | The node or conversation is rendered normally. | Existing relationships apply. | Already visible. |
| Collapsed | Selected intermediate conversations are represented by a compact marker on the connecting arrow. | Preserved. | Click the marker to expand the hidden intermediate content. |
| Archived | Selected nodes or branches are not rendered on the current canvas. | Preserved; archiving does not change eligibility under the original context relationships. | Find the item on the independent archive page and restore its visibility. |

### 8.1 Archive management

Users can archive selected nodes or branches, including temporary tangents. Archived content disappears visually from the working canvas and remains retrievable.

The archive must be a separate page with a list of archived items, similar in organization to an application's archive destination. It must not be managed as an on-canvas archive popup or list overlay.

Restoring an item restores its visible presence. It does not need to reintroduce its context relationships, because those relationships were never removed. An archived node also does not become part of unrelated branches merely because it is archived.

The final requirement is visual-only archiving. Any earlier interpretation that archiving removes content from future context is superseded.

### 8.2 Collapsed intermediate conversations

Users can collapse selected intermediate conversations while keeping their upstream and downstream relationship understandable. The selected segment stays collapsed by default and is represented on the connecting arrow by an expandable marker.

Collapsing should reduce the amount of visible process while retaining access to it. The text and references remain available when the user expands the segment.

## 9 Design review scenarios

These scenarios describe what a concept demonstration should make understandable. They are not a claim that a working implementation already exists.

1. **Local question:** Select a passage in a long document, draw an arrow into empty space, and type immediately in the node created at the endpoint.
2. **Independent siblings:** Create two questions from the same passage. Each continuation shares the relevant common background while keeping its sibling's additional discussion separate.
3. **Focused continuation:** Select a small part of an AI answer and create a follow-up with that selection as its focus and the relevant upstream discussion as background.
4. **Several sources:** Create a blank node from one source, then point another source at the same blank node. The result has both inputs and only one question node.
5. **Further exploration from an answer:** Point a new source at an answered node, confirm, move the following preview arrow, and press the mouse to place a new joint question. The old answer remains unchanged.
6. **Mixed bases:** Arrange multiple documents and conversations in one canvas, resize them, and create a question using selections from different base windows.
7. **Equivalent pen interactions:** Obtain the same destination behavior by dragging with a pen and by recognizing a drawn selection and arrow.
8. **Unambiguous selection:** Select content inside a node and select multiple whole nodes without requiring separate tools for these targets.
9. **Visual organization:** Move or arrange nodes and arrows without changing the context they inherit.
10. **Archive and restore:** Hide a branch, find it on the independent archive page, and restore it while its references remain intact throughout.
11. **Collapse and expand:** Hide intermediate exchanges behind a marker on the connecting arrow and reopen them without changing the context.
12. **Separate canvases:** Switch tabs to work with a different canvas while retaining the single-base and mixed-base workspace options.

## 10 Demonstration and research requirements

Demonstrations should help the user judge the design purpose, thinking process, and operation sequence. UI mockups, images with explanations, or simulated interactions are acceptable. A runnable demo is not required at this stage.

Research should investigate products and projects that address the same or similar needs: local questioning, independent exploration, contextual reading, deliberate combination, and managing the visibility of an evolving discussion. Similar-looking node interfaces or matching implementation techniques are not sufficient reasons to treat a project as relevant.

The search should cover different platforms, including native applications, cross-platform applications, and browser products. It should separately identify:

- Design references that solve related user problems.
- Candidate foundations for contextual chat, PDF reading, annotation, or notebook-style workflows.

Design comparison and foundation selection are separate tasks. This requirements document does not select a framework, model provider, storage system, or base project.

## 11 Interaction details still to validate

The following items have not been fully settled and should not be presented as confirmed requirements:

- **Selection disambiguation:** The mockup proposal uses the drag's starting region to distinguish content selection from whole-node selection. The confirmed constraint is that this must not require two separate tools. Boundary cases still need evaluation.
- **Handwriting interpretation:** How to distinguish an intentional selection-and-arrow gesture from ordinary handwriting or a diagram, and how to correct a mistaken recognition.
- **Draft states:** Whether an arrow entering a partially written, submitted, generating, or failed node should behave like the blank-node case or the answered-node case.
- **Pending placement:** Cancellation behavior and what should happen if the second mouse press lands on another occupied node rather than empty canvas.
- **Pen placement and keyboard behavior:** The pen equivalent of the pending placement sequence, and whether giving focus should show the software keyboard while the user is still drawing.
- **Node scope:** Whether a node normally represents one exchange or a short local conversation containing several exchanges.
- **Archive and collapse scope:** How selecting a branch affects shared descendants or junctions, and whether any collapse should happen automatically.
- **Placement anchor:** Which point on the new node aligns with the arrow endpoint or the later mouse-press location.

## 12 UI reference images

The images below illustrate the interaction concepts. Written requirements govern the behavior; incidental toolbar details, colors, and example content in the images do not establish additional requirements.

### Multiple sources on one canvas

The active tab contains freely positioned document and conversation windows. Two selected sources feed one blank node with an in-node input. A third source can remain on the same canvas without being included in that question.

![Multiple document and conversation windows feeding an in-node question editor](assets/multiple-base-canvas.png)

### Arrow destinations and user-controlled placement

The third row shows the final two-stage rule: confirm the arrow on an answered node, let the outgoing preview follow the mouse, then create the new node only on the next mouse press. The second row illustrates the proposed extension to a partly typed draft; the explicitly confirmed case is an existing blank node.

![Arrow destination states including pointer-following placement before node creation](assets/arrow-placement.png)

### Independent archive page

The archive is a separate list page with restoration actions. Its contents remain referenced even while they are hidden from the working canvas.

![Independent archive list page with restore actions](assets/archive-page.png)


## 13 Confirmed follow-up corrections (2026-10-28)

The following requests extend the original requirements:

- Support Ctrl on Windows and Cmd on macOS for undo, new canvas tab, restore a closed tab, close a canvas tab, and copy/cut/paste selected nodes. Canvas tabs also need a visible mouse-operated close control.
- Handwriting must continue across the boundary between node/source interiors and the surrounding canvas in either direction.
- Put automatic layout and source creation in a right-click menu on empty canvas space. Remove the redundant action row beneath the tabs.
- Allow empty canvases and independent question nodes without an upstream source.
- Provide a regular, ongoing AI conversation base, rather than only a static imported transcript. The original discussion treats document reading and normal AI conversation as equally important starting points.
- Let each document or AI conversation base use either a freely positioned window or a panel fixed to the left, right, top, or bottom edge. Its free edge remains resizable.
- Provide an editable, saveable workspace format and a PDF export option.

Implementation conventions for clipboard dependencies, tab recovery, conversation snapshots, and PDF layout are recorded separately in [implementation.md](implementation.md).


## 14. iPad version request (2026-10-28)

The user requested an iPad version. Version 0.3.0 provides a native iPadOS application containing the existing workspace, with touch/Pencil input, local PDF rendering, Files import, system file sharing/export, native streaming model connections, orientation/window resizing, and hardware-keyboard canvas commands. The portable `.gllm` format remains compatible with desktop. Delivery includes a device build signed for the registered iPad and reproducible source/build instructions. App Store publication and cloud synchronization are outside this request.


## 15. Touch, ink editing, and independent capture window (2026-10-28)

The user reported severe iPad handwriting latency/jitter, missing eraser and ink selection, nonstandard dropdown dismissal, misplaced tap feedback and menus, and possible touch-context-menu conflicts. They requested Apple Pencil double-tap/squeeze compatibility and recommended established open-source interaction libraries where useful.

The user also requested a separate window usable beside another app, with region capture, image insertion as a sourceless node, and question creation/submission across supported platforms. Version 0.4 implements this as the independent capture helper. Desktop capture can request a screen snapshot and region selection. iPad uses system screenshots supplied through paste/drag/picker because ordinary public iPadOS APIs cannot screenshot adjacent applications. The application must preserve existing workspace data when updating.


### 15.1 Mobile input clarification

When using Pencil, lasso and region tools should operate through Pencil input. Fingers should pan, zoom, and scroll, while retaining single-node tap selection and node dragging. The Pencil squeeze menu should include node lasso. Version 0.4.1 implements this routing and a dedicated whole-node lasso.

## 16. Markdown and workspace refinements (2026-10-30)

- Markdown documents must render and be usable as reference bases.
- Permanent deletion is distinct from visual archiving. Deleted nodes are absent from `.gllm`; session undo can restore them, but reopening cannot. Cmd+Backspace and Delete should invoke deletion outside text editing.
- Text selections must directly create focused questions. The selection identifies what the question is about; the model also receives the full node content and applicable explicit upstream context.
- Clicking a reference action without dragging should create a question in available space automatically. Dragging retains explicit placement.
- Arrows and selection outlines must remain visible above node content.
- Sidebar action names should appear with a shorter hover delay.
- The independent capture helper must default to no canvas synchronization, with a switch to enable it.
- New default canvas numbers must use the smallest free positive number among currently open default-named canvases, rather than total historical canvas count.
