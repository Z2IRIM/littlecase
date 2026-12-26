import Foundation

private class DirectOnly: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    // Never redirect a credential or share payload to another endpoint.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

// Keep file upload reporting on the shared URLSession without permitting redirects.
private final class UploadProgress: DirectOnly, @unchecked Sendable {
    let traffic: FileTraffic
    let id: UUID

    // Track one upload, independently of concurrent downloads.
    init(_ traffic:FileTraffic, name:String, total:Int64?) {
        self.traffic = traffic
        id = traffic.start(.up,name:name,total:total)
    }

    // Count bytes as URLSession sends the request, not while reading the picker file.
    func urlSession(_ session:URLSession, task:URLSessionTask, didSendBodyData bytesSent:Int64,
                    totalBytesSent:Int64, totalBytesExpectedToSend:Int64) {
        traffic.update(id,bytes:totalBytesSent,total:totalBytesExpectedToSend)
    }
}

// Use the download delegate for real byte counts and keep large files out of memory.
private final class OriginalRequest: DirectOnly, URLSessionDownloadDelegate, @unchecked Sendable {
    private let progress: @Sendable (Int64) -> Void
    private let startLock = NSLock()
    private var task: URLSessionDownloadTask?
    private var completion: CheckedContinuation<(URL,URLResponse),Error>?
    // Only the serial URLSession delegate queue accesses the staged result.
    private var staged: Result<URL,Error>?

    private let maximumBytes: Int64?
    private var oversized = false

    // Only bounded downloads opt into an explicit on-disk byte ceiling.
    init(maximumBytes: Int64? = nil, progress: @escaping @Sendable (Int64) -> Void) {
        self.maximumBytes = maximumBytes
        self.progress = progress
    }

    // Serialize registration with cancellation, including a cancellation before resume.
    func run(_ request:URLRequest, pool:URLSession? = nil) async throws -> (URL,URLResponse) {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                startLock.lock()
                defer { startLock.unlock() }
                guard !Task.isCancelled else {
                    continuation.resume(throwing:CancellationError())
                    return
                }
                // A direct download task delivers byte callbacks even when a thumbnail starts first.
                let session = pool ?? URLSession(configuration:.ephemeral,delegate:self,delegateQueue:nil)
                completion = continuation
                let download = session.downloadTask(with:request)
                if pool != nil { download.delegate = self }
                task = download
                download.resume()
                if pool == nil { session.finishTasksAndInvalidate() }
            }
        } onCancel: {
            self.startLock.withLock { self.task?.cancel() }
        }
    }

    // Report bytes as they arrive, independently of the server's Content-Length header.
    func urlSession(_ session:URLSession,downloadTask:URLSessionDownloadTask,didWriteData bytesWritten:Int64,
                    totalBytesWritten:Int64,totalBytesExpectedToWrite:Int64) {
        if let maximumBytes, totalBytesWritten > maximumBytes || totalBytesExpectedToWrite > maximumBytes {
            oversized = true
            downloadTask.cancel()
            return
        }
        progress(totalBytesWritten)
    }

    // Foundation removes the downloaded file as soon as this callback returns.
    func urlSession(_ session:URLSession,downloadTask:URLSessionDownloadTask,didFinishDownloadingTo location:URL) {
        staged = Result {
            let dst = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.moveItem(at:location,to:dst)
            return dst
        }
    }

    // Only the terminal callback completes the continuation, even after a late cancellation.
    func urlSession(_ session:URLSession,task:URLSessionTask,didCompleteWithError error:Error?) {
        defer { completion = nil; startLock.withLock { self.task = nil } }
        guard !oversized, error == nil, let response = task.response, let staged else {
            if case .success(let url) = staged { try? FileManager.default.removeItem(at:url) }
            if oversized { completion?.resume(throwing:Message("下载内容超过允许大小")) }
            else { completion?.resume(throwing:error ?? URLError(.badServerResponse)) }
            return
        }
        completion?.resume(with:staged.map { ($0,response) })
    }
}

struct OriginalUnavailable: LocalizedError {
    var errorDescription: String? { "原件已过期或不可用" }
}

struct API {
    let device: Connection
    let traffic = FileTraffic()
    static let network = URLSession(configuration: .ephemeral, delegate: DirectOnly(), delegateQueue: nil)

