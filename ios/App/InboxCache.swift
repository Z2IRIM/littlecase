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
    private var pending: [String:Task<LocalOriginal,Error>] = [:]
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

    // Synchronous hits keep reappearing lazy rows from flashing an empty placeholder.
    func image(_ file:Attachment) -> UIImage? { record(file)?.sample }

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

    // Coalesce automatic requests across the room, history and the gallery filmstrip.
    func thumbnail(_ file:Attachment, api:API) async throws -> UIImage? {
        guard file.available, !missing(file), let id = file.id else { return nil }
        if let existing = image(file) { return existing }
        guard file.autoSample else { return nil }
        if let active = pending[id] {
            _ = try await active.value
            return image(file)
        }
        let current = generation
        let task = Task {
            try Task.checkCancellation()
            let stored = await disk?.original(file)
            try Task.checkCancellation()
            let local = LocalOriginal(try await api.save(file,cached:stored))
            try Task.checkCancellation()
            await remember(file,url:local.url,persist:stored == nil)
            try Task.checkCancellation()
            return local
        }
        pending[id] = task
        defer { if current == generation { pending[id] = nil } }
        do {
            _ = try await task.value
            return image(file)
        } catch {
            if current == generation, error is OriginalUnavailable { invalidate(id) }
            throw error
        }
    }

    // A reader may join a running thumbnail download. Both cache tiers need the same online validation.
    func original(_ file:Attachment, api:API, progress:@escaping @Sendable (Int64)->Void) async throws -> LocalOriginal {
        guard file.available, !missing(file), let id = file.id else { throw OriginalUnavailable() }
        if let active = pending[id] { return try await active.value }
        let current = generation
        var cached = record(file)?.data
        let memoryHit = cached != nil
        if !memoryHit { cached = await disk?.original(file) }
        guard current == generation, !missing(file) else { throw CancellationError() }
        try Task.checkCancellation()
        do {
            let local = LocalOriginal(try await api.save(file,cached:cached,progress:progress))
            try Task.checkCancellation()
            guard current == generation, !missing(file) else { throw CancellationError() }
            if !memoryHit { await remember(file,url:local.url,persist:cached == nil) }
            return local
        } catch {
            if current == generation, error is OriginalUnavailable { invalidate(id) }
            throw error
        }
    }

    // Remove all versions of an unavailable file, including any work still pending.
    private func invalidate(_ id:String) {
        if let disk { Task { await disk.remove(id) } }
        unavailable.insert(id)
        pending[id]?.cancel()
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
                if let id = file.id, !unavailable.contains(id), records[id] != nil || pending[id] != nil || file.state == "missing" {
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
        for task in pending.values { task.cancel() }
        pending.removeAll()
        unavailable.removeAll()
        heights.removeAll()
        releaseMemory()
    }
}
