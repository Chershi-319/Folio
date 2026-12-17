#!/bin/bash
# Exercise production WKWebView and PDFKit in a private background test bundle.
set -euo pipefail
cd "$(dirname "$0")/.."
WORK=$(mktemp -d /private/tmp/folio-tests.XXXXXXXX)
trap 'rm -rf -- "$WORK"' EXIT
APP="$WORK/FolioTest.app"
mkdir -p "$APP/Contents/MacOS"
ditto --noextattr "${FOLIO_TEST_APP:-dist/Folio.app}/Contents/Resources" "$APP/Contents/Resources"
cp tools/Info.plist "$APP/Contents/"
plutil -replace CFBundleIdentifier -string local.folio.integration "$APP/Contents/Info.plist"
plutil -insert LSUIElement -bool true "$APP/Contents/Info.plist"
# Keep windows hidden, simulate modal responses and never touch system recent documents.
sed -e 's/if let existing = helpWindow { existing.makeKeyAndOrderFront(nil); return }/if helpWindow != nil { return }/' \
    -e '/window.makeKeyAndOrderFront(nil)/d' \
    -e '/panel.makeKeyAndOrderFront(nil)/d' native/Menu.swift > "$WORK/Menu.swift"
sed -e '/window.makeKeyAndOrderFront(nil)/d' \
    -e '/NSApp.activate(ignoringOtherApps:/d' \
    -e 's/NSDocumentController.shared/testRecents/g' \
    -e 's/^    let updates = UpdateChecker(.*$/    lazy var updates = testUpdates()/' \
    -e 's/alert.runModal()/testResponse/g' \
    -e 's/app.setActivationPolicy(.regular)/app.setActivationPolicy(.accessory)/' \
    -e 's/private let webDir/let webDir/' -e 's/private var web:/var web:/' \
    -e 's/private var ready/var ready/' -e 's/private var current/var current/' \
    -e 's/private var proof/var proof/' -e '/^app.run()/d' native/main.swift > "$WORK/main.swift"
