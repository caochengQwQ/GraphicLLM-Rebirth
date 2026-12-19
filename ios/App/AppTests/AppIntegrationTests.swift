import XCTest
import WebKit
import Capacitor
import Network
import PDFKit
@testable import App

/// Exercises the actual bundled renderer and native plugin bridge, without a development server.
@MainActor final class AppIntegrationTests: XCTestCase {
    private var controller: GraphicLLMViewController!
    private var web: WKWebView!

    override func setUp() async throws {
        try await super.setUp()
        controller = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first?.rootViewController as? GraphicLLMViewController }.first { !$0.captureWindow }
        XCTAssertNotNil(controller)
        web = controller.webView
        try await waitFor("document.documentElement.dataset.nativePlatform === 'ios' && !!document.querySelector('[aria-label=\"画布菜单\"]')")
    }

    private func js(_ source: String) async throws -> Any? {
        try await web.evaluateJavaScript(source)
    }

    private func waitFor(_ expression: String, timeout: TimeInterval = 30) async throws {
        let until = Date().addingTimeInterval(timeout)
        while Date() < until {
            if let value = try? await js(expression), value as? Bool == true { return }
            try await Task.sleep(nanoseconds: 200_000_000)
        }
        let text = try? await js("document.body.innerText")
        let geometry = try? await js("JSON.stringify({ rects: Array.from(document.querySelectorAll('.canvas,.docked-node,[data-kind=dialog],.question-input')).map(e => ({ selector: e.className, rect: e.getBoundingClientRect().toJSON() })), innerHeight, visualHeight: visualViewport?.height })")
        if let image = try? await web.takeSnapshot(configuration: nil) {
            let attachment = XCTAttachment(image: image)
            attachment.name = "Failed renderer state"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        XCTFail("Timed out: \(expression). Geometry: \(geometry ?? "unavailable"). Page: \(text ?? "unavailable")")
        throw NSError(domain: "IntegrationTest", code: 1)
    }

    /// 经原生插件连续送入短笔画，检查每笔均独立提交且能实际绘制。
    func testRapidPencilContacts() async throws {
        XCTAssertTrue(controller.view.window is PencilWindow)
        _ = try await js("document.querySelector('[aria-label=\"新建画布\"]').click()")
        _ = try await js("document.querySelector('[aria-label=\"画笔\"]').click()")
        try await waitFor("!!document.querySelector('.canvas.tool-pen')")
        let width = web.bounds.width
        for i in 0..<40 {
            let y = CGFloat(320 + 6 * i)
            controller.pencilContact(id: i, phase: "down", width: width, samples: [[180,y,0.3]])
            controller.pencilContact(id: i, phase: "move", width: width, samples: [[200,y,0.5],[220,y,0.7]])
            controller.pencilContact(id: i, phase: "up", width: width, samples: [[240,y,0.4]])
        }
        try await waitFor("document.querySelector('.ink-layer')?.dataset.inkCount === '40'", timeout: 8)
        try await waitFor("""
        (() => {
          const layer=document.querySelector('.ink-layer canvas'), box=layer.getBoundingClientRect();
          const ctx=layer.getContext('2d'), scale=layer.width/box.width;
          return Array.from({length:40},(_,i)=>320+i*6).every(y=>
            ctx.getImageData(Math.round((201-box.left)*scale),Math.round((y-box.top)*scale)-2,1,5).data.some(v=>v>0));
        })()
        """, timeout: 4)

        // 画完四分之三圈先抬笔，再按圈线，拖至空白处。
        let curve: [[CGFloat]] = (0...60).map { i in
            let angle = CGFloat(i - 60) * .pi / 40
            return [210 + 80 * cos(angle), 440 + 160 * sin(angle), 0.5]
        }
        controller.pencilContact(id: 41, phase: "down", width: width, samples: [curve[0]])
        controller.pencilContact(id: 41, phase: "move", width: width, samples: Array(curve.dropFirst()))
        try await Task.sleep(nanoseconds: 450_000_000)
        let plain = try await js("!document.querySelector('.pen-loop')") as? Bool
        XCTAssertEqual(plain, true)
        controller.pencilContact(id: 41, phase: "up", width: width, samples: [[290,440,0.4]])
        try await waitFor("document.querySelector('.ink-layer')?.dataset.inkCount === '41'")
        controller.pencilContact(id: 42, phase: "down", width: width, samples: [[290,440,0.5]])
        try await waitFor("!!document.querySelector('.pen-loop[data-ready=true]')", timeout: 3)
        controller.pencilContact(id: 42, phase: "move", width: width, samples: [[520, 460, 0.5]])
        try await waitFor("!!document.querySelector('.pen-loop[data-pulling]')", timeout: 3)
        controller.pencilContact(id: 42, phase: "up", width: width, samples: [[520, 460, 0.4]])
        try await waitFor("!!document.querySelector('.question-node .reference-chip-image') && !document.querySelector('.pen-loop')", timeout: 4)
    }

    func testPencilToolsAndIndependentCaptureWindow() async throws {
        _ = try await js("document.querySelector('[aria-label=\"新建画布\"]').click()")
        let native = try XCTUnwrap(controller.bridge?.plugin(withName: "GraphicLLMNative") as? GraphicLLMNativePlugin)
        native.pencil("eraser")
        try await waitFor("!!document.querySelector('.canvas.tool-eraser')")
        native.pencil("eraser")
        try await waitFor("!!document.querySelector('.canvas.tool-pen')")
        native.pencil("palette")
        try await waitFor("!!document.querySelector('.pen-palette')")
        try await waitFor("document.querySelector('.pen-palette input[type=range]')?.step === 'any'")
        _ = try await js("document.querySelector('.pen-palette [role=switch]').click()")
        try await waitFor("document.querySelector('.pen-palette [role=switch]')?.getAttribute('aria-checked') === 'false'")
        _ = try await js("document.querySelector('.pen-palette [role=switch]').click()")
        try await waitFor("document.querySelector('.pen-palette [role=switch]')?.getAttribute('aria-checked') === 'true'")
        native.pencil("palette")
        try await waitFor("!document.querySelector('.pen-palette')")
        native.pencil("palette")
        try await waitFor("!!document.querySelector('.pen-palette')")
        _ = try await js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        WorkspaceScenes.open(capture: true)
        var helper: GraphicLLMViewController?
        for _ in 0..<100 {
            helper = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first?.rootViewController as? GraphicLLMViewController }.first { $0.captureWindow }
            if helper != nil { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        let companion = try XCTUnwrap(helper), helperWeb = try XCTUnwrap(companion.webView)
        var ready = false
        for _ in 0..<100 {
            if let value = try? await helperWeb.evaluateJavaScript("!!document.querySelector('.capture-window')"), value as? Bool == true { ready = true; break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        XCTAssertTrue(ready)
        let hasWorkspace = try await helperWeb.evaluateJavaScript("!!document.querySelector('.app-shell')") as? Bool
        XCTAssertEqual(hasWorkspace, false)
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 240, height: 180))
        UIPasteboard.general.image = renderer.image { context in UIColor.systemRed.setFill(); context.fill(CGRect(x: 0, y: 0, width: 240, height: 180)) }
        _ = try await helperWeb.evaluateJavaScript("document.querySelector('[aria-label=\"粘贴内容\"]').click()")
        var pasted = false
        for _ in 0..<100 {
            if let value = try? await helperWeb.evaluateJavaScript("!!document.querySelector('.capture-image-box img')"), value as? Bool == true { pasted = true; break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        XCTAssertTrue(pasted)
        let initiallySynced = try await helperWeb.evaluateJavaScript("document.querySelector('[role=switch]').checked") as? Bool
        XCTAssertEqual(initiallySynced, false)
        _ = try await helperWeb.evaluateJavaScript("Array.from(document.querySelectorAll('button')).find(e => e.textContent.includes('新建对话')).click()")
        var detached = false
        for _ in 0..<100 {
            if let value = try? await helperWeb.evaluateJavaScript("!!document.querySelector('.capture-receipt')"), value as? Bool == true { detached = true; break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        XCTAssertTrue(detached)
        guard detached else { return }
        let mainCount = try await js("document.querySelectorAll('[data-node-id]').length") as? Int
        XCTAssertEqual(mainCount, 0)
        _ = try await helperWeb.evaluateJavaScript("document.querySelector('[aria-label=\"重新编辑\"]').click(); document.querySelector('[role=switch]').click()")
        _ = try await helperWeb.evaluateJavaScript("Array.from(document.querySelectorAll('button')).find(e => e.textContent.includes('新建对话')).click()")
        try await waitFor("!!document.querySelector('[data-kind=dialog] .node-attached-image')")
        try await waitFor("document.querySelectorAll('[data-node-id]').length === 1")
        let emptyInbox = try CaptureInbox.pending().isEmpty
        XCTAssertTrue(emptyInbox)
        let captured = try await helperWeb.takeSnapshot(configuration: nil)
        let snapshot = XCTAttachment(image: captured)
        snapshot.name = "Independent iPad capture scene"
        snapshot.lifetime = .keepAlways
        add(snapshot)
        if let scene = companion.view.window?.windowScene { UIApplication.shared.requestSceneSessionDestruction(scene.session, options: nil) }
        WorkspaceScenes.open(capture: false)
    }

    func testModelResponseThroughNativeBridge() async throws {
        let server = try LocalModelServer()
        let port = try await server.start()
        defer { server.stop() }
        _ = try await js("document.querySelector('[aria-label=\"配置模型\"]').click()")
        try await waitFor("!!document.querySelector('input[placeholder=\"https://api.openai.com/v1\"]')")
        _ = try await js("""
            (() => {
              const set = (element, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value); element.dispatchEvent(new Event('input', {bubbles:true})); };
              set(document.querySelector('input[placeholder="https://api.openai.com/v1"]'), 'http://127.0.0.1:\(port)/v1');
              set(document.querySelector('#provider-model-input'), 'native-test-model');
            })()
            """)
        _ = try await js("document.querySelector('.dialog form .primary-button').click()")
        try await waitFor("!document.querySelector('#provider-model-input')")
        _ = try await js("document.querySelector('[aria-label=\"新建画布\"]').click()")
        _ = try await js("document.querySelector('[aria-label=\"画布菜单\"]').click()")
        _ = try await js("Array.from(document.querySelectorAll('[role=menuitem]')).find(e => e.textContent.includes('新建对话')).click()")
        try await waitFor("!!document.querySelector('textarea[aria-label=\"输入问题…\"]')")
        _ = try await js("""
            (() => {
              const element = document.querySelector('textarea');
              Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(element, 'Native request test');
              element.dispatchEvent(new Event('input', {bubbles:true}));
            })()
            """)
        _ = try await js("document.querySelector('.send-button').click()")
        try await waitFor("document.querySelector('[data-kind=dialog]')?.dataset.status === 'answered'")
        let answered = try await js("document.querySelector('[data-kind=dialog]').innerText.includes('iPad 原生流式回答')") as? Bool
        XCTAssertEqual(answered, true)
        // 清除本次模拟器测试使用的临时服务地址。
        _ = try await js("document.querySelector('[aria-label=\"配置模型\"]').click()")
        try await waitFor("!!document.querySelector('#provider-model-input')")
        _ = try await js("""
            document.querySelectorAll('.dialog input').forEach(element => {
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, '');
              element.dispatchEvent(new Event('input', { bubbles:true }));
            })
            """)
        _ = try await js("document.querySelector('.dialog form .primary-button').click()")
        try await waitFor("!document.querySelector('#provider-model-input')")
    }

    func testBundledMarkdownFileAsReferenceBase() async throws {
        _ = try await js("document.querySelector('[aria-label=\"新建画布\"]').click()")
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let file = documents.appendingPathComponent("Native-Markdown-test.markdown")
        let markdown = #"""
        # Native Markdown

        | Feature | Status |
        | --- | --- |
        | Local rendering | Ready |

        $$
        E = mc^2
        $$

        ```swift
        let answer = 42
        ```
        """#
        let longMarkdown = markdown + String(repeating: "\n\nA further paragraph for continuous reading and visible reference placement.", count: 60)
        try longMarkdown.write(to: file, atomically: true, encoding: .utf8)
        controller.bridge?.plugin(withName: "App")?.notifyListeners("appUrlOpen", data: ["url": file.absoluteString])
        try await waitFor("!!document.querySelector('.node-content table') && !!document.querySelector('.node-content .katex') && !!document.querySelector('.hljs-keyword')")
        try await waitFor("document.fonts.check('16px KaTeX_Main')")
        let format = try await js("document.querySelector('[data-kind=document] .node-content h1').textContent") as? String
        XCTAssertEqual(format, "Native Markdown")
        _ = try await js("document.querySelector('.node-menu-toggle').click()")
        try await waitFor("!!document.querySelector('.dock-options')")
        _ = try await js("Array.from(document.querySelectorAll('.dock-options button')).find(e => e.textContent === '贴左').click()")
        try await waitFor("!!document.querySelector('.docked-left')")
        _ = try await js("document.querySelector('.docked-left .node-scroll').scrollTop = 600")
        try await waitFor("document.querySelector('.docked-left .node-scroll')?.scrollTop >= 599")
        _ = try await js("document.querySelector('.output-port').click()")
        try await waitFor("document.querySelectorAll('[data-kind=dialog]').length === 1")
        try await waitFor("""
            (() => {
              const box = document.querySelector('[data-kind=dialog]').getBoundingClientRect();
              const dock = document.querySelector('.docked-left').getBoundingClientRect();
              const frame = document.querySelector('.canvas').getBoundingClientRect();
              return box.left >= dock.right + 8 && box.right <= frame.right - 8 && box.top >= frame.top + 100 && box.bottom <= frame.bottom - 48;
            })()
            """)
        let references = try await js("document.querySelectorAll('.reference-chip').length") as? Int
        XCTAssertEqual(references, 1)
        let snapshot = XCTAttachment(image: try await web.takeSnapshot(configuration: nil))
        snapshot.name = "Bundled Markdown reference base"
        snapshot.lifetime = .keepAlways
        add(snapshot)
    }

    func testBundledPDFImportSaveAndRestore() async throws {
        _ = try await js("document.querySelector('[aria-label=\"新建画布\"]').click()")
        let started = Date()
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let pdf = documents.appendingPathComponent("Native-PDF-test.pdf")
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 400, height: 600))
        try renderer.writePDF(to: pdf) { context in
            for page in 1...3 {
                context.beginPage()
                ("Offline iPad PDFium" as NSString).draw(at: CGPoint(x: 32, y: 42), withAttributes: [.font: UIFont.systemFont(ofSize: 22)])
                ("Native continuous page \(page)" as NSString).draw(at: CGPoint(x: 32, y: 90), withAttributes: [.font: UIFont.systemFont(ofSize: 14)])
                for line in 1...23 {
                    ("第 \(page) 页的第 \(line) 行，用于验证导出时的分页和文字提取。" as NSString)
                        .draw(at: CGPoint(x: 32, y: 100 + line * 19), withAttributes: [.font: UIFont.systemFont(ofSize: 12)])
                }
            }
        }
        controller.bridge?.plugin(withName: "App")?.notifyListeners("appUrlOpen", data: ["url": pdf.absoluteString])
        try await waitFor("!!document.querySelector('.pdf-text-layer')?.textContent.includes('Offline iPad PDFium')", timeout: 60)
        let rendered = try await js("document.querySelector('.pdf-page canvas').width > 400") as? Bool
        XCTAssertEqual(rendered, true)
        let pages = try await js("document.querySelectorAll('.pdf-page-frame').length") as? Int
        XCTAssertEqual(pages, 3)
        _ = try await js("document.querySelector('.pdf-scroll').scrollTop = document.querySelector('[data-page-frame=\"2\"]').offsetTop")
        try await waitFor("Array.from(document.querySelectorAll('.pdf-text-layer')).at(-1)?.textContent.includes('Native continuous page 3') && document.querySelector('.pdf-page-indicator')?.textContent === '3 / 3'")
        // Click the real save action. It must write a portable ZIP before presenting the share sheet.
        _ = try await js("window.dispatchEvent(new CustomEvent('graphicllm:native-shortcut', { detail: 'save' }))")
        let exportFolder = documents.appendingPathComponent("Exports")
        var archive: URL?
        for _ in 0..<100 {
            archive = (try? FileManager.default.contentsOfDirectory(at: exportFolder, includingPropertiesForKeys: nil))?.first { $0.pathExtension == "gllm" && ((try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast) >= started }
            if archive != nil { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        let saved = try XCTUnwrap(archive)
        XCTAssertEqual(try Data(contentsOf: saved).prefix(2), Data([0x50, 0x4b]))
        // 文件可能先于系统分享面板出现。面板就绪后模拟取消，等应用完成保存再导入。
        for _ in 0..<50 {
            if let sheet = controller.presentedViewController as? UIActivityViewController,
               !sheet.isBeingPresented, sheet.view.window != nil { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        let sheet = try XCTUnwrap(controller.presentedViewController as? UIActivityViewController)
        let completion = sheet.completionWithItemsHandler
        sheet.completionWithItemsHandler = nil
        await withCheckedContinuation { continuation in
            sheet.dismiss(animated: false) { continuation.resume() }
        }
        completion?(nil, false, nil, nil)
        try await waitFor("document.body.innerText.includes('已保存')")
        _ = try await js("document.querySelector('[aria-label=\"新建画布\"]').click()")
        controller.bridge?.plugin(withName: "App")?.notifyListeners("appUrlOpen", data: ["url": saved.absoluteString])
        try await waitFor("!!document.querySelector('input[name=import-mode][value=open]:checked')")
        _ = try await js("document.querySelector('.dialog form .primary-button').click()")
        try await waitFor("Array.from(document.querySelectorAll('.pdf-text-layer')).at(-1)?.textContent.includes('Native continuous page 3') && document.querySelector('.pdf-page-indicator')?.textContent === '3 / 3'", timeout: 60)
        // 当前版本将备份存入本地数据库，直接检查工作区的恢复入口。
        _ = try await js("document.querySelector('.nav-group button').click()")
        try await waitFor("!!document.querySelector('.workspace-backups .backup-row')")
        _ = try await js("document.querySelector('.nav-group button').click()")
        _ = try await js("document.querySelector('[aria-label=\"导出\"]').click()")
        _ = try await js("Array.from(document.querySelectorAll('.export-formats button')).find(e => e.textContent.includes('PDF')).click()")
        _ = try await js("document.querySelector('.export-dialog .primary-button').click()")
        var exportedPDF: URL?
        for _ in 0..<300 {
            exportedPDF = (try? FileManager.default.contentsOfDirectory(at: exportFolder, includingPropertiesForKeys: nil))?.first { $0.pathExtension == "pdf" && ((try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast) >= started }
            if exportedPDF != nil { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        XCTAssertNotNil(exportedPDF)
        if let exportedPDF {
            XCTAssertTrue(try Data(contentsOf: exportedPDF).starts(with: Data("%PDF".utf8)))
            let document = try XCTUnwrap(PDFDocument(url: exportedPDF))
            XCTAssertGreaterThanOrEqual(document.pageCount, 2)
            let text = try XCTUnwrap(document.string)
            for page in 1...3 {
                XCTAssertTrue(text.contains("Native continuous page \(page)"), "导出的可选文字必须覆盖每一页")
            }
            XCTAssertFalse(text.contains("配置模型"))
            let image = try XCTUnwrap(document.page(at: 0)).thumbnail(of: CGSize(width: 794, height: 1123), for: .mediaBox)
            let attachment = XCTAttachment(image: image)
            attachment.name = "原生 PDF 导出首页"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        controller.presentedViewController?.dismiss(animated: false)
    }
}

private final class LocalModelServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "GraphicLLM.TestModel")
    init() throws { listener = try NWListener(using: .tcp, on: .any) }
    func start() async throws -> UInt16 {
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { return }
            connection.start(queue: self.queue)
            self.receive(connection, buffer: Data())
        }
        return try await withCheckedThrowingContinuation { continuation in
            listener.stateUpdateHandler = { [weak self] state in
                if case .ready = state, let port = self?.listener.port { self?.listener.stateUpdateHandler = nil; continuation.resume(returning: port.rawValue) }
                if case .failed(let error) = state { self?.listener.stateUpdateHandler = nil; continuation.resume(throwing: error) }
            }
            listener.start(queue: queue)
        }
    }
    func stop() { listener.cancel() }
    private func receive(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1_048_576) { [weak self] data, _, complete, error in
            var buffer = buffer
            buffer.append(data ?? Data())
            if let split = buffer.range(of: Data("\r\n\r\n".utf8)),
               let headers = String(data: buffer[..<split.lowerBound], encoding: .utf8),
               let lengthLine = headers.components(separatedBy: "\r\n").first(where: { $0.lowercased().hasPrefix("content-length:") }),
               let length = Int(lengthLine.split(separator: ":").last!.trimmingCharacters(in: .whitespaces)),
               buffer.count - split.upperBound >= length {
                let body = Data("data: {\"type\":\"response.output_text.delta\",\"delta\":\"iPad 原生流式回答\"}\n\ndata: {\"type\":\"response.completed\"}\n\n".utf8)
                let response = Data("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8) + body
                connection.send(content: response, completion: .contentProcessed { _ in connection.cancel() })
            } else if !complete && error == nil { self?.receive(connection, buffer: buffer) }
            else { connection.cancel() }
        }
    }
}
