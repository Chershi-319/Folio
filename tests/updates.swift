import Foundation

@MainActor private final class Scenario {
    var count = 0
    var offline = false
    var delay = false
    var data = Data("""
    [{"tag_name":"v0.4.0","draft":false,"prerelease":false,"body":"正式版内容"},
     {"tag_name":"v0.5.0-beta.1","draft":false,"prerelease":true,"body":"测试版内容"},
     {"tag_name":"v0.6.0","draft":true,"prerelease":false}]
    """.utf8)
    func fetch() async throws -> Data {
        count += 1
        if delay { try await Task.sleep(nanoseconds:1_000_000_000) }
        if offline { throw ReleaseFeed.Failure.offline }
        return data
    }
}

@main
struct UpdateTests {
    @MainActor static func finish(_ checker:UpdateChecker) async throws {
        for _ in 0..<150 where checker.checking { try await Task.sleep(nanoseconds:20_000_000) }
        precondition(!checker.checking)
    }

    @MainActor static func main() async throws {
        let suite = "folio.update-test."+UUID().uuidString
        let store = UserDefaults(suiteName:suite)!
        defer { store.removePersistentDomain(forName:suite) }
        let source = Scenario()
        var day = Calendar.current.date(from:DateComponents(year:2026,month:3,day:7,hour:23,minute:58))!
        func client(_ version:String="0.3.0") -> UpdateChecker {
            UpdateChecker(installed:version, defaults:store, now:{day},fetch:{ try await source.fetch() })
        }
        let first = client()
        precondition(first.automatic && !first.beta && !first.checking)
        first.launch()
        first.check()
        try await finish(first)
        precondition(source.count==1 && first.available?.tag=="v0.4.0")
        precondition(first.lastChecked==day && first.failure==nil)
        let same = client()
        same.launch()
        precondition(!same.checking && source.count==1 && same.available==first.available)
        same.setBeta(true)
        precondition(same.available?.tag=="v0.5.0-beta.1" && source.count==1)
        day = day.addingTimeInterval(180)
        let next = client()
        next.launch()
        try await finish(next)
        precondition(next.beta && source.count==2)
        next.setAutomatic(false)
        day = Calendar.current.date(byAdding:.day,value:1,to:day)!
        let disabled = client()
        disabled.launch()
        precondition(!disabled.automatic && !disabled.checking && source.count==2)
        disabled.setBeta(false)
        precondition(disabled.available?.tag=="v0.4.0")
        source.offline = true
        disabled.check()
        try await finish(disabled)
        precondition(disabled.failure != nil && disabled.lastChecked==next.lastChecked && source.count==3)
        disabled.setAutomatic(true)
        precondition(!disabled.checking)
        let cached = client()
        cached.launch()
        precondition(!cached.checking && cached.failure != nil && cached.available?.tag=="v0.4.0")
        source.offline = false
        source.data = Data("not JSON".utf8)
        cached.check()
        try await finish(cached)
        precondition(cached.failure != nil && cached.lastChecked==next.lastChecked)
        source.data = Data("[]".utf8)
        cached.check()
        try await finish(cached)
        precondition(cached.available==nil && cached.failure==nil && cached.lastChecked==day)
        let upgraded = client("0.7.0")
        precondition(upgraded.available==nil && upgraded.lastChecked==nil)
        source.delay = true
        upgraded.launch()
        precondition(upgraded.checking)
        upgraded.setAutomatic(false)
        precondition(!upgraded.checking && upgraded.failure==nil)
        source.delay = false
        upgraded.check()
        try await finish(upgraded)
        precondition(upgraded.lastChecked==day && upgraded.available==nil)
        print("Daily checks, deduplication, channel selection, caching, offline mode, manual retry and cancellation passed.")
    }
}
