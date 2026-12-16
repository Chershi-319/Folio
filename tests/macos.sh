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
# Never display a window or interact with the user's frontmost application.
sed -e 's/if let existing = helpWindow { existing.makeKeyAndOrderFront(nil); return }/if helpWindow != nil { return }/' \
    -e '/panel.makeKeyAndOrderFront(nil)/d' native/Menu.swift > "$WORK/Menu.swift"
sed -e '/window.makeKeyAndOrderFront(nil)/d' \
    -e '/NSApp.activate(ignoringOtherApps:/d' \
    -e 's/app.setActivationPolicy(.regular)/app.setActivationPolicy(.accessory)/' \
    -e 's/private let webDir/let webDir/' -e 's/private var web:/var web:/' \
    -e 's/private var ready/var ready/' -e 's/private var current/var current/' \
    -e 's/private var proof/var proof/' -e '/^app.run()/d' native/main.swift > "$WORK/main.swift"
cat >> "$WORK/main.swift" <<'SWIFT'
import PDFKit
var step = 0
var pending = false
var initial = ""
func finish(_ msg:String,_ status:Int32) -> Never {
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
let until = Date().addingTimeInterval(45)
_ = Timer.scheduledTimer(withTimeInterval:0.10,repeats:true) { _ in
    if Date() > until { finish("Timed out at step \(step)",1) }
    guard delegate.ready, !pending, let doc = delegate.current else { return }
    pending = true
    delegate.web.evaluateJavaScript("""
        (function() {
          const $ = x => document.getElementById(x);
          if ($('toast').textContent || $('renderStatus').textContent && !$('retry').hidden)
            return 'error ' + $('toast').textContent + $('renderStatus').textContent;
          switch (\(step)) {
            case 0: return !!(document.querySelector('#rich img')?.naturalWidth && document.querySelector('#rich .katex'));
            case 1: return !!(document.querySelector('#preview table') && document.querySelector('#preview .katex'));
            case 2: return document.body.dataset.mode==='read' && !!document.querySelector('#preview img')?.naturalWidth;
            case 3: return !$('sheet').hidden && $('sheet').naturalWidth>0 && !$('confirmExport').disabled && $('pageInfo').textContent==='1 / 1';
            default: return false;
          }
        })()
        """) { value,error in
        pending = false
        if let error = error {finish(error.localizedDescription,1)}
        if let issue = value as? String {finish(issue,1)}
        guard value as? Bool == true else {return}
        if step == 0 {initial = doc.markdown}
        guard initial == doc.markdown, !doc.dirty else {finish("View change rewrote source",1)}
        if step == 3 {
            guard let out = delegate.proof?.folder,
                files.fileExists(atPath:out.appendingPathComponent("document.docx").path),
                files.fileExists(atPath:out.appendingPathComponent("document.pdf").path) else { finish("Output missing",1) }
            do {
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
                guard restored.markdown==initial,!imageData("sea.png",base:restored.base).isEmpty else {finish("Open test failed",1)}
            } catch {finish(error.localizedDescription,1)}
            pending = true
            Task { @MainActor in
                do { try await checkLongDocument(doc.base) }
                catch { finish(error.localizedDescription,1) }
                finish("Native Folio integration passed: demo, split, read, PDFKit preview, DOCX, PDF, save and reopen, guide and multipage Letter.",0)
            }
            return
        }
        let name=["split","read","export"][step]
        step+=1
        delegate.send(["type":"action","name":name])
    }
}
app.run()
SWIFT
swiftc -swift-version 5 -target "$(uname -m)-apple-macosx13.0" native/{Document,Export}.swift "$WORK"/{Menu,main}.swift -framework Cocoa -framework WebKit -framework UniformTypeIdentifiers -framework PDFKit -o "$APP/Contents/MacOS/Folio"
codesign -s - --force "$APP"
PATH=/usr/bin:/bin:/usr/sbin:/sbin "$APP/Contents/MacOS/Folio"
