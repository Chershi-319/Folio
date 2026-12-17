import AppKit
import WebKit
import UniformTypeIdentifiers

// Keep macOS's traffic lights and full-screen behavior while the document fills the title bar.
final class EditorWindow: NSWindow {
    private var press: NSEvent?

    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown { press = event }
        if event.type == .leftMouseUp { press = nil }
        super.sendEvent(event)
    }

    func startMoving() {
        guard let event = press, NSEvent.pressedMouseButtons & 1 != 0 else { return }
        press = nil
        if event.clickCount == 2 { performZoom(nil) }
        else { performDrag(with: event) }
    }
}

final class EditorView: WKWebView {
    var dropFile: ((URL) -> Void)?
    var documentOpen = false

    override func validateUserInterfaceItem(_ item: NSValidatedUserInterfaceItem) -> Bool {
        if !documentOpen, [#selector(NSText.cut(_:)), #selector(NSText.copy(_:)),
                           #selector(NSText.paste(_:)), #selector(NSText.selectAll(_:))].contains(item.action) {
            return false
        }
        return super.validateUserInterfaceItem(item)
    }

    private func manuscript(_ info: NSDraggingInfo) -> URL? {
        let pb = info.draggingPasteboard
        guard pb.types?.contains(.fileURL) == true,
              let url = (pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL])?.first,
              markdownExtensions.contains(url.pathExtension.lowercased()) else { return nil }
        return url
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if manuscript(sender) != nil { return .copy }
        return super.draggingEntered(sender)
    }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        if manuscript(sender) != nil { return .copy }
        return super.draggingUpdated(sender)
    }
    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if manuscript(sender) != nil { return true }
        return super.prepareForDragOperation(sender)
    }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if let url = manuscript(sender) {
            DispatchQueue.main.async { self.dropFile?(url) }
            return true
        }
        return super.performDragOperation(sender)
    }
}

