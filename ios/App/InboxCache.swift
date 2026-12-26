import UIKit
import Combine

// Keep decoded samples in memory and attach protected disk storage after authentication.
@MainActor final class InboxCache {
    let imageChanged = PassthroughSubject<String,Never>()
    private(set) var disk: InboxDisk?

    // The inbox discards this binding on disconnect.
    func connect(_ device:Connection, serverTime:Double?) async {
        if disk == nil { disk = InboxDisk(device) }
        await disk?.heartbeat(serverTime)
    }
    private struct Record {
        let file: Attachment
        var sample: UIImage?
        var data: Data?
        var cost: Int {
            let cg = sample?.cgImage
            return (data?.count ?? 0) + (cg?.bytesPerRow ?? 0) * (cg?.height ?? 0)
        }
    }
    private var records: [String:Record] = [:]
    private var recent: [String] = []
    private typealias Progress = @Sendable (Int64) -> Void
    private struct Reader {
        let result: CheckedContinuation<LocalOriginal,Error>
        let progress: Progress?
    }

    // One in-flight file per immutable descriptor in this pairing. Each viewer owns its wait.
    private final class Load {
        var task: Task<Void,Never>?
        var readers: [UUID:Reader] = [:]
        var bytes: Int64 = 0
        var preview: UIImage?
        var downloading = false

        // Complete all remaining readers exactly once, even if the network finishes late.
        func finish(_ result: Result<LocalOriginal,Error>) {
            for reader in readers.values { reader.result.resume(with:result) }
            readers.removeAll()
        }
    }
    private var pending: [Attachment:Load] = [:]
    private let samples = SampleQueue()
    private var generation = 0
    private var texts: [String:Entry] = [:]
    private var textOrder: [String] = []
    private var unavailable = Set<String>()
    private var heights: [String:CGFloat] = [:]

    // Freeze the first room layout for this session, including when a lazy row is recreated.
    func reservedHeight(for file:Attachment,fit:CGSize?) -> CGFloat {
        guard let id = file.id else { return PhotoLayout.height }
        if let height = heights[id] { return height }
        let value = fit?.height ?? PhotoLayout.height
        heights[id] = value
        return value
    }

    // Only text entries have immutable full details with no interactive or attachment state.
    func storeText(_ entry:Entry) {
        guard entry.type == "text",entry.category == "text",entry.text != nil else { return }
        textOrder.removeAll { $0 == entry.id }
        textOrder.append(entry.id)
        texts[entry.id] = entry
        if textOrder.count > 20 { texts[textOrder.removeFirst()] = nil }
    }

    // Never cache interactive forms, reports or file metadata as a detail result.
    func text(_ id:String) -> Entry? { texts[id] }

    // Validate the entire descriptor, not just the displayed name.
    private func record(_ file:Attachment) -> Record? {
        guard file.available, let id = file.id, let saved = records[id], saved.file == file else { return nil }
        recent.removeAll { $0 == id }
        recent.append(id)
        return saved
    }

    // Only preview pixels are visible before the online check finishes.
    func image(_ file:Attachment) -> UIImage? {
        guard file.available, !missing(file) else { return nil }
        return record(file)?.sample ?? pending[file]?.preview ?? samples.preview(file)
    }

    // Local reads and one-byte checks do not represent a full image download.
    func downloading(_ file:Attachment) -> Bool { pending[file]?.downloading == true || samples.downloading(file) }

    // A 410 response takes precedence over any previously rendered thumbnail.
    func missing(_ file:Attachment) -> Bool { unavailable.contains(file.id ?? "") }

    // Retain a bounded, least-recently-used set of originals and decoded samples together.
    private func retain(_ file:Attachment, sample:UIImage?, data:Data?) {
        guard file.available, let id = file.id, !missing(file), sample != nil || data != nil else { return }
        let old = record(file)
        records[id] = Record(file:file,sample:sample ?? old?.sample,data:data ?? old?.data)
        recent.removeAll { $0 == id }
        recent.append(id)
        var cost = records.values.reduce(0) { $0 + $1.cost }
        while recent.count > 64 || cost > 40 * 1024 * 1024 {
            let first = recent.removeFirst()
            cost -= records.removeValue(forKey:first)?.cost ?? 0
        }
        if sample != nil { imageChanged.send(id) }
    }

