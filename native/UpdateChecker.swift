import Foundation

/// A daily, one-shot check. Channel selection happens locally using the same
/// public response. This type has no dependency on documents or browser data.
@MainActor
final class UpdateChecker {
    typealias Fetch = () async throws -> Data
    typealias Clock = () -> Date
    private enum Key {
        static let automatic = "updates.automatic"
        static let beta = "updates.includePrereleases"
        static let snapshot = "updates.result.v1"
    }
    private struct Snapshot: Codable {
        let installed: String
        var attempted: Date?
        var checked: Date?
        var stable: FolioRelease?
        var preview: FolioRelease?
        var failure: String?
    }

    private let defaults: UserDefaults
    private let now: Clock
    private let fetch: Fetch
    private var result: Snapshot
    private var task: Task<Void, Never>?
    private var background = false
    var onChange: (() -> Void)?
    var automatic: Bool { defaults.object(forKey:Key.automatic) as? Bool ?? true }
    var beta: Bool { defaults.bool(forKey:Key.beta) }
    var checking: Bool { task != nil }
    var available: FolioRelease? { beta ? result.preview : result.stable }
    var lastChecked: Date? { result.checked }
    var failure: String? { result.failure }
    var installed: String { result.installed }

    init(installed: String, defaults: UserDefaults = .standard, now: @escaping Clock = Date.init,
         fetch: @escaping Fetch = ReleaseFeed.fetch) {
        self.defaults = defaults
        self.now = now
        self.fetch = fetch
        if let bytes = defaults.data(forKey:Key.snapshot),
           let cached = try? JSONDecoder().decode(Snapshot.self,from:bytes),
           cached.installed == installed, cached.stable?.prerelease != true {
            result = cached
        } else {
            result = Snapshot(installed: installed)
        }
    }

    private func persist() {
        if let bytes = try? JSONEncoder().encode(result) { defaults.set(bytes,forKey:Key.snapshot) }
    }

    func launch() {
        if automatic && !checkedToday { check(manual:false) }
        else { onChange?() }
    }

    private var checkedToday: Bool {
        guard let date = result.attempted else { return false }
        return Calendar.current.isDate(date,inSameDayAs:now())
    }

    func setAutomatic(_ enabled: Bool) {
        defaults.set(enabled,forKey:Key.automatic)
        if !enabled && checking && background {
            task?.cancel()
            task = nil
            result.failure = nil
            persist()
        }
        if enabled && !checkedToday { check(manual:false) }
        else { onChange?() }
    }

    func setBeta(_ enabled: Bool) {
        defaults.set(enabled,forKey:Key.beta)
        onChange?()
    }

    func check(manual: Bool = true) {
        if checking {
            if manual { background = false }
            onChange?()
            return
        }
        if !manual && (!automatic || checkedToday) { onChange?(); return }
        background = !manual
        result.attempted = now()
        // Reserve the day before starting I/O, even when the user quits early.
        result.failure = "上次检查未完成，请重试。"
        persist()
        result.failure = nil
        task = Task { [weak self, fetch, installed] in
            do {
                let (stable, preview) = try await Self.query(fetch,installed:installed)
                guard !Task.isCancelled, let self else { return }
                self.result.stable = stable
                self.result.preview = preview
                self.result.checked = self.now()
                self.result.failure = nil
            } catch {
                guard !Task.isCancelled, let self else { return }
                // Preserve the last verified release when offline. Never count
                // a transport or parsing failure as "up to date".
                self.result.failure = (error as? LocalizedError)?.errorDescription ?? "无法读取版本信息，请稍后再试。"
            }
            guard let self else { return }
            self.task = nil
            self.persist()
            self.onChange?()
        }
        onChange?()
    }

    private nonisolated static func query(_ fetch: Fetch, installed: String) async throws -> (FolioRelease?,FolioRelease?) {
        let data = try await fetch()
        try Task.checkCancellation()
        return try (FolioRelease.select(from:data, installed:installed, includePrereleases:false),
                    FolioRelease.select(from:data, installed:installed, includePrereleases:true))
    }

    func message() -> [String:Any] {
        var state:[String:Any] = ["type":"updateState", "installed":installed,
            "automatic":automatic, "beta":beta, "checking":checking]
        if let date = lastChecked {
            let format = DateFormatter()
            format.locale = Locale(identifier:"zh_CN")
            format.dateFormat = "yyyy-MM-dd HH:mm"
            state["checked"] = format.string(from:date)
        }
        if let failure { state["failure"] = failure }
        if let release = available {
            state["release"] = ["tag":release.tag,"prerelease":release.prerelease,"notes":release.notes]
        }
        return state
    }
}
