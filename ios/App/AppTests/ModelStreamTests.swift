import XCTest
@testable import App

final class ModelStreamTests: XCTestCase {
    func testEndpointValidationAndHeaders() throws {
        let request = try ModelEndpoint.request(url: "https://example.com/v1/responses", body: "{}", key: "test-key")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-key")
        XCTAssertEqual(request.httpBody, Data("{}".utf8))
        for url in ["http://example.com/v1/responses", "https://user:secret@example.com/responses", "https://example.com/responses?secret=1", "https://example.com/responses#hash", "file:///responses", "https://example.com/wrong"] {
            XCTAssertThrowsError(try ModelEndpoint.request(url: url, body: "{}", key: ""), url)
        }
        XCTAssertNoThrow(try ModelEndpoint.request(url: "http://127.0.0.1:8765/v1/chat/completions", body: "{}", key: ""))
        XCTAssertThrowsError(try ModelEndpoint.request(url: "https://example.com/responses", body: "{}", key: "bad\r\nheader"))
    }

    @MainActor func testStreamingBytesAndHTTPErrorStatus() async throws {
        let done = expectation(description: "stream completed")
        var events: [[String: Any]] = []
        let stream = ModelStream(id: "stream-test") { event in
            events.append(event)
            if event["kind"] as? String == "done" { done.fulfill() }
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubModelProtocol.self]
        stream.start(try ModelEndpoint.request(url: "https://test.invalid/responses", body: "{}", key: ""), configuration: configuration)
        await fulfillment(of: [done], timeout: 5)
        XCTAssertEqual(events.first?["status"] as? Int, 429)
        XCTAssertTrue(events.allSatisfy { $0["id"] as? String == "stream-test" })
        let received = events.compactMap { ($0["base64"] as? String).flatMap { Data(base64Encoded: $0) } }.reduce(Data(), +)
        XCTAssertEqual(String(data: received, encoding: .utf8), "data: 中文 streamed\n\n")
        XCTAssertEqual(events.last?["kind"] as? String, "done")
    }

    @MainActor func testCancellationHasSingleTerminalEvent() {
        var events: [[String: Any]] = []
        let stream = ModelStream(id: "cancel-test") { events.append($0) }
        stream.cancel()
        stream.cancel()
        XCTAssertEqual(events.count, 1)
        XCTAssertEqual(events[0]["kind"] as? String, "error")
    }

    @MainActor func testRedirectIsNeverFollowed() async {
        let stream = ModelStream(id: "redirect-test") { _ in }
        let url = URL(string: "https://untrusted.invalid/responses")!
        let session = URLSession(configuration: .ephemeral)
        let task = session.dataTask(with: url)
        stream.urlSession(session, task: task, willPerformHTTPRedirection: HTTPURLResponse(url: url, statusCode: 307, httpVersion: nil, headerFields: nil)!, newRequest: URLRequest(url: url)) { request in
            XCTAssertNil(request)
        }
        session.invalidateAndCancel()
    }
}

private final class StubModelProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 429, httpVersion: nil, headerFields: ["Content-Type": "text/event-stream"])!, cacheStoragePolicy: .notAllowed)
        let data = Data("data: 中文 streamed\n\n".utf8)
        // Split inside a multibyte character to verify byte-exact transport.
        client?.urlProtocol(self, didLoad: data.prefix(7))
        client?.urlProtocol(self, didLoad: data.dropFirst(7))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
