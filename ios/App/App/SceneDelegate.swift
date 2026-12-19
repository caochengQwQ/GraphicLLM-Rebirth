import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = PencilWindow(windowScene: windowScene)
        let activity = connectionOptions.userActivities.first ?? session.stateRestorationActivity
        let anotherMain = UIApplication.shared.connectedScenes.contains { $0 !== scene && $0.userActivity?.activityType == WorkspaceScenes.mainActivity }
        let capture = activity?.activityType == WorkspaceScenes.captureActivity || anotherMain
        let controller = GraphicLLMViewController()
        controller.captureWindow = capture
        windowScene.title = capture ? "摘录助手" : "GraphicLLM"
        windowScene.userActivity = NSUserActivity(activityType: capture ? WorkspaceScenes.captureActivity : WorkspaceScenes.mainActivity)
        if capture { windowScene.sizeRestrictions?.minimumSize = CGSize(width: 320, height: 440) }
        window?.rootViewController = controller
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func stateRestorationActivity(for scene: UIScene) -> NSUserActivity? { scene.userActivity }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
