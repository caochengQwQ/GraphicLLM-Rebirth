import UIKit
import WebKit

/// 只转发工作区内 Apple Pencil 的接触采样。手指和系统控件照常接收原始事件。
final class PencilWindow: UIWindow {
    private weak var active: UITouch?
    private var serial = 0

    // 内层 PDF 和文本滚动容器也可能持有独立的滚动手势。
    // 仅从平移手势中排除笔，让手指仍可在同一页滑动。
    private func reservePencil(_ view: UIView) {
        if let scroll = view as? UIScrollView {
            let pan = scroll.panGestureRecognizer
            let pencil = NSNumber(value: UITouch.TouchType.pencil.rawValue)
            if pan.allowedTouchTypes.contains(pencil) {
                pan.allowedTouchTypes = pan.allowedTouchTypes.filter { $0 != pencil }
            } else if pan.allowedTouchTypes.isEmpty {
                pan.allowedTouchTypes = [UITouch.TouchType.direct, .indirect, .indirectPointer].map { NSNumber(value: $0.rawValue) }
            }
        }
        for child in view.subviews { reservePencil(child) }
    }

    override func sendEvent(_ event: UIEvent) {
        defer { super.sendEvent(event) }
        guard event.type == .touches,
              let controller = rootViewController as? GraphicLLMViewController,
              !controller.captureWindow, controller.presentedViewController == nil,
              let web = controller.webView, web.bounds.width > 0,
              let touches = event.allTouches else { return }

        for touch in touches where touch.type == .pencil {
            let phase: String
            switch touch.phase {
            case .began:
                guard web.bounds.contains(touch.location(in: web)) else { continue }
                reservePencil(web)
                serial = (serial + 1) % 1000000000
                active = touch
                phase = "down"
            case .moved where active === touch: phase = "move"
            case .ended where active === touch: phase = "up"
            case .cancelled where active === touch: phase = "cancel"
            default: continue
            }
            let batch = event.coalescedTouches(for: touch) ?? []
            let samples = (batch.isEmpty ? [touch] : batch).map { sample -> [CGFloat] in
                let point = sample.preciseLocation(in: web)
                let pressure = sample.maximumPossibleForce > 0 ? sample.force / sample.maximumPossibleForce : 0.5
                return [point.x, point.y, max(0.08, min(1, pressure))]
            }
            controller.pencilContact(id: serial, phase: phase, width: web.bounds.width, samples: samples)
            if phase == "up" || phase == "cancel" { active = nil }
        }
    }
}