    // Use system trust and a bare HTTPS origin for all traffic.
    static func pair(_ address: String, name: String, code: String) async throws -> API {
        guard let parts = URLComponents(string: address.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme == "https", parts.host?.isEmpty == false, parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil, ["","/"].contains(parts.path),
              let origin = parts.url else { throw Message("请输入 HTTPS 服务根地址") }
        var request = URLRequest(url: origin.appendingPathComponent("api/pair"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["kind":"mobile","name":name,"code":code.trimmingCharacters(in:.whitespacesAndNewlines)])
        let (data, response) = try await network.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Message("配对未完成，请核对配对码") }
        struct Paired: Decodable { let device: Device; let credentials: [String: String] }
        let result = try JSONDecoder().decode(Paired.self, from: data)
        guard let token = result.credentials["owner"] else { throw Message("凭据无效") }
        let binding = Connection(origin: origin, device: result.device, token: token)
        try binding.persist()
        return API(device: binding)
    }

    // Build requests from internal routes, never from a downloaded link.
    func request(_ path: String, _ method: String = "GET") -> URLRequest {
        var r = URLRequest(url: device.origin.appendingPathComponent("api").appendingPathComponent(path))
        r.httpMethod = method
        r.setValue("Bearer "+device.token, forHTTPHeaderField: "Authorization")
        return r
    }

    // Distinguish revoked devices from network failures and already resolved requests.
    func check(_ response: URLResponse) throws {
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200, 206: return
        case 401: device.clear(); throw Message("设备已断开，请重新配对")
        case 409: throw Message("已在其他位置处理")
        case 410: throw Message("原件已过期或不可用")
        case 413: throw Message("文件超过上限")
        case 422: throw Message("请检查字段、选项或文件名")
        case 507: throw Message("服务存储空间不足")
        default: throw Message("服务未完成请求")
        }
    }

    // Route reads and bounded JSON writes through one status check.
    func data(_ path: String, _ method: String = "GET", _ payload: Data? = nil) async throws -> Data {
        var r = request(path,method)
        if let payload {
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = payload
        }
        let (data, response) = try await Self.network.data(for:r)
        try check(response)
        return data
    }

    // Keep list filters in a POST body and reuse the returned snapshot on pagination.
    func pageData(_ query: [String: Any]) async throws -> Data {
        let body = try JSONSerialization.data(withJSONObject:query)
        return try await data("query","POST",body)
    }

    // Other clients and filtered queries keep the normal live read path.
    func page(_ query: [String: Any]) async throws -> Page {
        try JSONDecoder().decode(Page.self,from:await pageData(query))
    }

    // Only the current detail is allowed to render a response.
    func entry(_ id: String) async throws -> Entry {
        guard UUID(uuidString:id) != nil else { throw Message("条目无效") }
        return try JSONDecoder().decode(Entry.self, from: await data("items/"+id))
    }

    // Recover the original receipt after a lost acknowledgement without duplicating a write.
    func published(_ op: String) async -> Receipt? {
        struct Lookup: Decodable { let saved: Receipt? }
        guard let bytes = try? await data("operations/"+op),
              let result = try? JSONDecoder().decode(Lookup.self,from:bytes) else { return nil }
        return result.saved
    }

    // Preserve clipboard whitespace. Merely entering text never invokes this method.
    func send(_ text: String, op: String) async throws {
        let body = try JSONEncoder().encode(["text":text,"op":op])
        do { _ = try await data("texts","POST",body) }
        catch { if await published(op) == nil { throw error } }
    }

    // Upload the original file from disk, including security-scoped document picker URLs.
    @discardableResult func send(file: URL, name: String, op: String) async throws -> Receipt? {
        let scoped = file.startAccessingSecurityScopedResource()
        defer { if scoped { file.stopAccessingSecurityScopedResource() } }
        var r = request("files","POST")
        r.setValue("application/octet-stream", forHTTPHeaderField:"Content-Type")
        r.setValue(name.addingPercentEncoding(withAllowedCharacters:.alphanumerics), forHTTPHeaderField:"X-File-Name")
        r.setValue(op, forHTTPHeaderField:"X-Operation")
        do {
            let size = try? file.resourceValues(forKeys:[.fileSizeKey]).fileSize
            let task = UploadProgress(traffic,name:name,total:size.map { Int64($0) })
            defer { traffic.finish(task.id) }
            let (data, response) = try await Self.network.upload(for:r,fromFile:file,delegate:task)
            try check(response)
            if let size { traffic.update(task.id,bytes:Int64(size)) }
            // Older successful responses without item metadata must never trigger an extra upload.
            return try? JSONDecoder().decode(Receipt.self,from:data)
        } catch {
            guard let saved = await published(op) else { throw error }
            return saved
        }
    }

    // Share the no-redirect transport and task cancellation with the app's update reader.
    func updateResource(_ path: String, limit: Int64, progress: @escaping @Sendable (Int64) -> Void) async throws -> URL {
        var route = request("updates/ios/" + path)
        route.cachePolicy = .reloadIgnoringLocalCacheData
        route.timeoutInterval = path == "stable" ? 15 : 60
        let (tmp, response) = try await OriginalRequest(maximumBytes:limit, progress:progress).run(route)
        do {
            try Task.checkCancellation()
            let status = (response as? HTTPURLResponse)?.statusCode
            if status == 404 {
                throw Message(path == "stable" ? "当前服务尚未发布 iPhone 更新" : "该版本已下架，请重新检查更新")
            }
            try check(response)
            let size = try tmp.resourceValues(forKeys:[.fileSizeKey]).fileSize
            guard status == 200, let size, size > 0, size <= limit else { throw Message("下载内容不完整，请重试") }
            return tmp
        } catch {
            try? FileManager.default.removeItem(at:tmp)
            throw error
        }
    }