    // Copy small validated originals off the main thread. Large files remain streamed to disk.
    private nonisolated static func read(_ url:URL, bytes:Int64?) async -> Data? {
        guard let bytes, bytes > 0, bytes <= 12 * 1024 * 1024,
              let data = try? Data(contentsOf:url), data.count == bytes else { return nil }
        return data
    }

    // Use the exact file acknowledged by the server, including a just-sent picker copy.
    func remember(_ file:Attachment, url:URL, persist:Bool = true) async {
        let current = generation
        let data = await Self.read(url,bytes:file.bytes)
        let sample = file.isPicture ? await ImageSamples.sample(url,limit:660) : nil
        guard current == generation, !Task.isCancelled, !missing(file) else { return }
        retain(file,sample:sample,data:data)
        if persist, let data { await disk?.remember(file,data:data) }
    }

    // Prefer the bounded derivative and keep the original path for older servers.
    func thumbnail(_ file:Attachment, api:API) async throws -> UIImage? {
        guard file.available, !missing(file) else { return nil }
        if let existing = record(file)?.sample { return existing }
        guard file.autoSample else { return nil }
        guard let id = file.id else { return nil }
        let current = generation
        do {
            let result = try await samples.load(file) { [self] in
                if let image = record(file)?.sample { return image }
                if file.thumbnail == true, pending[file] == nil,
                   let preview = try await fetchSample(file,id:id,api:api) { return preview }
                try Task.checkCancellation()
                guard file.canSampleOriginal, current == generation else { return nil }
                _ = try await original(file,api:api)
                return image(file)
            }
            try Task.checkCancellation()
            guard generation == current, file.available, !missing(file) else { return nil }
            return result
        } catch {
            if current == generation, error is OriginalUnavailable, !missing(file) { invalidate(id) }
            throw error
        }
    }

    // Restore protected pixels immediately. They never count as a completed original.
    private func fetchSample(_ file:Attachment,id:String,api:API) async throws -> UIImage? {
        let current = generation
        var cached = await disk?.sample(file)
        try Task.checkCancellation()
        if let image = record(file)?.sample { return image }
        if cached == nil, file.canSampleOriginal { cached = await disk?.original(file) }
        try Task.checkCancellation()
        let preview: UIImage?
        if let cached { preview = await ImageSamples.sample(cached,limit:660) } else { preview = nil }
        try Task.checkCancellation()
        guard generation == current, file.available, !missing(file) else { throw OriginalUnavailable() }
        samples.display(file,image:preview,downloading:preview == nil)
        imageChanged.send(id)
        defer {
            if generation == current, !Task.isCancelled {
                samples.display(file,image:nil,downloading:false)
                imageChanged.send(id)
            }
        }
        guard let data = try await api.sample(file,cached:preview == nil ? nil : cached) else { return nil }
        let decoded: UIImage?
        if let preview { decoded = preview } else { decoded = await ImageSamples.sample(data,limit:660) }
        try Task.checkCancellation()
        guard current == generation, file.available, !missing(file) else { throw OriginalUnavailable() }
        guard let decoded else { return nil }
        if let image = record(file)?.sample { return image }
        retain(file,sample:decoded,data:nil)
        if preview == nil { await disk?.rememberSample(file,data:data) }
        return decoded
    }

