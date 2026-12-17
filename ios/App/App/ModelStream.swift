import Foundation

enum ModelEndpoint {
    static func request(url value: String, body: String, key: String) throws -> URLRequest {
        guard let url = URL(string: value), let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.scheme == "https" || (parts.scheme == "http" && ["localhost", "127.0.0.1", "[::1]", "::1"].contains(host)),
              url.path.hasSuffix("/responses") || url.path.hasSuffix("/chat/completions") || url.path.hasSuffix("/models"),
              body.utf8.count <= 32 * 1024 * 1024, key.rangeOfCharacter(from: .controlCharacters) == nil else {
            throw NSError(domain: "GraphicLLM", code: 1, userInfo: [NSLocalizedDescriptionKey: "模型地址或请求无效。请使用 HTTPS 服务地址。"])
        }
        let isList = url.path.hasSuffix("/models")
        var request = URLRequest(url: url, timeoutInterval: 900)
        request.httpMethod = isList ? "GET" : "POST"
        if !isList {
            request.httpBody = body.data(using: .utf8)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        request.setValue(isList ? "application/json" : "text/event-stream, application/json", forHTTPHeaderField: "Accept")
        if !key.isEmpty { request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization") }
        return request
    }
}

/// A single request owns its session. Delegate events remain ordered on the main queue.
final class ModelStream: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var emit: (([String: Any]) -> Void)?
    private let id: String
    private var finished = false

    init(id: String, emit: @escaping ([String: Any]) -> Void) {
        self.id = id
        self.emit = emit
    }

    func start(_ request: URLRequest, configuration: URLSessionConfiguration = .ephemeral) {
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.timeoutIntervalForRequest = 900
        configuration.timeoutIntervalForResource = 7 * 24 * 3600
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: .main)
        self.session = session
        task = session.dataTask(with: request)
        task?.resume()
    }

    func cancel() {
        finish(["kind": "error", "message": "已停止生成。"])
        task?.cancel()
        session?.invalidateAndCancel()
        session = nil
        task = nil
    }

    private func send(_ data: [String: Any]) {
        guard !finished else { return }
        emit?(data.merging(["id": id]) { _, id in id })
    }

    private func finish(_ data: [String: Any]) {
        guard !finished else { return }
        send(data)
        finished = true
        emit = nil
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask,
                    didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let response = response as? HTTPURLResponse else {
            finish(["kind": "error", "message": "模型服务返回了无效响应。"])
            completionHandler(.cancel)
            return
        }
        send(["kind": "headers", "status": response.statusCode,
              "contentType": response.value(forHTTPHeaderField: "Content-Type") ?? "application/json"])
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        send(["kind": "data", "base64": data.base64EncodedString()])
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error { finish(["kind": "error", "message": error.localizedDescription]) }
        else { finish(["kind": "done"]) }
        session.finishTasksAndInvalidate()
        self.session = nil
        self.task = nil
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        // API credentials must never be forwarded to a redirect destination.
        completionHandler(nil)
    }
}
