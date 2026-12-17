import Foundation

/// Only the validated tag can affect the destination, including after a cache read.
struct FolioRelease: Codable, Equatable {
    let tag: String
    let prerelease: Bool
    let notes: String

    var pageURL: URL {
        URL(string: "https://github.com/Chershi-319/Folio/releases/tag/")!.appendingPathComponent(tag)
    }

    private struct Entry: Decodable {
        let tag_name: String
        let draft: Bool
        let prerelease: Bool
        let body: String?
    }

    static func select(from data: Data, installed: String, includePrereleases: Bool) throws -> FolioRelease? {
        guard let current = Version(installed) else {
            throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "无法识别当前版本号。"))
        }
        let entries = try JSONDecoder().decode([Entry].self, from: data)
        var best: (version: Version, entry: Entry)?
        for entry in entries where !entry.draft {
            guard let version = Version(entry.tag_name), version > current else { continue }
            let beta = entry.prerelease || version.isPrerelease
            guard includePrereleases || !beta else { continue }
            if let previous = best {
                // Build metadata never changes precedence. Prefer the stable tag on ties.
                if version < previous.version { continue }
                if version == previous.version && (beta || !previous.entry.prerelease) { continue }
            }
            best = (version, entry)
        }
        guard let (version, entry) = best else { return nil }
        return FolioRelease(tag: entry.tag_name, version: version, prerelease: entry.prerelease, body: entry.body ?? "")
    }

    private init(tag: String, version: Version, prerelease: Bool, body: String) {
        self.tag = tag
        self.prerelease = prerelease || version.isPrerelease
        self.notes = Self.summary(body)
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try values.decode(String.self, forKey: .tag)
        guard let version = Version(tag) else {
            throw DecodingError.dataCorruptedError(forKey: .tag, in: values, debugDescription: "无效的发行标签。")
        }
        try self.init(tag: tag, version: version,
                      prerelease: values.decode(Bool.self, forKey: .prerelease),
                      body: values.decode(String.self, forKey: .notes))
    }

    // A short, inert excerpt for the home page. The full changelog stays on GitHub.
    private static func summary(_ body: String) -> String {
        var text = String(decoding: body.utf8.prefix(8192), as: UTF8.self)
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        func replace(_ pattern: String, with replacement: String = "") {
            text = text.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
        }
        replace(#"[\x00-\x08\x0B-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]"#)
        replace(#"(?s)<!--.*?-->"#)
        replace(#"!\[[^\]\n]*\]\([^\n)]*\)"#)
        replace(#"\[([^\]\n]*)\]\([^\n)]*\)"#, with: "$1")
        replace(#"<[^>\n]+>"#)
        replace(#"(?m)^[ \t]*#{1,6}[ \t]+|^[ \t]*>[ \t]?"#)
        replace(#"(?m)^[ \t]*[-*+][ \t]+"#, with: "• ")
        replace(#"\*{1,3}|\x60+|~~|__"#)
        replace(#"(?<!\w)_([^_\n]+)_(?!\w)"#, with: "$1")
        let lines = text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
        let plain = lines.filter { !$0.isEmpty }.joined(separator: "\n")
        return plain.count > 360 ? String(plain.prefix(359)) + "…" : plain
    }
}

/// Strict ASCII SemVer with the optional Git tag prefix. Ignore build metadata
/// for equality and ordering, but validate it as part of the URL path component.
private struct Version: Comparable {
    private let core: [Substring]
    private let suffix: [Substring]
    var isPrerelease: Bool { !suffix.isEmpty }

    init?(_ tag: String) {
        guard tag.utf8.count <= 255, tag.allSatisfy({
            $0.isASCII && ($0.isLetter || $0.isNumber || ".-+".contains($0))
        }) else { return nil }
        let raw = tag.hasPrefix("v") ? tag.dropFirst() : tag[...]
        guard !raw.isEmpty else { return nil }
        let build = raw.split(separator: "+", omittingEmptySubsequences: false)
        guard build.count == 1 || (build.count == 2 && Self.validIdentifiers(build[1])) else { return nil }
        let parts = build[0].split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        core = parts[0].split(separator: ".", omittingEmptySubsequences: false)
        guard core.count == 3, core.allSatisfy(Self.isNumber) else { return nil }
        if parts.count == 2 {
            guard Self.validIdentifiers(parts[1]) else { return nil }
            suffix = parts[1].split(separator: ".")
        } else { suffix = [] }
        guard (core + suffix).allSatisfy({
            $0.count == 1 || !$0.hasPrefix("0") || !Self.isNumber($0)
        }) else { return nil }
    }

    private static func validIdentifiers(_ text: Substring) -> Bool {
        !text.isEmpty && !text.hasPrefix(".") && !text.hasSuffix(".") && !text.contains("..")
    }

    private static func isNumber(_ value: Substring) -> Bool {
        !value.isEmpty && value.allSatisfy(\.isNumber)
    }

    // Compare numeric strings by length first so very large identifiers never overflow Int.
    private static func earlier(_ lhs: Substring, _ rhs: Substring) -> Bool {
        let a = isNumber(lhs), b = isNumber(rhs)
        if a != b { return a }
        if a && lhs.count != rhs.count { return lhs.count < rhs.count }
        return lhs < rhs
    }

    static func < (lhs: Version, rhs: Version) -> Bool {
        if lhs.core != rhs.core { return lhs.core.lexicographicallyPrecedes(rhs.core, by: earlier) }
        if lhs.isPrerelease != rhs.isPrerelease { return lhs.isPrerelease }
        return lhs.suffix.lexicographicallyPrecedes(rhs.suffix, by: earlier)
    }
}