    // Use the same checked download delegate as originals, with a strict thumbnail byte ceiling.
    func sample(_ file:Attachment, cached:Data?) async throws -> Data? {
        guard let id = file.id, UUID(uuidString:id) != nil, let bytes = file.bytes, bytes > 0,
              file.state == "ready", file.thumbnail == true else { throw OriginalUnavailable() }
        var route = request("files/"+id+(cached == nil ? "/thumbnail" : "/content"))
        route.cachePolicy = .reloadIgnoringLocalCacheData
        if cached != nil { route.setValue("bytes=0-0",forHTTPHeaderField:"Range") }
        let job = cached == nil ? traffic.start(.down,name:file.name,total:nil) : nil
        defer { if let job { traffic.finish(job) } }
        let (tmp,response) = try await OriginalRequest(maximumBytes:128*1024) { count in
            if let job { traffic.update(job,bytes:count) }
        }.run(route,pool:Self.network)
        defer { try? FileManager.default.removeItem(at:tmp) }
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if http.statusCode == 410 { throw OriginalUnavailable() }
        if cached == nil && [404,415].contains(http.statusCode) { return nil }
        try check(http)
        let size = try tmp.resourceValues(forKeys:[.fileSizeKey]).fileSize
        if let cached {
            guard http.statusCode == 206, size == 1,
                  http.value(forHTTPHeaderField:"Content-Range") == "bytes 0-0/\(bytes)" else {
                throw URLError(.badServerResponse)
            }
            return cached
        }
        guard http.statusCode == 200, http.mimeType == "image/webp",
              let size, size > 0, size <= 128*1024, Int64(size) == http.expectedContentLength else {
            throw URLError(.badServerResponse)
        }
        if let job { traffic.update(job,bytes:Int64(size),total:Int64(size)) }
        return try Data(contentsOf:tmp)
    }

    // Report whether the validated bytes came from disk or a complete replacement response.
    func save(_ file: Attachment, cached: Data? = nil,
              progress:@escaping @Sendable (Int64) -> Void) async throws -> (url:URL,reused:Bool) {
        guard let id = file.id, UUID(uuidString:id) != nil, file.state == "ready",
              (file.expires ?? .infinity) > Date().timeIntervalSince1970 * 1000,
              !file.name.isEmpty, ![".",".."].contains(file.name), !file.name.contains("/"),
              !file.name.contains("\\"), !file.name.contains("\0") else { throw Message("文件不可用") }
        var route = request("files/"+id+"/content")
        // A one-byte request checks authorization, expiry and existence before reusing a verified original.
        let reuse = cached.flatMap { !$0.isEmpty && Int64($0.count) == file.bytes ? $0 : nil }
        if reuse != nil {
            route.setValue("bytes=0-0",forHTTPHeaderField:"Range")
            route.cachePolicy = .reloadIgnoringLocalCacheData
        }
        let (tmp,response): (URL,URLResponse)
        if reuse != nil {
            (tmp,response) = try await Self.network.download(for:route)
        } else {
            let transfer = traffic.start(.down,name:file.name,total:file.bytes)
            defer { traffic.finish(transfer) }
            (tmp,response) = try await OriginalRequest { bytes in
                traffic.update(transfer,bytes:bytes)
                progress(bytes)
            }.run(route,pool:Self.network)
            if let size = try? tmp.resourceValues(forKeys:[.fileSizeKey]).fileSize {
                traffic.update(transfer,bytes:Int64(size))
            }
        }
        defer { try? FileManager.default.removeItem(at:tmp) }
        try Task.checkCancellation()
        if (response as? HTTPURLResponse)?.statusCode == 410 { throw OriginalUnavailable() }
        try check(response)
        guard let http = response as? HTTPURLResponse else { throw Message("下载未完成") }
        let attributes = try FileManager.default.attributesOfItem(atPath:tmp.path)
        guard let size = attributes[.size] as? NSNumber else { throw Message("下载未完成") }
        if http.statusCode == 206 {
            guard let reuse, size.int64Value == 1,
                  http.value(forHTTPHeaderField:"Content-Range") == "bytes 0-0/\(reuse.count)" else {
                throw Message("无法核对原件")
            }
        } else if http.statusCode != 200 || size.int64Value != file.bytes {
            throw Message("下载未完成")
        }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
        let output = dir.appendingPathComponent(file.name)
        do {
            if http.statusCode == 206, let reuse { try reuse.write(to:output,options:.withoutOverwriting) }
            else { try FileManager.default.moveItem(at:tmp,to:output) }
        }
        catch { try? FileManager.default.removeItem(at:dir); throw error }
        return (output,http.statusCode == 206)
    }
}
