import XCTest

final class AppUITests: XCTestCase {
    @MainActor func testOfflineLaunchTabsQuestionAndRotation() throws {
        let app = XCUIApplication()
        app.launch()
        let workspace = app.webViews["GraphicLLM.Workspace"].firstMatch
        let canvasMenu = workspace.buttons["画布菜单"]
        XCTAssertTrue(canvasMenu.waitForExistence(timeout: 30), app.debugDescription)
        workspace.buttons["新建画布"].firstMatch.tap()
        let closeButtons = workspace.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "关闭画布：新画布"))
        let close = closeButtons.element(boundBy: closeButtons.count - 1)
        XCTAssertTrue(close.waitForExistence(timeout: 5), app.debugDescription)
        canvasMenu.tap()
        workspace.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "新建对话")).firstMatch.tap()
        let editor = workspace.textViews["输入问题…"].firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 5), app.debugDescription)
        editor.tap()
        editor.typeText("Hello iPad")
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(canvasMenu.waitForExistence(timeout: 5))
        let rotated = expectation(for: NSPredicate { _, _ in app.frame.width > app.frame.height }, evaluatedWith: nil)
        wait(for: [rotated], timeout: 10)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertGreaterThan(editor.frame.minY, workspace.frame.minY + 100, "The editor must remain below the app header while typing")
        XCTAssertLessThan(editor.frame.minY, workspace.frame.maxY - 35, "The editor must remain above the keyboard")
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "iPad landscape with editor"
        shot.lifetime = .keepAlways
        add(shot)
        XCUIDevice.shared.orientation = .portrait
        Thread.sleep(forTimeInterval: 1)
        let tab = workspace.buttons[close.label].firstMatch
        tab.tap()
        XCTAssertTrue(tab.waitForNonExistence(timeout: 5), app.debugDescription)
    }
}
