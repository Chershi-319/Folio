import AppKit
import PDFKit
import WebKit

typealias Message = [String: Any]

/// Only this image handler is exposed to the separate, temporary print view.
private final class PrintImages: NSObject, WKScriptMessageHandlerWithReply {
    let root: URL
    private let queue = DispatchQueue(label: "local.folio.print-images")
    init(_ folder: URL) { root = folder }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let src = message.body as? String else {
            replyHandler("", nil)
            return
        }
        queue.async { [root] in
            let data = imageData(src,base:root,forPrint:true)
            DispatchQueue.main.async { replyHandler(data,nil) }
        }
    }
}

/// Print pages are rendered by a local WKWebView, with no document scripts
/// or network loads. The user's visible editor never has to switch styles.
@MainActor
private final class PrintView: NSObject, WKNavigationDelegate {
    let view: WKWebView
    private let startPage = resources.appendingPathComponent("web/print.html")
    private var loaded: CheckedContinuation<Void, Error>?

    init(base:URL) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.addScriptMessageHandler(PrintImages(base), contentWorld:.page, name:"asset")
        view = WKWebView(frame:NSRect(x:0,y:0,width:620,height:850),configuration:configuration)
        super.init()
        view.navigationDelegate = self
    }
    func load() async throws {
        try await withCheckedThrowingContinuation { continuation in
            loaded = continuation
            view.loadFileURL(startPage, allowingReadAccessTo:startPage.deletingLastPathComponent())
        }
    }
    func webView(_ webView:WKWebView, decidePolicyFor action:WKNavigationAction,
                 decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
        let local = action.request.url?.isFileURL == true &&
            action.request.url?.standardizedFileURL.path == startPage.standardizedFileURL.path
        let allowed = local && action.targetFrame?.isMainFrame == true
        decisionHandler(allowed ? .allow : .cancel)
        if !allowed { fail(UserIssue("无法加载本地排版页面。")) }
    }
    func webView(_ webView:WKWebView, didFinish navigation: WKNavigation!) {
        loaded?.resume()
        loaded = nil
    }
    func fail(_ error:Error) {
        loaded?.resume(throwing:error)
        loaded = nil
    }
    func webView(_ webView:WKWebView,didFail navigation:WKNavigation!,withError error:Error) { fail(error) }
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) { fail(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail(UserIssue("排版进程已退出。")) }
    func stop() {
        fail(CancellationError())
        view.stopLoading()
    }
}

/// WebKit renders each sheet in isolation. Resolve references only after every
/// page has joined the final PDF, including links to headings on later pages.
private struct PrintLinks {
    private var targets: [Int:(page:Int,point:CGPoint)] = [:]
    private var sources: [Int:[(id:Int,rect:CGRect)]] = [:]

    mutating func record(_ result: Any?, index: Int, page: PDFPage, sheet: CGSize) {
        guard let layout = result as? Message, page.rotation == 0 else { return }
        let box = page.bounds(for:.mediaBox)
        guard box.width.isFinite, box.height.isFinite, !box.isEmpty else { return }
        // CSS starts at the top left, PDF at the bottom left. WebKit rounds
        // fractional A4 paper sizes to whole points without scaling the text.
        let sx = abs(box.width - sheet.width) < 1 ? 1 : box.width / sheet.width
        let sy = abs(box.height - sheet.height) < 1 ? 1 : box.height / sheet.height
        for item in layout["targets"] as? [Message] ?? [] {
            guard let id = item["id"] as? Int, id > 0, targets[id] == nil,
                  let y = item["y"] as? Double, y >= 0, y < sheet.height else { continue }
            let top = box.maxY - y * sy
            guard top >= box.minY else { continue }
            targets[id] = (index, CGPoint(x:box.minX,y:top))
        }
        for item in layout["links"] as? [Message] ?? [] {
            guard let id = item["id"] as? Int, id > 0,
                  let x = item["x"] as? Double, let y = item["y"] as? Double,
                  let w = item["w"] as? Double, let h = item["h"] as? Double,
                  x >= 0, y >= 0, w > 0, h > 0, x + w <= sheet.width, y + h <= sheet.height
            else { continue }
            let rect = CGRect(x:box.minX + x * sx, y:box.maxY - (y + h) * sy, width:w * sx, height:h * sy)
            guard !rect.isEmpty, box.contains(rect) else { continue }
            sources[index,default:[]].append((id,rect))
        }
    }

    func install(in pdf: PDFDocument) throws {
        let border = PDFBorder()
        border.lineWidth = 0
        for (index, links) in sources {
            try Task.checkCancellation()
            guard let page = pdf.page(at:index) else { continue }
            var used = Set<NSValue>()
            for existing in page.annotations where existing.type == "Link" {
                if existing.url?.isFileURL == true {
                    page.removeAnnotation(existing)
                } else {
                    used.insert(NSValue(rect:existing.bounds))
                }
            }
            // Wrapped labels need one annotation per distinct line rectangle.
            for link in links {
                guard let target = targets[link.id], let destination = pdf.page(at:target.page),
                      used.insert(NSValue(rect:link.rect)).inserted else { continue }
                let annotation = PDFAnnotation(bounds:link.rect,forType:.link,withProperties:nil)
                annotation.border = border
                annotation.action = PDFActionGoTo(destination:PDFDestination(page:destination,at:target.point))
                page.addAnnotation(annotation)
            }
        }
    }
}

/// One immutable pair. Preview and export use exactly the same PDF bytes.
final class Proof {
    let id: Int
    let markdown: String
    let folder = scratch.appendingPathComponent(UUID().uuidString, isDirectory:true)
    let base: URL
    private let settings: Message
    private var pageCount = 0

