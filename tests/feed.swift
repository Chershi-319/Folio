import Foundation

// Every offline request is intercepted, including an unexpected redirect.
private final class FeedStub: URLProtocol {
    static var reply: (FeedStub) -> Void = { _ in fatalError("Unexpected request") }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        precondition(request.url?.absoluteString == "https://api.github.com/repos/Chershi-319/Folio/releases?per_page=100")
        precondition(request.httpMethod == "GET" && request.httpBody == nil && request.httpBodyStream == nil)
        precondition(request.value(forHTTPHeaderField:"User-Agent") == "Folio-Update-Check")
        precondition(request.value(forHTTPHeaderField:"Accept") == "application/vnd.github+json")
        precondition(request.value(forHTTPHeaderField:"Accept-Language") == "*")
        for key in ["Authorization","Cookie","Referer","Proxy-Authorization"] {
            precondition(request.value(forHTTPHeaderField:key) == nil)
        }
        Self.reply(self)
    }

    func respond(_ code: Int, data: Data = Data("[]".utf8), headers: [String:String] = [:]) {
        var fields = headers
        if fields["Content-Type"] == nil { fields["Content-Type"] = "application/json; charset=utf-8" }
        let response = HTTPURLResponse(url:request.url!,statusCode:code,httpVersion:"HTTP/1.1",headerFields:fields)!
        if let next = headers["Location"] {
            client?.urlProtocol(self,wasRedirectedTo:URLRequest(url:URL(string:next)!),redirectResponse:response)
            // When the delegate declines, the original 302 body must still finish.
        }
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:data)
        client?.urlProtocolDidFinishLoading(self)
    }

    func fail(_ code: URLError.Code) {
        client?.urlProtocol(self,didFailWithError:URLError(code))
    }
}

@main
struct TestReleaseFeed {
    private static func expect(_ failure: ReleaseFeed.Failure, reply: @escaping (FeedStub) -> Void) async throws {
        FeedStub.reply = reply
        do {
            _ = try await ReleaseFeed.fetch(using:FeedStub.self)
            fatalError("Expected \(failure)")
        } catch let actual as ReleaseFeed.Failure {
            precondition(actual == failure, "Expected \(failure), received \(actual)")
            precondition(!actual.localizedDescription.isEmpty)
        }
    }

    private static func offline() async throws {
        let config = ReleaseFeed.configuration()
        precondition(config.urlCache == nil && config.urlCredentialStorage == nil)
        precondition(config.httpCookieStorage == nil && config.httpCookieAcceptPolicy == .never && !config.httpShouldSetCookies)
        precondition(config.requestCachePolicy == .reloadIgnoringLocalCacheData)
        precondition(config.timeoutIntervalForRequest == 12 && config.timeoutIntervalForResource == 20)
        let expected = Data(#"[{"tag_name":"v0.2.0","name":"文稿"}]"#.utf8)
        FeedStub.reply = { $0.respond(200,data:expected) }
        let actual = try await ReleaseFeed.fetch(using:FeedStub.self)
        precondition(expected == actual)
        try await expect(.redirect) { $0.respond(302,headers:["Location":"https://example.invalid/unexpected"]) }
        try await expect(.rateLimit) { $0.respond(403) }
        try await expect(.rateLimit) { $0.respond(429) }
        let reset = Int(Date().timeIntervalSince1970)+600
        try await expect(.rateLimitedUntil(Date(timeIntervalSince1970:TimeInterval(reset)))) {
            $0.respond(403,headers:["X-RateLimit-Remaining":"0","X-RateLimit-Reset":String(reset)])
        }
        try await expect(.unavailable) { $0.respond(404) }
        try await expect(.unavailable) { $0.respond(503) }
        try await expect(.invalid) { $0.respond(200,data:Data()) }
        try await expect(.invalid) { $0.respond(200,headers:["Content-Type":"text/html"]) }
        try await expect(.tooLarge) { $0.respond(200,headers:["Content-Length":"\(ReleaseFeed.byteLimit + 1)"]) }
        try await expect(.tooLarge) { $0.respond(200,data:Data(repeating:32,count:ReleaseFeed.byteLimit + 1)) }
        try await expect(.timeout) { $0.fail(.timedOut) }
        try await expect(.offline) { $0.fail(.notConnectedToInternet) }
        try await expect(.network) { $0.fail(.secureConnectionFailed) }

        // Exercise both waiting for headers and waiting for the rest of the body.
        for partial in [false,true] {
            let (started, signal) = AsyncStream<Void>.makeStream()
            FeedStub.reply = { stub in
                if partial {
                    let response = HTTPURLResponse(url:stub.request.url!,statusCode:200,httpVersion:"HTTP/1.1",
                                                   headerFields:["Content-Type":"application/json"])!
                    stub.client?.urlProtocol(stub,didReceive:response,cacheStoragePolicy:.notAllowed)
                    stub.client?.urlProtocol(stub,didLoad:Data("[".utf8))
                }
                signal.yield(())
                signal.finish()
            }
            let operation = Task { try await ReleaseFeed.fetch(using:FeedStub.self) }
            for await _ in started {
                try await Task.sleep(nanoseconds:50_000_000)
                operation.cancel()
            }
            do {
                _ = try await operation.value
                fatalError("Cancellation did not stop the request")
            } catch is CancellationError {}
        }
        print("Release feed tests passed offline.")
    }

    static func main() async {
        do {
            if CommandLine.arguments.dropFirst() == ["--live"] {
                let bytes = try await ReleaseFeed.fetch()
                let releases = try JSONSerialization.jsonObject(with:bytes) as? [[String:Any]]
                guard let releases = releases else { throw ReleaseFeed.Failure.invalid }
                print("Public releases (\(bytes.count) bytes):", releases.compactMap { $0["tag_name"] as? String })
            } else {
                guard CommandLine.arguments.count == 1 else { print("Usage: feed [--live]"); exit(2) }
                try await offline()
            }
        } catch {
            print(error.localizedDescription)
            exit(1)
        }
    }
}
