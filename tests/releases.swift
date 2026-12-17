import Foundation

private typealias Row = [String: Any]

private func entry(_ tag: String, draft: Bool = false, beta: Bool = false, notes: String? = nil) -> Row {
    ["tag_name": tag, "draft": draft, "prerelease": beta, "body": notes as Any,
     "html_url": "https://example.invalid/other", "url": "file:///tmp/other"]
}

private func select(_ rows: [Row], installed: String = "0.3.0", beta: Bool = false) throws -> FolioRelease? {
    let data = try JSONSerialization.data(withJSONObject: rows)
    return try FolioRelease.select(from: data, installed: installed, includePrereleases: beta)
}

private func check(_ condition: @autoclosure () throws -> Bool, line: UInt = #line) throws {
    guard try condition() else { fatalError("Release check failed at line \(line)") }
}

private func rejects(_ action: () throws -> Void, line: UInt = #line) throws {
    do { try action() } catch is DecodingError { return }
    fatalError("Expected a decoding error at line \(line)")
}

@main
struct ReleaseTests {
    static func main() throws {
        let rows = [entry("v0.4.0"), entry("1.0.0", beta: true), entry("v12.0.0", draft: true),
                    entry("v2.0.0-rc.3"), entry("0.10.0"), entry("v0.9.8")]
        try check(select(rows)?.tag == "0.10.0")
        try check(select(rows, beta: true)?.tag == "v2.0.0-rc.3")
        try check(select(rows, beta: true)?.prerelease == true)
        try check(select([entry("1.0.0", beta: true)], beta: true)?.prerelease == true)
        try check(select(rows, installed: "0.10.0") == nil)
        try check(select(rows, installed: "v2.0.0", beta: true) == nil)
        try check(select([]) == nil)
        try check(select([entry("1.1.0+001")], installed: "v1.1.0+099") == nil)
        let equal = [entry("v1.2.3", beta: true), entry("1.2.3+stable")]
        try check(select(equal, beta: true)?.tag == "1.2.3+stable")
        try check(select(equal.reversed(), beta: true)?.tag == "1.2.3+stable")

        // Compare each neighboring pair in both directions, including numbers larger than Int.
        let ascending = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta",
                         "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-beta.123456789012345678901234",
                         "1.0.0-beta.x", "1.0.0-rc.1+001", "v1.0.0", "1.0.1-pre-0.03a",
                         "1.0.1", "1.1.0", "2.0.0", "1000000000000000000000.0.0"]
        for (lower, higher) in zip(ascending, ascending.dropFirst()) {
            try check(select([entry(higher)], installed: lower, beta: true)?.tag == higher)
            try check(select([entry(lower)], installed: higher, beta: true) == nil)
        }
        try check(select([entry("1.0.0")], installed: "1.0.0-rc.1")?.prerelease == false)

        let invalid = ["", "v", "+1", "v1", "v1.2", "v1.2.3.4", "1..3", "1.02.3", "01.0.0",
                       "1.2.3-", "1.2.3-rc.02", "1.2.3-rc..a", "1.2.3-rc_1", "1.2.3+", "1.2.3+a+z",
                       "1.2.3+test.", "1.2.3+..", "1.2.3/../../", "1.2.3%2F", "1.2.3?x", "1.2.3#tag",
                       "1.2.3\n", " 1.2.3", "１.２.３", "1.2.3-\u{202E}", "1.2.3+" + String(repeating: "x", count: 256)]
        try check(select(invalid.map { entry($0) } + [entry("0.3.1")], beta: true)?.tag == "0.3.1")
        let decoder = JSONDecoder()
        for tag in invalid {
            let cached: Row = ["tag": tag, "prerelease": false, "notes": "test"]
            let data = try JSONSerialization.data(withJSONObject: cached)
            try rejects { _ = try decoder.decode(FolioRelease.self, from: data) }
        }
        try rejects { _ = try select(rows, installed: "invalid") }
        for json in ["", "{", #"{"message":"rate limit"}"#, "[{}]", "null",
                     #"[{"tag_name":"v1.2.3","draft":false,"prerelease":"false"}]"#] {
            try rejects {
                _ = try FolioRelease.select(from: Data(json.utf8), installed: "0.3.0", includePrereleases: true)
            }
        }

        let body = "## 更新说明\r\n\r\n- **排版**与[导出](https://example.invalid)\n" +
                   "* 支持 <b>中文</b> **Markdown**\u{202E}\n![截图](file:///tmp/image)\n<!-- comment -->"
        let tag = "v1.2.3+build.001"
        let release = try select([entry(tag, notes: body)])!
        try check(release.notes == "更新说明\n• 排版与导出\n• 支持 中文 Markdown")
        try check(release.pageURL.absoluteString == "https://github.com/Chershi-319/Folio/releases/tag/" + tag)
        try check(select([entry(tag)])?.notes == "")
        let encoded = try JSONEncoder().encode(release)
        try check(decoder.decode(FolioRelease.self, from: encoded) == release)
        let forged: Row = ["tag": "v1.0.0-rc.1", "prerelease": false, "pageURL": "https://example.invalid/",
                           "notes": "**测试**\n" + String(repeating: "👩🏻‍💻", count: 1000)]
        let saved = try decoder.decode(FolioRelease.self, from: JSONSerialization.data(withJSONObject: forged))
        try check(saved.prerelease && saved.notes.hasPrefix("测试\n") && saved.notes.count == 360)
        try check(saved.notes.hasSuffix("…") && !saved.notes.contains("�"))
        try check(saved.pageURL.absoluteString == "https://github.com/Chershi-319/Folio/releases/tag/v1.0.0-rc.1")
        print("Release channels, SemVer precedence, notes, fixed URLs and cache validation passed")
    }
}
