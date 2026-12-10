import Foundation
import UIKit

/// Durable handoff between scenes; only the main workspace acknowledges imports.
enum CaptureInbox {
    static let notification = Notification.Name("GraphicLLMCaptureReady")
    private static var directory: URL {
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("CaptureInbox", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }
    static func validID(_ value: String) -> Bool { value.range(of: "^[a-zA-Z0-9-]{1,80}$", options: .regularExpression) != nil }
    static func save(_ item: [String: Any]) throws {
        guard let id = item["id"] as? String, validID(id), let image = item["image"] as? String,
              image.utf8.count <= 24 * 1024 * 1024, image.range(of: "^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$", options: .regularExpression) != nil,
              let mode = item["mode"] as? String, ["image", "question", "ask"].contains(mode),
              let question = item["question"] as? String, question.count <= 20000,
              item["syncToCanvas"] == nil || item["syncToCanvas"] is Bool,
              mode != "ask" || !question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw NSError(domain: "GraphicLLM", code: 3, userInfo: [NSLocalizedDescriptionKey: "截图内容无效或过大。"])
        }
        try JSONSerialization.data(withJSONObject: item).write(to: directory.appendingPathComponent(id + ".json"), options: .atomic)
    }
    static func pending() throws -> [[String: Any]] {
        let files = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
        return try files.filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }.compactMap { file in
            let key = file.deletingPathExtension().lastPathComponent
            guard validID(key) else {
                try FileManager.default.removeItem(at: file)
                return nil
            }
            let data = try Data(contentsOf: file)
            guard let item = try? JSONSerialization.jsonObject(with: data) else { return ["key": key] }
            return ["key": key, "item": item]
        }
    }
    static func acknowledge(_ id: String) throws {
        guard validID(id) else { throw CocoaError(.fileReadInvalidFileName) }
        let file = directory.appendingPathComponent(id + ".json")
        if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
    }
}

@MainActor enum WorkspaceScenes {
    static let captureActivity = "com.graphicllm.capture"
    static let mainActivity = "com.graphicllm.workspace"
    static func open(capture: Bool, error: ((Error) -> Void)? = nil) {
        let kind = capture ? captureActivity : mainActivity
        let session = UIApplication.shared.connectedScenes.first { $0.userActivity?.activityType == kind }?.session
        let activity = NSUserActivity(activityType: kind)
        activity.title = capture ? "摘录助手" : "GraphicLLM"
        UIApplication.shared.requestSceneSessionActivation(session, userActivity: activity, options: nil, errorHandler: error)
    }
}
