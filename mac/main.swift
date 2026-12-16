import AppKit
import WebKit

private let title = "德州扑克"

@MainActor
private func makeMenu() -> NSMenu {
    let bar = NSMenu()
    func submenu(_ name: String) -> NSMenu {
        let item = bar.addItem(withTitle: name, action: nil, keyEquivalent: "")
        let menu = NSMenu(title: name)
        item.submenu = menu
        return menu
    }

    let app = submenu(title)
    app.addItem(withTitle: "关于\(title)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    app.addItem(.separator())
    app.addItem(withTitle: "隐藏\(title)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    app.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h").keyEquivalentModifierMask = [.command, .option]
    app.addItem(withTitle: "全部显示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    app.addItem(.separator())
    app.addItem(withTitle: "退出\(title)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

    let edit = submenu("编辑")
    edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
    edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
    edit.addItem(.separator())
    edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

    let window = submenu("窗口")
    window.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    window.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    window.addItem(withTitle: "进入全屏幕", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f").keyEquivalentModifierMask = [.command, .control]
    window.addItem(.separator())
    window.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    NSApp.windowsMenu = window
    return bar
}

@MainActor
private final class TableApp: NSObject, NSApplicationDelegate, NSWindowDelegate,
    WKNavigationDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var web: WKWebView!
    private let page = Bundle.main.url(forResource: "index", withExtension: "html")

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let page else {
            let alert = NSAlert()
            alert.messageText = "找不到游戏文件"
            alert.informativeText = "请重新构建或复制完整的德州扑克应用。"
            alert.runModal()
            NSApp.terminate(nil)
            return
        }
        NSApp.mainMenu = makeMenu()
        NSApp.appearance = NSAppearance(named: .darkAqua)
        let mask: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 820)
        let space = NSWindow.contentRect(forFrameRect: screen, styleMask: mask)
        let size = NSSize(width: min(1280, space.width), height: min(820, space.height))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: mask, backing: .buffered, defer: false)
        window.title = title
        window.contentMinSize = NSSize(width: min(size.width, 860), height: min(size.height, 620))
        window.collectionBehavior = [.fullScreenPrimary]
        window.tabbingMode = .disallowed
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("PokerTable")

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "toggleFullScreen")
        config.userContentController.addUserScript(WKUserScript(
            source: "window.nativeFullScreen = false",
            injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.underPageBackgroundColor = NSColor(srgbRed: 0.02, green: 0.07, blue: 0.08, alpha: 1)
        window.contentView = web
        window.makeFirstResponder(web)
        window.makeKeyAndOrderFront(nil)
        web.loadFileURL(page, allowingReadAccessTo: page)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        // Keep the native full-screen bridge exclusive to the bundled game.
        let allow = action.targetFrame?.isMainFrame == true && action.request.url == page
        decisionHandler(allow ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.name == "toggleFullScreen" else { return }
        window.toggleFullScreen(nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { syncFullScreen() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    func windowDidEnterFullScreen(_ notification: Notification) { syncFullScreen() }
    func windowDidExitFullScreen(_ notification: Notification) { syncFullScreen() }

    private func syncFullScreen() {
        let active = window.styleMask.contains(.fullScreen)
        web.evaluateJavaScript("""
            window.nativeFullScreen = \(active);
            window.dispatchEvent(new Event('nativefullscreenchange'));
            """)
    }
}

private let app = NSApplication.shared
private let delegate = TableApp()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
