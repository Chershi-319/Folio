import AppKit
import ImageIO
import UniformTypeIdentifiers

struct UserIssue: LocalizedError {
    let reason: String
    init(_ reason: String) { self.reason = reason }
    var errorDescription: String? { reason }
}

let files = FileManager.default
let resources = Bundle.main.resourceURL!
let scratch = files.temporaryDirectory.appendingPathComponent("Folio-\(UUID().uuidString)", isDirectory: true)
let markdownExtensions = ["md", "markdown", "mdown", "mkd", "mdx"]
let imageTypes: [String: String] = [
    "png": "png", "jpg": "jpeg", "jpeg": "jpeg", "gif": "gif", "webp": "webp",
    "avif": "avif", "heic": "heic", "bmp": "bmp", "tiff": "tiff", "tif": "tiff"
]

func ensureDirectory(_ path: URL) throws {
    try files.createDirectory(at: path, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
}

private func content(of url: URL, limit: Int) throws -> Data {
    let info = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
    guard info.isRegularFile == true, let n = info.fileSize, n <= limit else {
        throw UserIssue("请选择小于 \(limit / 1_048_576) MB 的普通文件。")
    }
    return try Data(contentsOf: url)
}

/// No links to a parent, remote URI or symlink outside the opened document's folder.
private func assetURL(_ source: String, in root: URL) -> URL? {
    let path = source.removingPercentEncoding ?? source
    let parts = path.components(separatedBy: "/")
    guard !path.isEmpty, !path.contains(":"), !path.contains("\\"), !path.contains("\0"),
          !parts.contains(".."), !parts.contains(""), !parts.contains(where: { $0 != "." && $0.hasPrefix(".") }) else { return nil }
    let folder = root.standardizedFileURL.resolvingSymlinksInPath()
    var candidate = folder
    for part in parts where part != "." {
        candidate.appendPathComponent(part)
        if (try? candidate.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) == true { return nil }
    }
    guard imageTypes[candidate.pathExtension.lowercased()] != nil,
          candidate.resolvingSymlinksInPath().path.hasPrefix(folder.path + "/") else { return nil }
    return candidate
}

private func imageBytes(_ url: URL) throws -> Data {
    let bytes = try content(of: url, limit: 24 * 1_048_576)
    guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
          let identifier = CGImageSourceGetType(source) as String?,
          let ext = UTType(identifier)?.preferredFilenameExtension,
          imageTypes[ext] != nil, CGImageSourceGetCount(source) > 0,
          let dimensions = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = dimensions[kCGImagePropertyPixelWidth] as? Int, let h = dimensions[kCGImagePropertyPixelHeight] as? Int,
          w > 0, h > 0, w < 32000, h < 32000, w*h < 64_000_000
    else { throw UserIssue("无法加载此图片。请选用本地 PNG、JPEG、GIF 或 WebP 图片。") }
    return bytes
}

func imageData(_ src: String, base: URL, forPrint: Bool = false) -> String {
    guard let url = assetURL(src, in: base), let mime = imageTypes[url.pathExtension.lowercased()],
          let data = try? imageBytes(url) else { return "" }
    if forPrint && mime != "png" && mime != "jpeg" {
        guard let bitmap = NSBitmapImageRep(data:data),
              let png = bitmap.representation(using:.png,properties:[:]),
              png.count <= 24 * 1_048_576 else { return "" }
        return "data:image/png;base64," + png.base64EncodedString()
    }
    return "data:image/\(mime);base64," + data.base64EncodedString()
}

final class Manuscript {
    private static let byteLimit = 8 * 1_048_576
    let sessionID = UUID().uuidString
    private(set) var base = scratch.appendingPathComponent(UUID().uuidString, isDirectory: true)
    private(set) var file: URL?
    private(set) var demo = false
    private(set) var original: Data?
    var name: String { file?.lastPathComponent ?? (demo ? "海上观星.md" : "未命名.md") }
    var markdown = ""
    // Compare with the snapshot written to disk, even when an edit arrives
    // before WebKit has processed the preceding save acknowledgement.
    private(set) var savedText = ""
    var dirty: Bool { !markdown.utf8.elementsEqual(savedText.utf8) }
    private var usesCRLF = false
    private var hasBOM = false

    init(url: URL? = nil, sample: Bool = false) throws {
        if let url = url?.standardizedFileURL.resolvingSymlinksInPath() {
            guard markdownExtensions.contains(url.pathExtension.lowercased()) else {
                throw UserIssue("请选择 Markdown 文件（.md 或 .markdown）。")
            }
            let data = try content(of: url, limit: Self.byteLimit)
            // Inspect the bytes first. Foundation may consume the UTF-8 BOM.
            hasBOM = data.starts(with:[0xef,0xbb,0xbf])
            let bytes = data.dropFirst(hasBOM ? 3 : 0)
            let text = String(decoding:bytes, as:UTF8.self)
            guard text.utf8.elementsEqual(bytes), !text.utf8.contains(0) else {
                throw UserIssue("请先将此文件另存为 UTF-8 编码的 Markdown 文本。")
            }
            usesCRLF = text.contains("\r\n")
            markdown = text.replacingOccurrences(of: "\r\n", with: "\n")
            savedText = markdown
            if sample {
                demo = true
                try ensureDirectory(base)
                try files.copyItem(at: url.deletingLastPathComponent().appendingPathComponent("sea.jpg"),
                                   to: base.appendingPathComponent("sea.jpg"))
            } else {
                file = url
                original = data
                base = url.deletingLastPathComponent()
            }
        } else {
            try ensureDirectory(base)
        }
    }

    func insertImage(_ url: URL) throws -> String {
        var ext = url.pathExtension.lowercased()
        guard imageTypes[ext] != nil else { throw UserIssue("暂不支持这种图片格式。") }
        var data = try imageBytes(url)
        // Keep the selected original untouched. Word cannot embed all formats accepted by macOS.
        if ["heic", "avif", "tif", "tiff"].contains(ext) {
            guard let bitmap = NSBitmapImageRep(data:data),
                  let converted = bitmap.representation(using:.png,properties:[:]),
                  converted.count <= 24 * 1_048_576 else {
                throw UserIssue("图片无法转换成适合导出的 PNG，请先缩小尺寸。")
            }
            data = converted
            ext = "png"
        }
        let relative = "assets/image-" + UUID().uuidString.lowercased().prefix(12) + "." + ext
        guard let destination = assetURL(relative, in: base) else { throw UserIssue("无法写入图片目录。") }
        try ensureDirectory(destination.deletingLastPathComponent())
        try data.write(to: destination, options: .withoutOverwriting)
        return relative
    }

    // The final ')' closes the Markdown link. Balanced parentheses in the
    // filename, such as chart%20(1).png, belong to the path itself.
    private func imagePath(_ tail: Substring) -> String {
        let quoted = tail.first == "<"
        var path = "", depth = 0, escaped = false
        for ch in tail.dropFirst(quoted ? 1 : 0) {
            if ch.isNewline { break }
            // Limit malformed destinations, allowing for percent encoding.
            if path.utf8.count > 3 * Int(PATH_MAX) { return "" }
            if escaped {
                if !ch.isASCII || !(ch.isPunctuation || ch.isSymbol) { path.append("\\") }
                escaped = false
            } else if ch == "\\" {
                escaped = true
                continue
            } else if quoted {
                if ch == ">" { break }
            } else if ch.isWhitespace { break }
            else if ch == "(" { depth += 1 }
            else if ch == ")" {
                if depth == 0 { break }
                depth -= 1
            }
            path.append(ch)
        }
        return path
    }

    private func carryImages(to directory: URL) throws -> [URL] {
        if directory.standardizedFileURL.resolvingSymlinksInPath() == base.standardizedFileURL.resolvingSymlinksInPath() { return [] }
        let pattern = #"(?m)(?:!\[[^\]\n]*\]\(\s*|^\s{0,3}\[[^\]\n]+\]:\s*)"#
        let regex = try NSRegularExpression(pattern: pattern)
        var seen = Set<URL>(), copied: [URL] = []
        do {
            for match in regex.matches(in: markdown, range: NSRange(markdown.startIndex..., in: markdown)) {
                guard let range = Range(match.range, in:markdown) else { continue }
                let raw = imagePath(markdown[range.upperBound...])
                guard let source = assetURL(raw, in: base), seen.insert(source).inserted,
                      files.fileExists(atPath: source.path) else { continue }
                guard let output = assetURL(raw, in: directory) else { throw UserIssue("无法将图片安全地复制到目标目录，请改选其他位置。") }
                let data = try imageBytes(source)
                if files.fileExists(atPath: output.path) {
                    guard files.contentsEqual(atPath: source.path, andPath: output.path) else {
                        throw UserIssue("目标目录里已有不同的 \(output.lastPathComponent)。请换一个文件夹，避免覆盖已有图片。")
                    }
                } else {
                    try ensureDirectory(output.deletingLastPathComponent())
                    try data.write(to: output, options: .withoutOverwriting)
                    copied.append(output)
                }
            }
            return copied
        } catch {
            for item in copied { try? files.removeItem(at: item) }
            throw error
        }
    }

    private func encoded() throws -> Data {
        guard !markdown.utf8.contains(0) else {
            throw UserIssue("文稿中含有空字符（NUL），请移除后再保存。")
        }
        let text = (hasBOM ? "\u{feff}" : "") + markdown
        // A save or Save As without edits must preserve mixed LF/CRLF files.
        if usesCRLF, !dirty, let original,
           String(decoding:original, as:UTF8.self).replacingOccurrences(of:"\r\n", with:"\n").utf8.elementsEqual(text.utf8) {
            return original
        }
        let formatted = usesCRLF ? text.replacingOccurrences(of: "\n", with: "\r\n") : text
        guard formatted.utf8.count <= Self.byteLimit else {
            throw UserIssue("文稿保存后会超过 8 MB，请拆分文稿再保存。")
        }
        return Data(formatted.utf8)
    }

    func write(_ url: URL) throws {
        // Validate before copying images or overwriting a file we cannot reopen.
        let data = try encoded()
        let directory = url.deletingLastPathComponent()
        let copied = try carryImages(to: directory)
        do {
            try data.write(to: url, options: .atomic)
        } catch {
            for item in copied { try? files.removeItem(at: item) }
            throw error
        }
        original = data
        base = directory
        file = url
        savedText = markdown
        demo = false
    }
}
