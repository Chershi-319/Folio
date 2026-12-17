import Foundation

enum ReleaseFeed {
    private static let endpoint = URL(string:"https://api.github.com/repos/Chershi-319/Folio/releases?per_page=100")!
    static let byteLimit = 4 * 1_048_576

    enum Failure: LocalizedError, Equatable {
        case redirect, unavailable, rateLimit, tooLarge, invalid, timeout, offline, network
        case rateLimitedUntil(Date)

        var errorDescription: String? {
            switch self {
            case .redirect: return "GitHub 返回了重定向，已停止检查。"
            case .unavailable: return "暂时无法获取 Folio 的公开版本列表，请稍后再试。"
            case .rateLimit: return "GitHub 暂时限制了访问，请稍后再检查更新。"
            case .rateLimitedUntil(let time):
                let fmt = DateFormatter()
                fmt.locale = Locale(identifier:"zh_CN")
                fmt.dateFormat = "M 月 d 日 HH:mm:ss"
                return "GitHub 暂时限制了访问，请在 \(fmt.string(from:time)) 后重试。"
            case .tooLarge: return "版本列表过大，已停止下载。"
            case .invalid: return "GitHub 返回的版本信息格式异常，请稍后重试。"
            case .timeout: return "连接 GitHub 超时，请稍后再试。"
            case .offline: return "当前未连接到网络，请联网后再检查更新。"
            case .network: return "无法连接到 GitHub，请检查网络后重试。"
            }
        }
    }

    private final class Policy: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }

        // Use the system trust store. Never supply client certificates or login credentials.
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        didReceive challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
            let server = challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
            return (server ? .performDefaultHandling : .rejectProtectionSpace, nil)
        }
    }

    static func configuration() -> URLSessionConfiguration {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 12
        config.timeoutIntervalForResource = 20
        config.waitsForConnectivity = false
        return config
    }

    static func fetch() async throws -> Data {
        try await fetch(using:nil)
    }

    // Offline tests can replace the transport, never the endpoint or request content.
    static func fetch(using transport: URLProtocol.Type?) async throws -> Data {
        try Task.checkCancellation()
        let config = configuration()
        if let transport = transport { config.protocolClasses = [transport] }
        let session = URLSession(configuration:config, delegate:Policy(), delegateQueue:nil)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url:endpoint, cachePolicy:config.requestCachePolicy,
                                 timeoutInterval:config.timeoutIntervalForRequest)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue("Folio-Update-Check",forHTTPHeaderField:"User-Agent")
        request.setValue("application/vnd.github+json",forHTTPHeaderField:"Accept")
        request.setValue("*",forHTTPHeaderField:"Accept-Language")

        do {
            let (bytes, response) = try await session.bytes(for:request)
            try Task.checkCancellation()
            guard let http = response as? HTTPURLResponse else { throw Failure.invalid }
            guard http.url == endpoint else { throw Failure.redirect }
            switch http.statusCode {
            case 200: break
            case 300...399: throw Failure.redirect
            case 403, 429:
                if http.value(forHTTPHeaderField:"X-RateLimit-Remaining") == "0",
                   let value = http.value(forHTTPHeaderField:"X-RateLimit-Reset"), let epoch = Int(value) {
                    let reset = Date(timeIntervalSince1970:TimeInterval(epoch))
                    if (0...86400).contains(reset.timeIntervalSinceNow) { throw Failure.rateLimitedUntil(reset) }
                }
                throw Failure.rateLimit
            default: throw Failure.unavailable
            }
            guard ["application/json","application/vnd.github+json"].contains(http.mimeType ?? "") else {
                throw Failure.invalid
            }
            // The wire length can be absent or compressed. Bound the decoded stream too.
            guard http.expectedContentLength <= Int64(byteLimit) else { throw Failure.tooLarge }
            var data = Data()
            for try await byte in bytes {
                guard data.count < byteLimit else { throw Failure.tooLarge }
                if data.count % 16384 == 0 { try Task.checkCancellation() }
                data.append(byte)
            }
            try Task.checkCancellation()
            guard !data.isEmpty else { throw Failure.invalid }
            return data
        } catch {
            if Task.isCancelled || error is CancellationError { throw CancellationError() }
            if let failure = error as? Failure { throw failure }
            switch (error as? URLError)?.code {
            case .timedOut: throw Failure.timeout
            case .notConnectedToInternet: throw Failure.offline
            default: throw Failure.network
            }
        }
    }
}
