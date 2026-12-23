import Capacitor
import Security
import WebKit

@objc(GraphicLLMNativePlugin)
public class GraphicLLMNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GraphicLLMNativePlugin"
    public let jsName = "GraphicLLMNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "requestModel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelModel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "renderPrintPDF", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "captureCanvas", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readImportedFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openCaptureWindow", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openMainWindow", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "submitCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pendingCaptures", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "acknowledgeCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pasteImage", returnType: CAPPluginReturnPromise)
    ]
    var captureWindow = false
    private var captureObserver: NSObjectProtocol?
    private var streams: [String: ModelStream] = [:]

    public override func load() {
        captureObserver = NotificationCenter.default.addObserver(forName: CaptureInbox.notification, object: nil, queue: .main) { [weak self] _ in
            if self?.captureWindow == false { self?.notifyListeners("capturesReady", data: [:]) }
        }
    }
    deinit { if let captureObserver { NotificationCenter.default.removeObserver(captureObserver) } }
    func pencil(_ action: String) { notifyListeners("pencil", data: ["action": action]) }

    @objc func openMainWindow(_ call: CAPPluginCall) { DispatchQueue.main.async { WorkspaceScenes.open(capture: false); call.resolve() } }
    @objc func openCaptureWindow(_ call: CAPPluginCall) {
        DispatchQueue.main.async { WorkspaceScenes.open(capture: true) { [weak self] error in self?.notifyListeners("capturesReady", data: ["error": error.localizedDescription]) }; call.resolve() }
    }
    @objc func submitCapture(_ call: CAPPluginCall) {
        do {
            var item: [String: Any] = ["id": call.getString("id") ?? "", "image": call.getString("image") ?? "", "mode": call.getString("mode") ?? "", "question": call.getString("question") ?? ""]
            if let sync = call.getBool("syncToCanvas") { item["syncToCanvas"] = sync }
            if let workspaceId = call.getString("workspaceId") { item["workspaceId"] = workspaceId }
            try CaptureInbox.save(item)
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: CaptureInbox.notification, object: nil)
                if !UIApplication.shared.connectedScenes.contains(where: { $0.userActivity?.activityType == WorkspaceScenes.mainActivity }) { WorkspaceScenes.open(capture: false) }
                call.resolve()
            }
        } catch { call.reject(error.localizedDescription) }
    }
    @objc func pendingCaptures(_ call: CAPPluginCall) {
        guard !captureWindow else { call.reject("请在主窗口接收摘录。"); return }
        do { call.resolve(["items": try CaptureInbox.pending()]) } catch { call.reject(error.localizedDescription) }
    }
    @objc func acknowledgeCapture(_ call: CAPPluginCall) {
        guard !captureWindow else { call.reject("请在主窗口接收摘录。"); return }
        do { try CaptureInbox.acknowledge(call.getString("id") ?? ""); call.resolve() } catch { call.reject(error.localizedDescription) }
    }
    @objc func pasteImage(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let image = UIPasteboard.general.image else { call.reject("剪贴板里没有图片。"); return }
            let scale = min(1, 2400 / max(image.size.width, image.size.height))
            let format = UIGraphicsImageRendererFormat(); format.scale = 1
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
            guard let data = resized.pngData() else { call.reject("无法读取图片。"); return }
            call.resolve(["image": "data:image/png;base64," + data.base64EncodedString()])
        }
    }

    @objc func requestModel(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let url = call.getString("url"), let body = call.getString("body") else {
            call.reject("请求不完整。")
            return
        }
        do {
            let request = try ModelEndpoint.request(url: url, body: body, key: call.getString("key") ?? "")
            DispatchQueue.main.async { [weak self] in
                guard let self else { call.reject("应用已关闭。"); return }
                guard self.streams[id] == nil, self.streams.count < 12 else { call.reject("正在进行的请求过多。"); return }
                let stream = ModelStream(id: id) { [weak self] event in
                    self?.notifyListeners("modelChunk", data: event)
                    if ["done", "error"].contains(event["kind"] as? String ?? "") { self?.streams.removeValue(forKey: id) }
                }
                self.streams[id] = stream
                stream.start(request)
                call.resolve()
            }
        } catch { call.reject(error.localizedDescription) }
    }

    @objc func cancelModel(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            if let id = call.getString("id") { self?.streams.removeValue(forKey: id)?.cancel() }
            call.resolve()
        }
    }

    private func secretQuery(_ call: CAPPluginCall) -> [String: Any]? {
        guard !captureWindow, let id = call.getString("id"),
              id.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil else {
            call.reject("Invalid secret request.")
            return nil
        }
        return [kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: "com.graphicllm.rebirth.model-key",
                kSecAttrAccount as String: id]
    }

    private func rejectKeychain(_ call: CAPPluginCall, _ status: OSStatus) {
        call.reject(SecCopyErrorMessageString(status, nil) as String? ?? "Keychain error \(status).")
    }

    @objc func getSecret(_ call: CAPPluginCall) {
        guard var query = secretQuery(call) else { return }
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { call.resolve([:]); return }
        guard status == errSecSuccess else { rejectKeychain(call, status); return }
        guard let data = item as? Data, let value = String(data: data, encoding: .utf8) else {
            call.reject("Invalid secret data.")
            return
        }
        call.resolve(["value": value])
    }

    @objc func setSecret(_ call: CAPPluginCall) {
        guard var query = secretQuery(call) else { return }
        guard let value = call.getString("value"), !value.isEmpty else {
            call.reject("Invalid secret value.")
            return
        }
        let data = Data(value.utf8)
        var status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            query[kSecValueData as String] = data
            query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            status = SecItemAdd(query as CFDictionary, nil)
        }
        if status == errSecSuccess { call.resolve() }
        else { rejectKeychain(call, status) }
    }

    @objc func deleteSecret(_ call: CAPPluginCall) {
        guard let query = secretQuery(call) else { return }
        let status = SecItemDelete(query as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound { call.resolve() }
        else { rejectKeychain(call, status) }
    }

    // 使用 WebKit 的打印布局，保留可选择的文字，应用内无需等待浏览器的 afterprint 事件。
    private final class DocumentRenderer: UIPrintPageRenderer {
        override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 595, height: 842) }
        override var printableRect: CGRect { paperRect.insetBy(dx: 45, dy: 45) }
    }

    @objc func renderPrintPDF(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let web = self?.bridge?.webView else { call.reject("无法获取打印视图。"); return }
            let renderer = DocumentRenderer()
            renderer.addPrintFormatter(web.viewPrintFormatter(), startingAtPageAt: 0)
            let count = renderer.numberOfPages
            guard count > 0 else { call.reject("没有可打印的内容。"); return }
            renderer.prepare(forDrawingPages: NSRange(location: 0, length: count))
            let data = UIGraphicsPDFRenderer(bounds: renderer.paperRect).pdfData { context in
                for page in 0..<count {
                    context.beginPage()
                    renderer.drawPage(at: page, in: renderer.paperRect)
                }
            }
            call.resolve(["base64": data.base64EncodedString()])
        }
    }

    @objc func captureCanvas(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let web = self?.bridge?.webView,
                  let x = call.getDouble("x"), let y = call.getDouble("y"),
                  let width = call.getDouble("width"), let height = call.getDouble("height"),
                  let viewportWidth = call.getDouble("viewportWidth"), viewportWidth > 0,
                  [x, y, width, height, viewportWidth].allSatisfy({ $0.isFinite }), width > 0, height > 0 else {
                call.reject("无法获取画布视图。")
                return
            }
            let scale = web.bounds.width / viewportWidth
            let rect = CGRect(x: x * scale, y: y * scale, width: width * scale, height: height * scale).intersection(web.bounds)
            guard !rect.isEmpty else { call.reject("画布不可见。"); return }
            let configuration = WKSnapshotConfiguration()
            configuration.rect = rect
            configuration.afterScreenUpdates = true
            web.takeSnapshot(with: configuration) { image, error in
                guard let data = image?.pngData() else { call.reject(error?.localizedDescription ?? "无法生成画布快照。"); return }
                call.resolve(["dataUrl": "data:image/png;base64," + data.base64EncodedString()])
            }
        }
    }

    @objc func readImportedFile(_ call: CAPPluginCall) {
        guard let value = call.getString("url"), let url = URL(string: value), url.isFileURL else {
            call.reject("无法读取这个文件地址。")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            var coordinationError: NSError?
            var readError: Error?
            var result: [String: Any]?
            NSFileCoordinator().coordinate(readingItemAt: url, options: .withoutChanges, error: &coordinationError) { readable in
                do {
                    let info = try readable.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
                    guard info.isRegularFile == true, let size = info.fileSize, size <= 250 * 1024 * 1024 else {
                        throw NSError(domain: "GraphicLLM", code: 2, userInfo: [NSLocalizedDescriptionKey: "请选择不超过 250 MB 的文件。"])
                    }
                    let data = try Data(contentsOf: readable, options: .mappedIfSafe)
                    result = ["name": url.lastPathComponent, "base64": data.base64EncodedString()]
                } catch { readError = error }
            }
            if let result { call.resolve(result) }
            else { call.reject((readError ?? coordinationError)?.localizedDescription ?? "文件读取失败。") }
        }
    }

    func shortcut(_ command: String) {
        notifyListeners("shortcut", data: ["command": command])
    }
}
