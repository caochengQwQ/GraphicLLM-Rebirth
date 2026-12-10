# PDF Renderer Evaluation for GraphicLLM

Reviewed: 2026-10-28  
Status: Documentation and license review, without device benchmarks

Related requirements: [English](requirements.md) · [Chinese](requirements.zh-CN.md)

## Recommendation

Shortlist **pdfrx with PDFium** for a cross-platform App if Flutter is acceptable, and **EmbedPDF's headless SDK with PDFium** for a web-technology interface that may also be embedded in an App. Keep **PDF.js** as an alternative for a customizable browser-based viewer. These are conditional recommendations, not a decision about the product's implementation stack.

pdfrx and EmbedPDF are different integration layers around PDFium, not two independent rendering engines. Their relevance comes from the selection, geometry, overlay, and viewer controls they expose to the application.

For an Apple-specific implementation, **Apple PDFKit with PencilKit** is a useful comparison candidate for the iPad experience, but it does not satisfy the preference for an open-source rendering foundation. **MuPDF** is a capable open-source engine to consider when its AGPL or commercial licensing model is acceptable.

## Selection criteria derived from the requirements

The PDF component needs to provide more than a rendered page:

1. **Selected text and location:** expose the selected text together with page identity and geometry so a reference arrow can point back to its source.
2. **Regional content:** allow rectangular and freeform regions to remain aligned with the PDF when its window moves, resizes, scrolls, zooms, or rotates.
3. **Control over interaction:** allow GraphicLLM to coordinate content selection, whole-window selection, handwriting, and arrow gestures without imposing two different selection tools.
4. **Independent document views:** allow multiple source windows with separate navigation and selection states on one canvas.
5. **Overlay support:** allow highlights, selection boundaries, ink, and source handles to be drawn over pages.
6. **Appropriate platform reach:** support the selected desktop and iPad application approach rather than determining that approach by accident.

PDF rendering, text extraction, ink capture, and interpreting an arrow as a command are separate capabilities. None of the reviewed documentation establishes GraphicLLM's complete arrow-to-node behavior as an existing feature.

## Candidate comparison

| Candidate | What it provides | License reviewed | Fit for GraphicLLM | Main qualification |
| --- | --- | --- | --- | --- |
| pdfrx with PDFium | Flutter viewer widgets and a lower-level PDF engine API | pdfrx MIT; PDFium and bundled dependencies retain their own notices | Strong App candidate when Flutter is acceptable; text geometry and page overlays are relevant to anchored references | Custom pen interaction and simultaneous-window performance still need testing |
| EmbedPDF headless SDK with PDFium | Web viewer components, selection, annotations, and document-scoped plugins | Current SDK Apache-2.0; separate CloudPDF server FCL-1.0-ALv2 | Strong web-technology candidate; explicit support for independent document viewports | A web-based viewer does not establish native-quality iPad pen behavior |
| PDF.js | PDF rendering, text/display layers, and viewer source | Apache-2.0 | Useful when controlling the web viewer and its interaction layers is the priority | Source-region anchoring and GraphicLLM gestures require application work |
| PDFium directly | Lower-level rendering and text/annotation APIs | BSD-style project terms plus additional license material and dependency notices | Appropriate when the application needs its own native integration layer | More viewer and interaction behavior must be supplied by the application |
| MuPDF | Rendering engine, structured text, selection geometry, and PDF manipulation | AGPL or commercial license | Technically relevant for a custom reader and precise content access | Licensing differs materially from MIT or Apache-2.0 |
| Apple PDFKit with PencilKit | Apple PDF viewing/selection and a supported route to ink overlays | Apple platform frameworks; not an open-source renderer | Relevant native Apple comparison for iPad and Mac | Platform-specific and outside the open-source preference |

## pdfrx with PDFium

