import AppKit
import WebKit

extension Application: NSMenuItemValidation {
    @objc func showUpdateSettings(_ sender:NSMenuItem) {
        window.makeKeyAndOrderFront(nil)
        if sender.representedObject as? String == "check" { updates.check() }
        send(updates.message())
        send(["type":"showUpdates"])
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        guard item.action == #selector(dispatchMenu(_:)), let key = item.representedObject as? String else {
            return true
        }
        return key == "new" || key == "open" || hasDocument
    }

    @objc func showGuide(_ sender: Any?) {
        if let existing = helpWindow { existing.makeKeyAndOrderFront(nil); return }
        let panel = NSWindow(contentRect:NSRect(x:0,y:0,width:680,height:680),
            styleMask:[.titled,.closable,.resizable,.miniaturizable], backing:.buffered, defer:false)
        panel.isReleasedWhenClosed = false
        panel.title = "Folio 使用指南"
        panel.minSize = NSSize(width:360,height:320)
        panel.appearance = NSAppearance(named:.aqua)
        let page = resources.appendingPathComponent("web/guide.html")
        let guide = WKWebView(frame:.zero)
        panel.contentView = guide
        guide.loadFileURL(page,allowingReadAccessTo:page)
        helpWindow = panel
        panel.center()
        panel.makeKeyAndOrderFront(nil)
    }

    @objc func revealLicenses(_ sender: Any?) {
        NSWorkspace.shared.activateFileViewerSelecting([resources.appendingPathComponent("LICENSE"),
            resources.appendingPathComponent("web/THIRD-PARTY.txt")])
    }

    @objc func dispatchMenu(_ item:NSMenuItem) {
        guard validateMenuItem(item), let key = item.representedObject as? String else { return }
        send(["type":"action","name":key])
    }

    func setUpMenu() {
        let bar = NSMenu()
        func submenu(_ name: String) -> NSMenu {
            let group = NSMenu(title:name)
            let header = NSMenuItem(title:name,action:nil,keyEquivalent:"")
            bar.addItem(header)
            header.submenu = group
            return group
        }
        func action(_ menu:NSMenu, _ title:String, _ key:String, _ kind:String, _ flags:NSEvent.ModifierFlags = .command) {
            let item = menu.addItem(withTitle: title,action:#selector(dispatchMenu(_:)),keyEquivalent:key)
            item.representedObject = kind
            item.keyEquivalentModifierMask = flags
            item.target = self
        }
        let app = submenu("Folio")
        app.addItem(withTitle:"关于 Folio",action:#selector(NSApplication.orderFrontStandardAboutPanel(_:)),keyEquivalent:"")
        let check = app.addItem(withTitle:"检查更新…",action:#selector(showUpdateSettings(_:)),keyEquivalent:"")
        check.representedObject = "check"
        check.target = self
        app.addItem(withTitle:"更新设置…",action:#selector(showUpdateSettings(_:)),keyEquivalent:"").target = self
        app.addItem(.separator())
        let service = NSMenu(title:"服务")
        app.addItem(withTitle:"服务",action:nil,keyEquivalent:"").submenu = service
        NSApp.servicesMenu = service
        app.addItem(.separator())
        app.addItem(withTitle:"隐藏 Folio",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"隐藏其他",action:#selector(NSApplication.hideOtherApplications(_:)),keyEquivalent:"h").keyEquivalentModifierMask = [.command,.option]
        app.addItem(withTitle:"全部显示",action:#selector(NSApplication.unhideAllApplications(_:)),keyEquivalent:"")
        app.addItem(.separator())
        app.addItem(withTitle:"退出 Folio",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")

        let file = submenu("文件")
        action(file,"新建","n","new")
        action(file,"打开…","o","open")
        file.addItem(.separator())
        action(file,"保存","s","save")
        action(file,"另存为…","s","saveAs",[.command,.shift])
        action(file,"导出…","e","export")
        file.addItem(.separator())
        file.addItem(withTitle:"关闭窗口",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")

        let edit = submenu("编辑")
        action(edit,"撤销","z","undo")
        action(edit,"重做","z","redo",[.command,.shift])
        edit.addItem(.separator())
        edit.addItem(withTitle:"剪切",action:#selector(NSText.cut(_:)),keyEquivalent:"x")
        edit.addItem(withTitle:"复制",action:#selector(NSText.copy(_:)),keyEquivalent:"c")
        edit.addItem(withTitle:"粘贴",action:#selector(NSText.paste(_:)),keyEquivalent:"v")
        edit.addItem(withTitle:"全选",action:#selector(NSText.selectAll(_:)),keyEquivalent:"a")
        edit.addItem(.separator())
        action(edit,"查找…","f","find")
        let format = submenu("格式")
        action(format,"粗体","b","bold")
        action(format,"斜体","i","italic")
        let view = submenu("显示")
        action(view,"阅读","1","read")
        action(view,"编辑","2","edit")
        action(view,"分栏","3","split")
        view.addItem(.separator())
        view.addItem(withTitle:"切换全屏",action:#selector(NSWindow.toggleFullScreen(_:)),keyEquivalent:"f").keyEquivalentModifierMask = [.control,.command]
        let window = submenu("窗口")
        window.addItem(withTitle:"最小化",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        window.addItem(withTitle:"缩放",action:#selector(NSWindow.performZoom(_:)),keyEquivalent:"")
        NSApp.windowsMenu = window
        let help = submenu("帮助")
        help.addItem(withTitle:"Folio 使用指南",action:#selector(showGuide(_:)),keyEquivalent:"?").target = self
        help.addItem(withTitle:"在访达中显示许可文件",action:#selector(revealLicenses(_:)),keyEquivalent:"").target = self
        NSApp.helpMenu = help
        NSApp.mainMenu = bar
    }
}