cat >> "$WORK/main.swift" <<'SWIFT'
import PDFKit
let preferencesDomain = "local.folio.test."+UUID().uuidString
@MainActor func testUpdates() -> UpdateChecker {
    let version = Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as! String
    return UpdateChecker(installed:version, defaults:UserDefaults(suiteName:preferencesDomain)!, fetch:{
        Data(#"[{"tag_name":"v99.1.0-beta.1","draft":false,"prerelease":true,"body":"测试文稿"}]"#.utf8)
    })
}
final class TestRecents {
    var recentDocumentURLs: [URL] = []
    func noteNewRecentDocumentURL(_ url: URL) {
        recentDocumentURLs.removeAll { $0 == url }
        recentDocumentURLs.insert(url, at:0)
    }
    func clearRecentDocuments(_ sender: Any?) { recentDocumentURLs.removeAll() }
}
let testRecents = TestRecents()
var testResponse: NSApplication.ModalResponse = .alertSecondButtonReturn
func finish(_ msg:String,_ status:Int32) -> Never {
    UserDefaults(suiteName:preferencesDomain)?.removePersistentDomain(forName:preferencesDomain)
    print(msg)
    try? files.removeItem(at:scratch)
    exit(status)
}
@MainActor func checkLongDocument(_ base: URL) async throws {
    delegate.showGuide(nil)
    guard let guide = delegate.helpWindow?.contentView as? WKWebView else {finish("No guide window",1)}
    for _ in 0..<100 where guide.isLoading { try await Task.sleep(nanoseconds:50_000_000) }
    let title = try await guide.evaluateJavaScript("document.querySelector('h1').textContent")
    guard title as? String == "Folio 使用指南" else {finish("Guide did not load",1)}
    delegate.helpWindow?.close()
    let text = "# Folio\n\n" + (1...80).map { "Entry-\($0)-End 测试分页与页码。" }.joined(separator:"\n\n")
    let job = Proof(["id":7,"paper":"Letter","margin":30,"size":14,"numbers":false],base:base,markdown:text)
    try await job.render()
    guard let pdf=PDFDocument(url:job.folder.appendingPathComponent("document.pdf")),
          pdf.pageCount >= 3,let all=pdf.string,
          pdf.page(at:0)?.bounds(for:.mediaBox).size == CGSize(width:612,height:792)
        else {finish("Missing Letter pages",1)}
    for i in 1...80 where all.components(separatedBy:"Entry-\(i)-End").count != 2 {
        finish("PDF content missing or duplicated at entry \(i)",1)
    }
    let end=try job.preview(pdf.pageCount)
    guard end["page"] as? Int == pdf.pageCount else {finish("Wrong last page",1)}
}
@MainActor func checkPDFLinks(_ base: URL) async throws {
    let paragraphs = (1...61).map { "观测任务 \($0) 的说明。" }.joined(separator:"\n\n")
    let text = """
    # 项目目录

    [研究分工](#一-研究分工) · [外部说明](https://example.org/guide#notes) · [缺失引用](#不存在)

    \(paragraphs)

    ## 一、研究分工

    [返回目录](#项目目录)
    """
    let job = Proof(["id":8,"paper":"A4"],base:base,markdown:text)
    try await job.render()
    // Reopen the saved file. Hit-test the actual printed glyphs, not the rectangles
    // from JavaScript, so an upside-down annotation or stale page index fails.
    guard let pdf = PDFDocument(url:job.folder.appendingPathComponent("document.pdf")),
          pdf.pageCount >= 3, let first = pdf.page(at:0), let last = pdf.page(at:pdf.pageCount-1)
        else { finish("Missing pages in linked PDF",1) }
    func bounds(_ label:String, on page:PDFPage) -> CGRect {
        // Some macOS fonts encode 工 and 一 as the corresponding Kangxi radicals.
        let text = (page.string ?? "").precomposedStringWithCompatibilityMapping as NSString
        let range = text.range(of:label)
        guard range.location != NSNotFound, let match = page.selection(for:range)
            else { finish("Missing PDF label \(label)",1) }
        return match.bounds(for:page)
    }
    func annotation(_ label:String, on page:PDFPage) -> PDFAnnotation? {
        let rect = bounds(label,on:page)
        return page.annotation(at:CGPoint(x:rect.midX,y:rect.midY))
    }
    for (label,from,heading,to) in [("研究分工",first,"一、研究分工",last),("返回目录",last,"项目目录",first)] {
        let title = bounds(heading,on:to)
        guard let hit = annotation(label,on:from), hit.type == "Link", hit.url == nil,
              from.bounds(for:.mediaBox).contains(hit.bounds),
              let action = hit.action as? PDFActionGoTo, let target = action.destination.page,
              pdf.index(for:target) == pdf.index(for:to),
              abs(action.destination.point.y - title.maxY) < 10,
              from.annotations.filter({ $0.action is PDFActionGoTo }).count == 1
            else { finish("Incorrect PDF jump for \(label)",1) }
    }
    guard annotation("缺失引用",on:first) == nil,
          annotation("外部说明",on:first)?.url?.absoluteString == "https://example.org/guide#notes"
        else { finish("Unexpected missing or external PDF link",1) }
}
@MainActor func waitFor(_ condition: String) async throws {
    for _ in 0..<200 {
        if delegate.ready {
            let state = try await delegate.web.evaluateJavaScript("""
                (() => {
                    const $ = x => document.getElementById(x);
                    if ($('toast').textContent || $('renderStatus').textContent && !$('retry').hidden)
                        return 'error ' + $('toast').textContent + $('renderStatus').textContent;
                    return !!(\(condition));
                })()
                """)
            if let issue = state as? String { finish(issue,1) }
            if state as? Bool == true { return }
        }
        try await Task.sleep(nanoseconds:50_000_000)
    }
    finish("Timed out waiting for \(condition)",1)
}
@MainActor func click(_ selector: String) async throws {
    _ = try await delegate.web.evaluateJavaScript("document.querySelector('\(selector)').click(); true")
}
@MainActor func checkMenu(_ documentOpen: Bool) {
    let items = NSApp.mainMenu!.items.flatMap { $0.submenu?.items ?? [] }
    for kind in ["new","open","save","saveAs","export","undo","bold","split"] {
        let enabled = documentOpen || kind == "new" || kind == "open"
        guard let item = items.first(where:{ $0.representedObject as? String == kind }),
              delegate.validateMenuItem(item) == enabled else {finish("Wrong menu state for \(kind)",1)}
    }
}
@MainActor func checkHome() async throws {
    let version = Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as! String
    let home = "!$('home').hidden && $('header').hidden && !$('welcome').hidden"
    try await waitFor(home + " && $('homeVersion').textContent.includes('\(version)')")
    try await waitFor("$('folioLogo').naturalWidth > 0 && $('homeNew').offsetWidth>0 && getComputedStyle($('welcome')).opacity==='1'")
    if let path=ProcessInfo.processInfo.environment["FOLIO_TEST_OUTPUT"] {
        let dest=URL(fileURLWithPath:path)
        try ensureDirectory(dest)
        try await Task.sleep(nanoseconds:350_000_000)
        let image=try await delegate.web.takeSnapshot(configuration:nil)
        guard let pixels=image.tiffRepresentation, let bitmap=NSBitmapImageRep(data:pixels),
              let bytes=bitmap.representation(using:.png,properties:[:]) else { finish("Snapshot failed",1) }
        try bytes.write(to:dest.appendingPathComponent("home.png"))
    }
    guard !delegate.hasDocument, delegate.windowShouldClose(delegate.window) else {finish("Expected welcome screen",1)}
    checkMenu(false)
    try await waitFor("$('updateTime').textContent.includes('上次成功检查') && $('updateBadge').hidden")
    try await click("#homeUpdates")
    try await waitFor("$('updates').open && $('updateAutomatic').checked && !$('updateBeta').checked")
    try await click("#updateBeta")
    try await waitFor("!$('updateBadge').hidden && $('updateStatus').textContent.includes('99.1.0-beta.1') && !$('downloadUpdate').hidden")
    try await click("#updateAutomatic")
    try await click("#updatesClose")
    try await waitFor("!$('updates').open")
    let choices = NSApp.mainMenu!.items.flatMap { $0.submenu?.items ?? [] }
    guard let item=choices.first(where:{ $0.title=="检查更新…" }),
          delegate.updates.beta, !delegate.updates.automatic else {finish("Update preferences not applied",1)}
    delegate.showUpdateSettings(item)
    try await waitFor("$('updates').open && !$('checkUpdates').disabled")
    try await click("#updateBeta")
    try await waitFor("$('updateBadge').hidden && $('downloadUpdate').hidden")
    try await click("#updatesClose")
    try await click("#homeNew")
    try await waitFor("$('home').hidden && !$('header').hidden && $('name').textContent==='未命名.md'")
    guard let blank=delegate.current, !blank.demo, !blank.dirty, blank.markdown.isEmpty else {finish("New document not blank",1)}
    checkMenu(true)
    blank.markdown="unsaved"
    let another=scratch.appendingPathComponent("another.md")
    try Data("# Another".utf8).write(to:another)
    delegate.application(NSApp,open:[another])
    guard !delegate.windowShouldClose(delegate.window), delegate.applicationShouldTerminate(NSApp) == .terminateCancel,
          delegate.current === blank, blank.dirty, blank.markdown=="unsaved" else {finish("Cancel lost unsaved document",1)}
    testResponse = .alertThirdButtonReturn
    try await click("#backHome")
    try await waitFor(home)
    guard !delegate.hasDocument, !delegate.window.isDocumentEdited else {finish("Did not return home",1)}
    checkMenu(false)

    let file=scratch.appendingPathComponent("Recent/check.md")
    try ensureDirectory(file.deletingLastPathComponent())
    try Data("# Recent".utf8).write(to:file)
    testRecents.recentDocumentURLs=[file, scratch.appendingPathComponent("missing.md")]
    try await click("#homeRecent")
    try await waitFor("$('recentList').textContent.includes('check.md') && !$('recentList').textContent.includes('missing.md')")
    try await click("#recentList button")
    try await waitFor("$('home').hidden && $('name').textContent==='check.md'")
    guard delegate.current?.markdown == "# Recent", !delegate.windowShouldClose(delegate.window) else {finish("Close should return home",1)}
    try await waitFor(home)
    try await click("#homeRecent")
    try await waitFor("!$('recentPane').hidden && !$('recentClear').hidden")
    testResponse = .alertFirstButtonReturn
    try await click("#recentClear")
    try await waitFor("!$('recentEmpty').hidden")
    guard testRecents.recentDocumentURLs.isEmpty, files.fileExists(atPath:file.path) else {finish("Clear should only remove history",1)}
    try await click("#recentBack")
    try await waitFor(home)
    delegate.application(NSApp,open:[file])
    try await waitFor("$('home').hidden && $('name').textContent==='check.md'")
    try await click("#backHome")
    try await waitFor(home)
    delegate.web.dropFile?(file)
    try await waitFor("$('home').hidden && $('name').textContent==='check.md'")
    try await click("#backHome")
    try await waitFor(home)
}
@MainActor func checkNavigation() async throws {
    let file=scratch.appendingPathComponent("navigation.md")
    let body=String(repeating:"段落正文。\n\n",count:60)
    let text="# 导航\n\n[研究分工](#一-研究分工)\n\n"+body+"## 一、研究分工\n\n[回到开头](#导航)\n\n"+body
    try Data(text.utf8).write(to:file)
    delegate.application(NSApp,open:[file])
    try await waitFor("$('home').hidden && document.querySelector('#rich a')")
    try await click("#rich a")
    try await waitFor("!$('jumpBack').hidden && $('editorScroll').scrollTop>100")
    try await click("#jumpBack")
    try await waitFor("$('jumpBack').hidden && $('editorScroll').scrollTop===0")
    delegate.send(["type":"action","name":"split"])
    try await waitFor("document.querySelector('#preview a') && document.querySelector('.cm-fragment')")
    try await click("#preview a")
    try await waitFor("$('previewScroll').scrollTop>100 && document.querySelector('.cm-activeLine')?.textContent.includes('一、研究分工')")
    try await click("#jumpBack")
    try await waitFor("$('jumpBack').hidden && $('previewScroll').scrollTop===0")
    guard let doc=delegate.current, doc.markdown==text, !doc.dirty else {finish("Navigation changed source",1)}
    try await click("#backHome")
    try await waitFor("!$('home').hidden")
}
@MainActor func checkSaveMessages() async throws {
    let file=scratch.appendingPathComponent("typing.md")
    try Data("原稿".utf8).write(to:file)
    delegate.application(NSApp,open:[file])
    try await waitFor("$('name').textContent==='typing.md'")
    guard let doc=delegate.current else {finish("No active manuscript",1)}
    // Queue another edit before the save response can be delivered. Even
    // an undo to the previous baseline is now an unsaved change.
    let saved = try await delegate.web.callAsyncJavaScript("""
        const receive=window.receive
        const ack=new Promise(resolve=>{
            window.receive=m=>{
                if(m.type!=='saved')return receive(m)
                window.receive=receive
                resolve(m.markdown)
            }
        })
        const post=m=>window.webkit.messageHandlers.native.postMessage(m)
        post({type:'save',session,markdown:'甲'})
        post({type:'change',session,markdown:'原稿',dirty:false})
        post({type:'save',session:'stale',markdown:'其他文稿'})
        return await ack
        """,arguments:["session":doc.sessionID],in:nil,contentWorld:.page)
    guard saved as? String=="甲", doc.savedText=="甲", doc.markdown=="原稿", doc.dirty,
          delegate.window.isDocumentEdited, try Data(contentsOf:file)==Data("甲".utf8)
        else {finish("Save race lost an edit or overwrote the active document",1)}
    testResponse = .alertSecondButtonReturn
    guard !delegate.windowShouldClose(delegate.window), delegate.current === doc else {finish("Close discarded changes",1)}
    testResponse = .alertThirdButtonReturn
    try await click("#backHome")
    try await waitFor("!$('home').hidden")
}
func checkSaving() throws {
    let folder=scratch.appendingPathComponent("round-trip",isDirectory:true)
    let destination=folder.appendingPathComponent("copy",isDirectory:true)
    try ensureDirectory(destination)
    let file=folder.appendingPathComponent("source.md")
    let bytes=Data("\u{feff}# 论文\n\r\n正文\n".utf8)
    try bytes.write(to:file)
    let doc=try Manuscript(url:file)
    guard doc.markdown=="# 论文\n\n正文\n" else {finish("Wrong decoded text",1)}
    try doc.write(file)
    guard try Data(contentsOf:file)==bytes else {finish("Unchanged save lost BOM or line endings",1)}
    doc.markdown += "new"
    guard doc.dirty else {finish("New edits must keep the document dirty",1)}
    doc.markdown = doc.savedText
    guard !doc.dirty else {finish("Undo to the saved text should clear dirty state",1)}
    // Include the UTF-8 BOM and CRLF expansion in the limit, before touching the original.
    for invalid in ["a\0b",String(repeating:"a",count:8*1_048_576-4)+"\n"] {
        doc.markdown=invalid
        do {try doc.write(file); finish("Saved an unreadable document",1)} catch is UserIssue {}
        guard doc.dirty, doc.original==bytes, try Data(contentsOf:file)==bytes else {finish("Failed save changed original",1)}
    }
    let picture=resources.appendingPathComponent("demo/sea.jpg")
    let names=["chart (1).jpg","chart(2).jpg","chart (3).jpg","chart(4).jpg"]
    for name in names {try files.copyItem(at:picture,to:folder.appendingPathComponent(name))}
    doc.markdown=#"![a](chart%20(1).jpg)![b](chart\(2\).jpg)![c](<chart (3).jpg>)![d][4]"#+"\n\n[4]: chart(4).jpg\n"
    let copy=destination.appendingPathComponent("copy.md")
    try doc.write(copy)
    let restored=try Manuscript(url:copy)
    guard restored.markdown==doc.markdown, try Data(contentsOf:copy)==Data(("\u{feff}"+doc.markdown.replacingOccurrences(of:"\n",with:"\r\n")).utf8),
          names.allSatisfy({ files.contentsEqual(atPath:picture.path,andPath:destination.appendingPathComponent($0).path) })
        else {finish("Save As lost document encoding or local images",1)}
}
@MainActor func checkDemo() async throws {
    try await click("#homeSample")
    try await waitFor("document.querySelector('#rich img')?.naturalWidth && document.querySelector('#rich .katex')")
    guard let doc=delegate.current, doc.demo, !doc.dirty else {finish("Demo did not open",1)}
    let initial=doc.markdown
    for (action,condition) in [
        ("split", "document.querySelector('#preview table') && document.querySelector('#preview .katex')"),
        ("read", "document.body.dataset.mode==='read' && document.querySelector('#preview img')?.naturalWidth"),
        ("export", "!$('sheet').hidden && $('sheet').naturalWidth>0 && !$('confirmExport').disabled && $('pageInfo').textContent==='1 / 1'")
    ] {
        delegate.send(["type":"action","name":action])
        try await waitFor(condition)
        guard initial == doc.markdown, !doc.dirty else {finish("View change rewrote source",1)}
    }
    guard let out = delegate.proof?.folder,
          files.fileExists(atPath:out.appendingPathComponent("document.docx").path),
          files.fileExists(atPath:out.appendingPathComponent("document.pdf").path) else { finish("Output missing",1) }
    if let path=ProcessInfo.processInfo.environment["FOLIO_TEST_OUTPUT"] {
        let dest=URL(fileURLWithPath:path)
        try ensureDirectory(dest)
        for ext in ["pdf","docx"] {
            let filename="document."+ext
            try files.copyItem(at:out.appendingPathComponent(filename),to:dest.appendingPathComponent(filename))
        }
    }
    let saved=scratch.appendingPathComponent("sample/test.md")
    try ensureDirectory(saved.deletingLastPathComponent())
    try doc.write(saved)
    let restored=try Manuscript(url:saved)
    guard restored.markdown==initial,!imageData("sea.jpg",base:restored.base).isEmpty else {finish("Open test failed",1)}
    try await checkLongDocument(doc.base)
    try await checkPDFLinks(doc.base)
}
DispatchQueue.main.asyncAfter(deadline:.now()+60) { finish("Timed out",1) }
Task { @MainActor in
    do {
        try await checkHome()
        try await checkNavigation()
        try await checkSaveMessages()
        try checkSaving()
        try await checkDemo()
        finish("Native Folio integration passed: home, menus, unsaved changes, recents, demo, split, read, PDFKit preview, DOCX, PDF, save and reopen, guide, multipage Letter and PDF links.",0)
    } catch { finish(error.localizedDescription,1) }
}
app.run()
SWIFT
swiftc -swift-version 5 -target "$(uname -m)-apple-macosx13.0" native/{Document,Export,Release,ReleaseFeed,UpdateChecker}.swift "$WORK"/{Menu,main}.swift -framework Cocoa -framework WebKit -framework UniformTypeIdentifiers -framework PDFKit -o "$APP/Contents/MacOS/Folio"
codesign -s - --force "$APP"
PATH=/usr/bin:/bin:/usr/sbin:/sbin "$APP/Contents/MacOS/Folio"