    init(_ request: Message, base: URL, markdown: String) {
        self.id = request["id"] as? Int ?? 0
        self.markdown = markdown
        self.base = base
        let size = request["size"] as? Int ?? 12
        let margin = request["margin"] as? Int ?? 25
        settings = ["paper":request["paper"] as? String == "Letter" ? "Letter" : "A4",
                    "size":(11...14).contains(size) ? size : 12,
                    "margin":[20,25,30].contains(margin) ? margin : 25,
                    "numbers":request["numbers"] as? Bool ?? true]
    }

    deinit { try? files.removeItem(at:folder) }

    @MainActor func render() async throws {
        try ensureDirectory(folder)
        let printer = PrintView(base:base)
        let view = printer.view
        defer { printer.stop() }
        do {
            try Task.checkCancellation()
            try await printer.load()
            try Task.checkCancellation()
            let result = try await view.callAsyncJavaScript("return await window.preparePrint(raw,settings)",
                arguments:["raw":markdown,"settings":settings],in:nil,contentWorld:.page)
            guard let data = result as? Message, let count = data["count"] as? Int, count > 0,
                  let width = data["w"] as? Double, let height = data["h"] as? Double,
                  width.isFinite, height.isFinite, width > 0, height > 0,
                  let encoded = data["docx"] as? String, let bytes = Data(base64Encoded:encoded),
                  bytes.starts(with:[0x50,0x4b]) else { throw UserIssue("未能完整生成 Word 文件。") }
            try bytes.write(to:folder.appendingPathComponent("document.docx"),options:.atomic)
            let pdf = PDFDocument()
            var links = PrintLinks()
            let config = WKPDFConfiguration()
            let sheet = CGSize(width:width,height:height)
            config.rect = CGRect(origin:.zero,size:sheet)
            for index in 0..<count {
                try Task.checkCancellation()
                let layout = try await view.callAsyncJavaScript("return await window.showPrintPage(index)",
                     arguments:["index":index],in:nil,contentWorld:.page)
                let buffer = try await view.pdf(configuration:config)
                guard let part=PDFDocument(data:buffer), let page=part.page(at:0) else {
                    throw UserIssue("第 \(index+1) 页未能生成，请重试。")
                }
                pdf.insert(page,at:index)
                links.record(layout,index:index,page:page,sheet:sheet)
            }
            try links.install(in:pdf)
            guard pdf.pageCount == count, pdf.write(to:folder.appendingPathComponent("document.pdf")) else {
                throw UserIssue("无法生成完整的 PDF。")
            }
            pageCount=count
        } catch let error as UserIssue {
            throw error
        } catch {
            let detail=(error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
            throw UserIssue("无法生成预览。"+(detail ?? error.localizedDescription))
        }
    }

    func preview(_ number: Int) throws -> Message {
        guard number > 0 && number <= pageCount,
              let document = PDFDocument(url: folder.appendingPathComponent("document.pdf")),
              let page = document.page(at: number - 1) else { throw UserIssue("无法读取指定页。") }
        let box = page.bounds(for: .mediaBox)
        let scale = 1370 / box.width
        let width = Int(ceil(scale * box.width)), height = Int(ceil(scale * box.height))
        guard let c = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw UserIssue("预览内存不足。") }
        c.scaleBy(x: scale, y: scale)
        c.setFillColor(CGColor(gray: 1, alpha: 1))
        c.fill(box)
        page.draw(with: .mediaBox, to: c)
        guard let image = c.makeImage(),
              let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
        else { throw UserIssue("无法显示排版预览。") }
        return ["type":"preview", "id":id, "data":"data:image/png;base64," + png.base64EncodedString(), "page":number, "pages":pageCount]
    }

    func save(_ message: Message) throws -> URL? {
        let name = (message["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let types = ["docx","pdf"].filter { message[$0] as? Bool == true }
        guard !types.isEmpty else { throw UserIssue("请至少选择一种文件格式。") }
        guard !name.isEmpty, !name.hasPrefix("."), name.utf8.count <= 245,
              !name.contains("/"), !name.contains(":"), name.rangeOfCharacter(from: .controlCharacters) == nil
        else { throw UserIssue("请填写有效的文件名，不含 / 或冒号。") }
        let panel = NSOpenPanel()
        panel.title = "选择导出文件夹"
        panel.prompt = "导出"
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.message = types.map { name + "." + $0 }.joined(separator: "、")
        guard panel.runModal() == .OK, let dir = panel.url else { return nil }
        let paths = types.map { dir.appendingPathComponent(name + "." + $0) }
        let existing = paths.filter { files.fileExists(atPath: $0.path) }
        if !existing.isEmpty {
            for target in existing {
                let values = try target.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
                guard values.isRegularFile == true, values.isSymbolicLink != true else {
                    throw UserIssue("目标同名路径不是普通文件，请更改文件名。")
                }
            }
            let confirm = NSAlert()
            confirm.messageText = "替换已有文件？"
            confirm.informativeText = existing.map(\.lastPathComponent).joined(separator: "、")
            confirm.addButton(withTitle: "取消")
            confirm.addButton(withTitle: "替换")
            guard confirm.runModal() == .alertSecondButtonReturn else { return nil }
        }
        for (type,path) in zip(types,paths) {
            let data = try Data(contentsOf: folder.appendingPathComponent("document." + type))
            try data.write(to: path, options: existing.contains(path) ? .atomic : .withoutOverwriting)
        }
        return dir
    }
}
