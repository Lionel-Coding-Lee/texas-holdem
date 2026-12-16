import AppKit
import UniformTypeIdentifiers
import WebKit

private let title = "德州扑克"

// The selected URL comes exclusively from AppKit. JS exchanges save text only.
private enum SaveText {
    static let limit = 5 * 1024 * 1024
    enum Failure: String, Error {
        case invalid = "请选择普通的 .txt 存档文件"
        case tooLarge = "存档超过 5 MB，无法导入或导出"
        case encoding = "存档为空或没有使用 UTF-8 编码"
    }

    static func transfer(_ text: String?, at url: URL) throws -> String? {
        guard url.isFileURL, url.pathExtension.lowercased() == "txt" else { throw Failure.invalid }
        if let text {
            guard !text.isEmpty else { throw Failure.encoding }
            guard text.utf8.count <= limit else { throw Failure.tooLarge }
            try Data(text.utf8).write(to: url, options: .atomic)
            return nil
        }
        let attributes = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard attributes.isRegularFile == true, attributes.isSymbolicLink != true else { throw Failure.invalid }
        guard (attributes.fileSize ?? 0) <= limit else { throw Failure.tooLarge }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        // Enforce the limit on bytes actually read, even if the file grows.
        var data = Data()
        while let chunk = try handle.read(upToCount: limit + 1 - data.count), !chunk.isEmpty {
            data.append(chunk)
            if data.count > limit { throw Failure.tooLarge }
        }
        guard let text = String(data: data, encoding: .utf8), !text.isEmpty else { throw Failure.encoding }
        return text
    }
}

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
    WKNavigationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    private var window: NSWindow!
    private var web: WKWebView!
    private let page = Bundle.main.url(forResource: "index", withExtension: "html")
    private var saveClick: (action: String, expires: TimeInterval)?
    private var choosingFile = false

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
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "importSave")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "exportSave")
        // An isolated world observes the user's actual button click before
        // the page handles it. The page cannot send this authorization itself.
        config.userContentController.add(self, contentWorld: .defaultClient, name: "saveClick")
        config.userContentController.addUserScript(WKUserScript(source: """
            window.addEventListener('click', event => {
              if (!event.isTrusted || event.button !== 0) return
              const button = event.target.closest?.('button[data-do]')
              if (!button || button.disabled) return
              const action = button.dataset.do
              if (action === 'save-import-file' || action === 'save-export-file') {
                window.webkit.messageHandlers.saveClick.postMessage(
                  action === 'save-import-file' ? 'importSave' : 'exportSave')
              }
            }, true)
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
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
        // Keep native controls exclusive to the bundled game.
        let allow = action.targetFrame?.isMainFrame == true && action.request.url == page
        decisionHandler(allow ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        if message.name == "toggleFullScreen" {
            window.toggleFullScreen(nil)
        } else if message.name == "saveClick", message.world == .defaultClient,
                  isGame(message), !choosingFile, let action = message.body as? String {
            saveClick = (action, ProcessInfo.processInfo.systemUptime + 2)
        }
    }

    private func isGame(_ message: WKScriptMessage) -> Bool {
        guard let page else { return false }
        return message.webView === web && web.url == page && !web.isLoading &&
            message.frameInfo.isMainFrame && message.frameInfo.request.url == page
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        let click = saveClick
        saveClick = nil
        guard message.world == .page, isGame(message), let click, click.action == message.name,
              click.expires >= ProcessInfo.processInfo.systemUptime else {
            reply(nil, "请直接点击导入或导出存档按钮")
            return
        }
        guard !choosingFile, window.attachedSheet == nil else {
            reply(nil, "请先关闭当前文件选择窗口")
            return
        }
        let panel: NSSavePanel
        let payload: String?
        if message.name == "importSave", message.body is NSNull {
            let open = NSOpenPanel()
            open.canChooseDirectories = false
            open.canChooseFiles = true
            open.allowsMultipleSelection = false
            open.resolvesAliases = false
            open.message = "选择要导入的德州扑克存档"
            panel = open
            payload = nil
        } else if message.name == "exportSave", let text = message.body as? String, !text.isEmpty {
            guard text.utf8.count <= SaveText.limit else {
                reply(nil, SaveText.Failure.tooLarge.rawValue)
                return
            }
            panel = NSSavePanel()
            panel.nameFieldStringValue = "德州扑克存档.txt"
            panel.message = "选择存档保存位置"
            payload = text
        } else {
            reply(nil, "存档参数无效")
            return
        }
        panel.allowedContentTypes = [.plainText]
        panel.allowsOtherFileTypes = false
        panel.isExtensionHidden = false
        choosingFile = true
        Task {
            defer { choosingFile = false }
            guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else {
                reply(NSNull(), nil)
                return
            }
            guard isGame(message) else {
                reply(nil, "游戏页面已刷新，请重试")
                return
            }
            do {
                let result = try await Task.detached(priority: .userInitiated) {
                    try SaveText.transfer(payload, at: url)
                }.value
                if let result { reply(result, nil) } else { reply(true, nil) }
            } catch let error as SaveText.Failure {
                reply(nil, error.rawValue)
            } catch {
                reply(nil, "读写存档失败，请检查文件和访问权限")
            }
        }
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