final class Application: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    var window: EditorWindow!
    private var web: EditorView!
    private let webDir = resources.appendingPathComponent("web", isDirectory: true)
    private let converters = DispatchQueue(label: "local.folio.proof", qos: .userInitiated)
    private let images = DispatchQueue(label: "local.folio.images", qos: .userInitiated)
    private var ready = false
    private var pending: URL?
    private var current: Manuscript? { didSet { web.documentOpen = hasDocument } }
    private var recentFiles: [String: URL] = [:]
    var hasDocument: Bool { current != nil }
    private var printJob: Task<Void, Never>?
    private var proof: Proof? { didSet { printJob?.cancel() } }
    var helpWindow: NSWindow?
    let updates = UpdateChecker(installed: Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "")
    private var updatePanelOpen = false
    private var exported: URL?

    func applicationDidFinishLaunching(_ notification: Notification) {
        setUpMenu()
        let bounds = (NSScreen.main?.visibleFrame ?? NSRect(x:0, y:0, width:1330, height:890))
        let size = NSSize(width: min(1280, bounds.width - 44), height: min(830, bounds.height - 36))
        let frame = NSRect(origin: .zero, size: size)
        window = EditorWindow(contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.delegate = self
        window.title = "Folio"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        // Use AppKit's unified height so the three controls align with the web title row.
        window.toolbarStyle = .unified
        window.titlebarSeparatorStyle = .none
        let toolbar = NSToolbar()
        toolbar.showsBaselineSeparator = false
        toolbar.displayMode = .iconOnly
        window.toolbar = toolbar
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: min(880, size.width), height: min(590, size.height))
        window.backgroundColor = NSColor(srgbRed: 0.963, green: 0.957, blue: 0.943, alpha: 1)
        window.appearance = NSAppearance(named: .aqua)
        window.center()

        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "native")
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let view = EditorView(frame: frame, configuration: config)
        view.autoresizingMask = [.width, .height]
        view.navigationDelegate = self
        view.dropFile = { [weak self] url in self?.openURL(url) }
        view.allowsBackForwardNavigationGestures = false
        view.allowsMagnification = false
        view.registerForDraggedTypes([.fileURL])
        view.underPageBackgroundColor = window.backgroundColor
        self.web = view
        window.contentView = view
        view.loadFileURL(webDir.appendingPathComponent("index.html"), allowingReadAccessTo: webDir)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(view)
        NSApp.activate(ignoringOtherApps: true)
        if pending == nil, let arg = CommandLine.arguments.dropFirst().first(where: {
            markdownExtensions.contains(URL(fileURLWithPath: $0).pathExtension.lowercased())
        }) { pending = URL(fileURLWithPath: arg) }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard let url = urls.first(where: { $0.isFileURL }) else { return }
        openURL(url)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        return canLeave() ? .terminateNow : .terminateCancel
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if updatePanelOpen {
            send(["type":"closeUpdates"])
            return false
        }
        if hasDocument {
            showHome()
            return false
        }
        helpWindow?.close()
        return true
    }
    func applicationWillTerminate(_ notification: Notification) {
        try? files.removeItem(at: scratch)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let target = navigationAction.request.url, target.isFileURL,
              target.standardizedFileURL.path == webDir.appendingPathComponent("index.html").standardizedFileURL.path,
              navigationAction.targetFrame?.isMainFrame == true else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        updatePanelOpen = false
        webView.loadFileURL(webDir.appendingPathComponent("index.html"), allowingReadAccessTo: webDir)
    }

    func send(_ payload: Message) {
        guard ready, let json = try? JSONSerialization.data(withJSONObject: payload) else { return }
        let js = "window.receive(" + String(decoding: json, as: UTF8.self) + "); void 0"
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    func error(_ issue: Error, id: Int? = nil) {
        var msg: Message = ["type":"error","message":issue.localizedDescription]
        if let id = id { msg["id"] = id }
        send(msg)
    }

    // An open panel is shown before discard confirmation. Cancelling selection never discards edits.
    private func canLeave() -> Bool {
        guard let doc = current, doc.dirty else { return true }
        let alert = NSAlert()
        alert.messageText = "保存对“\(doc.name)”的更改？"
        alert.informativeText = "如果不保存，本次修改将会丢失。"
        alert.addButton(withTitle:"保存")
        alert.addButton(withTitle:"取消").keyEquivalent = "\u{1b}"
        let discard = alert.addButton(withTitle:"不保存")
        discard.hasDestructiveAction = true
        switch alert.runModal() {
        case .alertFirstButtonReturn: return save(asCopy:false)
        case .alertThirdButtonReturn: return true
        default: return false
        }
    }

    private func showHome() {
        guard canLeave() else { return }
        current = nil
        proof = nil
        exported = nil
        recentFiles.removeAll()
        window.title = "Folio"
        window.isDocumentEdited = false
        send(["type":"home","version":updates.installed])
    }

    private func show(_ doc: Manuscript) {
        current = doc
        proof = nil
        exported = nil
        recentFiles.removeAll()
        window.title = doc.name
        window.isDocumentEdited = doc.dirty
        var message: Message = ["type":"file","session":doc.sessionID,"markdown":doc.markdown,
                                "name":doc.name,"demo":doc.demo,"untitled":doc.file == nil]
        if doc.dirty { message["savedText"] = doc.savedText }
        send(message)
        if let file = doc.file { NSDocumentController.shared.noteNewRecentDocumentURL(file) }
        window.makeKeyAndOrderFront(nil)
    }

    // Keep absolute URLs out of the page. Each list request replaces the previous IDs.
    private func sendRecents() {
        recentFiles.removeAll()
        var items: [[String:String]] = []
        for file in NSDocumentController.shared.recentDocumentURLs {
            guard file.isFileURL, markdownExtensions.contains(file.pathExtension.lowercased()),
                  files.isReadableFile(atPath:file.path) else { continue }
            let id = UUID().uuidString
            recentFiles[id] = file
            items.append(["id":id, "name":file.lastPathComponent,
                          "folder":file.deletingLastPathComponent().lastPathComponent])
        }
        send(["type":"recents","items":items])
    }

    private func clearRecents() {
        let alert = NSAlert()
        alert.messageText = "清除最近打开的记录？"
        alert.informativeText = "只清除 Folio 的最近文稿列表，磁盘上的文件会保留。"
        alert.addButton(withTitle:"清除记录").hasDestructiveAction = true
        alert.addButton(withTitle:"取消").keyEquivalent = "\u{1b}"
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        NSDocumentController.shared.clearRecentDocuments(nil)
        recentFiles.removeAll()
        send(["type":"recents","items":[]])
    }

    private func openURL(_ url: URL, recent: Bool = false) {
        guard ready else { pending = url; return }
        if current?.file == url.standardizedFileURL.resolvingSymlinksInPath() {
            window.makeKeyAndOrderFront(nil)
            return
        }
        do {
            let next = try Manuscript(url:url)
            guard canLeave() else { return }
            if current?.file != next.file { show(next) }
        } catch {
            if recent {
                sendRecents()
                self.error(error as? UserIssue ?? UserIssue("无法打开这份文稿，请检查文件是否已移动或权限是否已更改。"))
            } else {
                if current == nil { showHome() }
                self.error(error)
            }
        }
    }

    private func chooseFile() {
        let open = NSOpenPanel()
        open.title = "打开 Markdown"
        open.allowedContentTypes = markdownExtensions.compactMap { UTType(filenameExtension:$0) }
        open.canChooseDirectories = false
        open.allowsMultipleSelection = false
        if open.runModal() == .OK, let url = open.url { openURL(url) }
    }

    private func chooseImage() throws {
        let open = NSOpenPanel()
        open.title = "插入图片"
        open.message = "图片将复制到文档旁的 assets 文件夹。"
        open.allowedContentTypes = imageTypes.keys.compactMap { UTType(filenameExtension:$0) }
        open.canChooseDirectories = false
        guard open.runModal() == .OK, let url = open.url, let doc = current else { return }
        let src = try doc.insertImage(url)
        send(["type":"insertImage","src":src,"alt":url.deletingPathExtension().lastPathComponent])
    }

    @discardableResult private func save(asCopy: Bool) -> Bool {
        guard let doc = current else { return false }
        var destination: URL? = asCopy ? nil : doc.file
        if let url = destination, let original = doc.original,
           (try? Data(contentsOf: url, options: .mappedIfSafe)) != original {
            let alert = NSAlert()
            alert.messageText = "磁盘上的文件已经更改"
            alert.informativeText = "可以另存一份，保留磁盘上的版本。"
            alert.addButton(withTitle: "另存为…")
            alert.addButton(withTitle: "取消")
            alert.addButton(withTitle: "覆盖磁盘版本").hasDestructiveAction = true
            switch alert.runModal() {
            case .alertFirstButtonReturn: destination = nil
            case .alertThirdButtonReturn: break
            default: return false
            }
        }
        if destination == nil {
            let panel = NSSavePanel()
            panel.title = "存储 Markdown"
            panel.nameFieldStringValue = doc.name
            panel.canCreateDirectories = true
            panel.isExtensionHidden = false
            panel.allowedContentTypes = markdownExtensions.compactMap { UTType(filenameExtension:$0) }
            panel.message = "文档内的本地图片会随文件一起保存。"
            if let dir = doc.file?.deletingLastPathComponent() { panel.directoryURL = dir }
            guard panel.runModal() == .OK, let url = panel.url else { return false }
            destination = url
        }
        guard let url = destination else { return false }
        do {
            try doc.write(url)
            window.isDocumentEdited = false
            window.title = doc.name
            NSDocumentController.shared.noteNewRecentDocumentURL(url)
            send(["type":"saved","session":doc.sessionID,"name":doc.name,"markdown":doc.savedText])
            return true
        } catch {
            self.error(error)
            return false
        }
    }

    private func start() {
        guard !ready else { return }
        ready = true
        if let doc = current { show(doc) }
        if let first = pending {
            pending = nil
            openURL(first)
        } else if current == nil {
            showHome()
        }
        updates.onChange = { [weak self] in
            guard let self else { return }
            self.send(self.updates.message())
        }
        updates.launch()
    }

    private func sendProof(_ job: Proof, page: Int, render: Bool) {
        if render {
            printJob = Task { @MainActor in
                do {
                    try await job.render()
                    if self.proof === job { self.sendProof(job,page:1,render:false) }
                } catch {
                    if self.proof === job { self.error(error,id:job.id) }
                }
            }
            return
        }
        converters.async {
            guard DispatchQueue.main.sync(execute: { self.proof === job }) else { return }
            do {
                let data = try job.preview(page)
                DispatchQueue.main.async { if self.proof === job { self.send(data) } }
            } catch {
                DispatchQueue.main.async { if self.proof === job { self.error(error,id:job.id) } }
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.webView === web, let msg = message.body as? Message,
              let kind = msg["type"] as? String else { return }
        let id = msg["id"] as? Int
        do {
            if kind == "ready" { start(); return }
            guard ready else { return }
            switch kind {
            case "updatePanel":
                updatePanelOpen = msg["open"] as? Bool ?? false
                return
            case "checkUpdates": updates.check(); return
            case "updateAutomatic":
                if let enabled = msg["enabled"] as? Bool { updates.setAutomatic(enabled) }
                return
            case "updateBeta":
                if let enabled = msg["enabled"] as? Bool { updates.setBeta(enabled) }
                return
            case "updateReleases":
                guard updates.failure != nil else { return }
                if !NSWorkspace.shared.open(URL(string:"https://github.com/Chershi-319/Folio/releases")!) {
                    send(["type":"updateOpenError"])
                }
                return
            case "updateDownload":
                guard let release = updates.available, release.tag == msg["tag"] as? String else {
                    send(updates.message())
                    return
                }
                // Only the selected release can be opened. No path or URL
                // supplied by a document or by release notes is ever used.
                if !NSWorkspace.shared.open(release.pageURL) {
                    send(["type":"updateOpenError"])
                }
                return
            case "drag": window.startMoving(); return
            case "home": showHome(); return
            case "open": chooseFile(); return
            case "new":
                let blank = try Manuscript()
                if canLeave() { show(blank) }
                return
            case "sample":
                let sample = try Manuscript(url:resources.appendingPathComponent("demo/海上观星.md"),sample:true)
                if canLeave() { show(sample) }
                return
            case "guide": showGuide(nil); return
            case "about": NSApp.orderFrontStandardAboutPanel(nil); return
            case "contact":
                NSWorkspace.shared.open(URL(string:"https://github.com/Chershi-319/Folio/issues")!)
                return
            case "recents" where !hasDocument: sendRecents(); return
            case "clearRecents" where !hasDocument: clearRecents(); return
            case "openRecent" where !hasDocument:
                guard let key = msg["id"] as? String, let url = recentFiles[key] else {
                    sendRecents()
                    throw UserIssue("最近打开的记录已更新，请重新选择。")
                }
                openURL(url,recent:true)
                return
            default: break
            }
            guard let doc = current else { return }
            switch kind {
            case "change":
                guard msg["session"] as? String == doc.sessionID, let text = msg["markdown"] as? String else { return }
                doc.markdown = text
                window.isDocumentEdited = doc.dirty
            case "save":
                guard msg["session"] as? String == doc.sessionID, let text = msg["markdown"] as? String else { return }
                doc.markdown = text
                window.isDocumentEdited = doc.dirty
                save(asCopy: msg["as"] as? Bool ?? false)
            case "link":
                guard let href = msg["href"] as? String, let u = URL(string: href),
                      let scheme = u.scheme?.lowercased(), ["https","http"].contains(scheme),
                      u.host != nil, u.user == nil, u.password == nil else { return }
                let confirm = NSAlert()
                confirm.messageText = "在浏览器中打开链接？"
                confirm.informativeText = u.absoluteString
                confirm.addButton(withTitle:"打开")
                confirm.addButton(withTitle:"取消")
                if confirm.runModal() == .alertFirstButtonReturn { NSWorkspace.shared.open(u) }
            case "image": try chooseImage()
            case "resolve":
                guard let src = msg["src"] as? String else { return }
                let root = doc.base
                images.async {
                    let data = imageData(src,base:root)
                    DispatchQueue.main.async {
                        if self.current === doc { self.send(["type":"asset","src":src,"data":data]) }
                    }
                }
            case "closeProof": proof = nil
            case "render":
                let job = Proof(msg,base:doc.base,markdown:msg["markdown"] as? String ?? doc.markdown)
                proof = job
                sendProof(job,page:1,render:true)
            case "page":
                guard let job = proof, id == job.id else { throw UserIssue("请重新生成预览。") }
                sendProof(job,page:msg["page"] as? Int ?? 1,render:false)
            case "export":
                guard let job = proof, id == job.id, job.markdown == doc.markdown else {
                    throw UserIssue("文档已更新，请重新生成预览。")
                }
                if let url = try job.save(msg) {
                    exported = url
                    send(["type":"exported","id":job.id,"path":url.path])
                } else { send(["type":"cancelled","id":job.id]) }
            case "reveal":
                if let url = exported { NSWorkspace.shared.open(url) }
            default: break
            }
        } catch { self.error(error,id:id) }
    }
}

let app = NSApplication.shared
let delegate = Application()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
