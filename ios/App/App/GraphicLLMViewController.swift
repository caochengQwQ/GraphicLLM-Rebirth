import UIKit
import Capacitor
import WebKit

final class GraphicLLMViewController: CAPBridgeViewController, UIPencilInteractionDelegate, UIScrollViewDelegate {
    var captureWindow = false
    private let native = GraphicLLMNativePlugin()

    override func viewDidLoad() {
        super.viewDidLoad()
        guard let web = webView else { return }
        let container = UIView(frame: view.bounds)
        container.backgroundColor = web.backgroundColor
        view = container
        web.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(web)
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            web.topAnchor.constraint(equalTo: container.topAnchor),
            web.bottomAnchor.constraint(equalTo: container.keyboardLayoutGuide.topAnchor)
        ])
    }

    override func capacitorDidLoad() {
        native.captureWindow = captureWindow
        webView?.accessibilityIdentifier = captureWindow ? "GraphicLLM.Capture" : "GraphicLLM.Workspace"
        if captureWindow {
            webView?.configuration.userContentController.addUserScript(WKUserScript(source: "window.graphicllmWindowRole = 'capture';", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        let pencil = UIPencilInteraction()
        pencil.delegate = self
        webView?.addInteraction(pencil)
        bridge?.registerPluginInstance(native)
        webView?.isOpaque = false
        webView?.backgroundColor = UIColor(red: 245.0 / 255.0, green: 244.0 / 255.0, blue: 240.0 / 255.0, alpha: 1)
        webView?.scrollView.bounces = false
        webView?.scrollView.delegate = self
        #if DEBUG
        webView?.isInspectable = true
        #endif
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { nil }
    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        // Canvas and document scrolling are handled inside the web app. Keep WebKit's outer viewport fixed.
        if scrollView.contentOffset != .zero { scrollView.setContentOffset(.zero, animated: false) }
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        webView?.scrollView.setContentOffset(.zero, animated: false)
    }

    func pencilContact(id: Int, phase: String, width: CGFloat, samples: [[CGFloat]]) {
        native.notifyListeners("pencilContact", data: ["id": id, "phase": phase, "width": width, "samples": samples])
    }

    private func pencilAction(_ preference: UIPencilPreferredAction) {
        switch preference {
        case .switchEraser: native.pencil("eraser")
        case .switchPrevious: native.pencil("previous")
        case .showColorPalette, .showInkAttributes: native.pencil("palette")
        default:
            if #available(iOS 17.5, *), preference == .showContextualPalette { native.pencil("palette") }
        }
    }
    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) { pencilAction(UIPencilInteraction.preferredTapAction) }
    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) { pencilAction(UIPencilInteraction.preferredTapAction) }
    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        if squeeze.phase == .ended { pencilAction(UIPencilInteraction.preferredSqueezeAction) }
    }

    override var keyCommands: [UIKeyCommand]? {
        if captureWindow { return super.keyCommands }
        return [("t", UIKeyModifierFlags.command, "新建画布", "newTab"),
         ("w", .command, "关闭画布", "closeTab"),
         ("t", [.command, .shift], "恢复关闭的画布", "reopenTab"),
         ("s", .command, "保存 / 导出", "save"),
         ("f", .command, "节点内搜索", "find"),
         ("k", .command, "全局搜索", "search")].map { input, modifiers, title, command in
            let key = UIKeyCommand(title: title, action: #selector(handleShortcut(_:)), input: input, modifierFlags: modifiers, propertyList: command)
            key.wantsPriorityOverSystemBehavior = true
            return key
        }
    }

    @objc private func handleShortcut(_ command: UIKeyCommand) {
        guard let name = command.propertyList as? String else { return }
        native.shortcut(name)
    }
}