The package supports Android, iOS, Windows, macOS, Linux, and web, and provides both a viewer widget and a single-page widget. Its default engine uses PDFium. This makes it a candidate for an App rather than only for a browser page. [Package documentation](https://pub.dev/packages/pdfrx)

The geometry API is particularly relevant: `PdfPageTextFragment` exposes text, fragment bounds, and character rectangles in PDF page coordinates. This provides useful material for keeping a selected quote attached to the original page even after the surrounding workspace changes. [Text fragment API](https://pub.dev/documentation/pdfrx_engine/latest/pdfrx_engine/PdfPageTextFragment-class.html)

Selection customization includes callbacks and selection UI controls. Page and viewer overlays provide extension points for GraphicLLM's selection affordances. The documented pointer-transparent overlay helper handles discrete interactions; its existence does not prove that continuous ink, lasso selection, and reference dragging can coexist without conflicts. [Selection parameters](https://pub.dev/documentation/pdfrx/latest/pdfrx/PdfTextSelectionParams-class.html) · [Overlay interaction API](https://pub.dev/documentation/pdfrx/latest/pdfrx/PdfOverlayInteractionRegion-class.html)

The pdfrx package is MIT licensed. An optional Apple CoreGraphics/PDFKit backend is documented, but the package currently labels it experimental and notes limitations. Do not assume it is interchangeable with the PDFium backend without checking the required features. [License](https://pub.dev/packages/pdfrx/license) · [Backend documentation](https://pub.dev/packages/pdfrx)

Assessment: prioritize this candidate if a Flutter App is a serious option. The reason is the exposed text geometry and viewer extensibility, not an unverified claim about superior handwriting latency.

## EmbedPDF headless SDK

EmbedPDF exposes a PDFium engine compiled to WebAssembly and separates viewer behavior into plugins. Its headless components allow an application to provide its own presentation. [Engine documentation](https://www.embedpdf.com/docs/engines/introduction)

The viewport plugin explicitly maintains independent dimensions, scrolling, and metrics for each document. This is closely aligned with multiple movable PDF source windows. The surrounding spatial canvas still belongs to GraphicLLM. [Viewport documentation](https://www.embedpdf.com/docs/react/headless/plugins/plugin-viewport)

Its selection plugin exposes document-scoped selection events and custom selection UI, including geometry-aware placement. Its annotation plugin supports ink, text markups, and shapes. These are useful building blocks, while recognizing a drawn arrow as a request to create or combine AI nodes remains separate application behavior. [Selection documentation](https://www.embedpdf.com/docs/react/headless/plugins/plugin-selection) · [Annotation documentation](https://www.embedpdf.com/docs/react/headless/plugins/plugin-annotation)

**License correction:** Some product pages still describe EmbedPDF as MIT licensed. The current repository's authoritative licensing matrix assigns Apache-2.0 to the EmbedPDF SDK packages and FCL-1.0-ALv2 to the separate `cloudpdf/server`. The server is source-available under different operating terms; it should not be grouped with the open-source SDK. The local PDFium viewer path reviewed here does not require selecting that server product. [Repository licensing matrix](https://github.com/embedpdf/embed-pdf-viewer/blob/main/LICENSING.md) · [Root license](https://github.com/embedpdf/embed-pdf-viewer/blob/main/LICENSE)

Assessment: prioritize the headless SDK if a web-technology UI is chosen. Its documented multi-document and annotation capabilities are relevant, but iPad pointer behavior, memory use, and pen feel remain unmeasured.

## PDF.js

Mozilla's PDF.js separates core parsing, a display layer, and a viewer. The display APIs provide rendering and access to document information, while the viewer supplies a higher-level reading interface. [Getting started](https://mozilla.github.io/pdf.js/getting_started/)

`PDFPageProxy` provides text extraction and viewport access. Text items include strings, transform information, dimensions, and direction. These are useful inputs for reconstructing source positions, but the presence of text geometry does not guarantee correct reading order or reliable selection for every PDF. [Page API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFPageProxy.html) · [Text item documentation](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html#~TextItem)

PDF.js is Apache-2.0 licensed. It is a useful alternative for a web-based reader when the application is prepared to own its selection and gesture integration. Its standard viewer should not be treated as the definition of GraphicLLM's interaction model. [License](https://github.com/mozilla/pdf.js/blob/master/LICENSE)

## Other relevant options

### PDFium directly

PDFium exposes character boxes and other text access through its public C API. Direct integration can provide lower-level control, but the application must supply the reader UI and coordinate its gestures. For initial evaluation, a suitable wrapper can make the product-level capabilities easier to assess. [Text API](https://pdfium.googlesource.com/pdfium/+/main/public/fpdf_text.h) · [License](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/LICENSE)

### MuPDF

MuPDF's structured-text APIs expose blocks, lines, spans, character information, selection copying, and selection quadrilaterals. This is relevant to precise quotation and highlighting. Its license documentation offers AGPL and commercial options, so it should not be presented as having the same licensing profile as the MIT or Apache candidates. [Structured text API](https://mupdf.readthedocs.io/en/latest/reference/javascript/types/StructuredText.html) · [License](https://mupdf.readthedocs.io/en/1.28.5/license.html)

Assessment: retain it as an engine candidate if its license model matches the intended product. This review does not establish that it is faster or more accurate than PDFium for the user's documents.

### Apple PDFKit with PencilKit

Apple documents text selection through PDFKit and page overlays through `PDFPageOverlayViewProvider`. Its PDFKit presentation specifically describes using overlays to draw on PDF pages with PencilKit. This makes it a useful native Apple comparison, rather than an open-source recommendation. [PDFKit](https://developer.apple.com/documentation/pdfkit) · [Page overlay API](https://developer.apple.com/documentation/pdfkit/pdfpageoverlayviewprovider) · [Apple's PDFKit and PencilKit presentation](https://developer.apple.com/videos/play/wwdc2022/10089/)

The quality of custom selection and arrow recognition would still depend on GraphicLLM's interaction design. A PencilKit overlay alone does not provide those semantics.

## What needs validation before selecting a foundation

Documentation establishes available building blocks, not the final experience. A focused comparison should use the same sample documents and operations:

- Select a Chinese sentence across line breaks and compare the extracted quote with the visible text.
- Select content in a two-column article without accidentally including the adjacent column.
- Draw a rectangle or lasso around mixed text, a formula, and a figure; retain both the intended region and any usable text.
- Resize and move the PDF window, zoom and rotate its page, and confirm that the stored reference still points to the same content.
- Keep several PDFs open simultaneously and measure navigation responsiveness and memory use on desktop and iPad.
- Combine PDF text selection, canvas panning, freehand ink, and both arrow-input methods without conflicting gestures.
- Exercise all three arrow destinations, including the answered-node case that waits for a later mouse press before creating the joint node.

A scanned page without a text layer needs an OCR or image-based interpretation path in addition to rendering. Built-in drawing or annotation tools do not establish handwriting-command recognition. These capabilities should be evaluated explicitly rather than inferred from a viewer's feature list.

No packages were installed, no product stack was selected, and no runtime or device performance claims were validated in this review. The recommendation is to compare the shortlisted integration layers against the confirmed interaction requirements before committing to a renderer.