    // Register before the first disk read. Cancelling one view leaves other readers intact.
    func original(_ file:Attachment, api:API, progress:(@Sendable (Int64)->Void)? = nil) async throws -> LocalOriginal {
        try Task.checkCancellation()
        guard file.available, !missing(file) else { throw OriginalUnavailable() }
        let current = generation
        let reader = UUID()
        let local: LocalOriginal = try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { result in
                let load = pending[file] ?? Load()
                load.readers[reader] = Reader(result:result,progress:progress)
                if load.bytes > 0 { progress?(load.bytes) }
                guard load.task == nil else { return }
                pending[file] = load
                load.task = Task { await fetch(file,api:api,load:load) }
            }
        } onCancel: {
            Task { @MainActor in self.cancel(reader,for:file) }
        }
        try Task.checkCancellation()
        guard generation == current else { throw CancellationError() }
        guard file.available, !missing(file) else { throw OriginalUnavailable() }
        return local
    }

    // Stop the network task only after its last reader has left.
    private func cancel(_ reader:UUID,for file:Attachment) {
        guard let load = pending[file], let waiting = load.readers.removeValue(forKey:reader) else { return }
        waiting.result.resume(throwing:CancellationError())
        if load.readers.isEmpty {
            pending[file] = nil
            load.task?.cancel()
            if let id = file.id { imageChanged.send(id) }
        }
    }

    // Disk access is bound to the authenticated pairing. A pending sample dies with its load.
    private func restorePreview(_ file:Attachment, data:Data?, load:Load) async throws {
        guard file.autoSample, let id = file.id else { return }
        let sample: UIImage?
        if let data { sample = await ImageSamples.sample(data,limit:660) }
        else { sample = nil }
        try Task.checkCancellation()
        guard pending[file] === load, file.available, !missing(file) else { throw OriginalUnavailable() }
        load.preview = sample
        load.downloading = data == nil
        imageChanged.send(id)
    }

    // The shared result lives only until completion. A later request must validate again.
    private func fetch(_ file:Attachment,api:API,load:Load) async {
        defer {
            if pending[file] === load {
                pending[file] = nil
                if let id = file.id, load.preview != nil || load.downloading { imageChanged.send(id) }
            }
            load.task = nil
        }
        do {
            try Task.checkCancellation()
            var cached = record(file)?.data
            let memoryHit = cached != nil
            if !memoryHit { cached = await disk?.original(file) }
            try Task.checkCancellation()
            guard file.available, !missing(file) else { throw OriginalUnavailable() }
            if !memoryHit { try await restorePreview(file,data:cached,load:load) }
            let saved = try await api.save(file,cached:cached) { [weak self,weak load] count in
                Task { @MainActor in
                    guard let self, let load, self.pending[file] === load, count > load.bytes else { return }
                    load.bytes = count
                    for reader in load.readers.values { reader.progress?(count) }
                }
            }
            let local = LocalOriginal(saved.url)
            try Task.checkCancellation()
            if saved.reused, let sample = load.preview {
                retain(file,sample:sample,data:cached)
            } else if !saved.reused || !memoryHit {
                await remember(file,url:saved.url,persist:!saved.reused)
            }
            try Task.checkCancellation()
            guard file.available, !missing(file) else { throw OriginalUnavailable() }
            load.finish(.success(local))
        } catch {
            if pending[file] === load, error is OriginalUnavailable, let id = file.id { invalidate(id) }
            load.finish(.failure(error))
        }
    }

    // Remove all versions of an unavailable file, including any work still pending.
    private func invalidate(_ id:String) {
        if let disk { Task { await disk.remove(id) } }
        unavailable.insert(id)
        samples.clear(id:id)
        for file in pending.keys.filter({ $0.id == id }) {
            let load = pending.removeValue(forKey:file)
            load?.task?.cancel()
            load?.finish(.failure(OriginalUnavailable()))
        }
        records[id] = nil
        recent.removeAll { $0 == id }
        imageChanged.send(id)
    }

    // Drop expired data on the regular session heartbeat, even without a revision change.
    func purgeExpired() {
        for id in recent where records[id]?.file.available == false { invalidate(id) }
    }

    // Discard server-confirmed missing data when reconciling lists.
    func reconcile(_ entries:[Entry]) {
        for entry in entries {
            let files = [entry.file].compactMap { $0 } + (entry.attachments ?? [])
            for file in files where !file.available {
                if let id = file.id, !unavailable.contains(id), records[id] != nil || samples.contains(id) || pending.keys.contains(where:{ $0.id == id }) || file.state == "missing" {
                    invalidate(id)
                }
            }
        }
    }

    // Let iOS reclaim all cached bytes independently of currently opened readers.
    func releaseMemory() {
        records.removeAll()
        recent.removeAll()
        texts.removeAll()
        textOrder.removeAll()
    }

    // A later pairing must not see late completions from the old connection.
    func clear() {
        if let disk { Task { await disk.clear() } }
        disk = nil
        generation += 1
        for load in pending.values {
            load.task?.cancel()
            load.finish(.failure(CancellationError()))
        }
        pending.removeAll()
        samples.clear()
        unavailable.removeAll()
        heights.removeAll()
        releaseMemory()
    }
}
