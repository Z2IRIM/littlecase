import UIKit
import Combine

// One cache per paired inbox. Keep originals in RAM only and write a temporary copy only for a live reader.
@MainActor final class InboxCache {
    let imageChanged = PassthroughSubject<String,Never>()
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
    func remember(_ file:Attachment, url:URL) async {
        let current = generation
        let data = await Self.read(url,bytes:file.bytes)
        let sample = file.isPicture ? await ImageSamples.sample(url,limit:660) : nil
        guard current == generation, !Task.isCancelled else { return }
        retain(file,sample:sample,data:data)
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
            let local = LocalOriginal(try await api.save(file))
            try Task.checkCancellation()
            await remember(file,url:local.url)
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

    // A reader can join a visible thumbnail download, or revalidate a RAM hit without transferring it again.
    func original(_ file:Attachment, api:API, progress:@escaping @Sendable (Int64)->Void) async throws -> LocalOriginal {
        guard file.available, !missing(file), let id = file.id else { throw OriginalUnavailable() }
        if let active = pending[id] { return try await active.value }
        let current = generation
        let cached = record(file)?.data
        do {
            let local = LocalOriginal(try await api.save(file,cached:cached,progress:progress))
            try Task.checkCancellation()
            guard current == generation, !missing(file) else { throw CancellationError() }
            if cached == nil { await remember(file,url:local.url) }
            return local
        } catch {
            if current == generation, error is OriginalUnavailable { invalidate(id) }
            throw error
        }
    }

    // Remove all versions of an unavailable file, including any work still pending.
    private func invalidate(_ id:String) {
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
            if let file = entry.file, let id = file.id, !file.available, records[id] != nil || pending[id] != nil {
                invalidate(id)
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
        generation += 1
        for task in pending.values { task.cancel() }
        pending.removeAll()
        unavailable.removeAll()
        heights.removeAll()
        releaseMemory()
    }
}
