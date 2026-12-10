# Third-party notices

GraphicLLM uses open-source dependencies whose licenses remain applicable. Installed packages contain their full license texts. Package versions are recorded in `package-lock.json`.

| Dependency                                         | License / notice location                                                                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| React and React DOM                                | MIT; package `LICENSE` files                                                                                                 |
| Electron                                           | MIT plus Chromium, Node.js, and bundled third-party notices in the Electron distribution                                     |
| EmbedPDF engines and models, pinned release 2.15.1 | MIT in the installed release artifacts; `node_modules/@embedpdf/engines/LICENSE` and `node_modules/@embedpdf/models/LICENSE` |
| EmbedPDF PDFium wrapper                            | MIT in the installed package; `node_modules/@embedpdf/pdfium/LICENSE`                                                        |
| PDFium and its bundled dependencies                | `node_modules/@embedpdf/pdfium/LICENSE.pdfium`; retain this notice with redistributed WASM binaries                          |
| Lucide                                             | ISC; `node_modules/lucide-react/LICENSE`                                                                                     |
| idb                                                | ISC; `node_modules/idb/LICENSE`                                                                                              |
| react-markdown                                     | MIT; `node_modules/react-markdown/license`                                                                                   |

The PDF renderer evaluation describes the current upstream repository's Apache-2.0 SDK licensing matrix. The actual npm release artifacts pinned here (2.15.1) contain MIT license texts. This difference is recorded rather than silently substituting one notice for the other. The application does not use the separate CloudPDF server. Consult the authoritative license texts for the exact release before public distribution. Build scripts copy runtime dependency licenses into the production output.

Additional runtime dependencies used for workspace and PDF export:

- fflate: MIT; `node_modules/fflate/LICENSE`.
- html-to-image: MIT; `node_modules/html-to-image/LICENSE`.
- jsPDF: MIT; `node_modules/jspdf/LICENSE`.

Additional runtime dependencies used for Markdown rendering:

- remark-gfm, remark-math, rehype-katex, rehype-highlight, rehype-slug: MIT; installed package `license` files.
- KaTeX: MIT; `node_modules/katex/LICENSE`; font licenses are retained by the runtime notice copier. KaTeX is overridden consistently to the patched 0.18 release line for both math plugins.
- highlight.js and lowlight: BSD-3-Clause and MIT respectively; installed package `LICENSE` / `license` files.
