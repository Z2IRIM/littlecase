import Foundation
import CryptoKit

// Main application only. Share and widget processes never read or write this directory.
actor InboxDisk {
    private let folder: URL
    private let key: SymmetricKey
    private let maximum = 12 * 1024 * 1024
    private var active = true
    private var nextSweep = Date.distantPast
    private var offset: Double = 0
    private var now: Double { Date().timeIntervalSince1970 * 1000 + offset }

    // Bind encrypted records to this origin, owner device and keychain credential.
    init(_ binding:Connection) {
        let scope = Data((binding.origin.absoluteString + "/" + binding.device.id).utf8)
        let name = SHA256.hash(data:scope).map { String(format:"%02x",$0) }.joined()
        key = HKDF<SHA256>.deriveKey(inputKeyMaterial:SymmetricKey(data:Data(binding.token.utf8)),
                                     salt:scope,info:Data("LittleCase iOS inbox cache v1".utf8),outputByteCount:32)
        folder = URL.cachesDirectory.appendingPathComponent("LittleCaseInbox-v1",isDirectory:true)
            .appendingPathComponent(name,isDirectory:true)
    }

    // A corrupt, locked or system-evicted object behaves like a miss.
    private func read(_ name:String) -> Data? {
        let url = folder.appendingPathComponent(name)
        guard active, let length = try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize,
              length <= maximum + 28, let bytes = try? Data(contentsOf:url),
              let box = try? AES.GCM.SealedBox(combined:bytes),
              let plain = try? AES.GCM.open(box,using:key,authenticating:Data(name.utf8)) else { return nil }
        try? FileManager.default.setAttributes([.modificationDate:Date()],ofItemAtPath:url.path)
        return plain
    }

    // File protection and authenticated encryption also apply to the page of text summaries.
    private func store(_ data:Data, as name:String) {
        guard active, !data.isEmpty, data.count <= maximum else { return }
        do {
            try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
            let box = try AES.GCM.seal(data,using:key,authenticating:Data(name.utf8))
            guard let bytes = box.combined else { return }
            try bytes.write(to:folder.appendingPathComponent(name),options:[.atomic,.completeFileProtection])
            prune()
        } catch { /* A cache miss must not block an authenticated transfer. */ }
    }

    // Reuse the first unfiltered page only after an online revision check, never past a deadline.
    private func valid(_ page:Page, revision:Int) -> Bool {
        guard page.revision == revision, let created = page.now, created + 86_400_000 > now else { return false }
        for entry in page.items {
            let files = [entry.file].compactMap { $0 } + (entry.attachments ?? [])
            if files.contains(where:{ $0.state == "ready" && ($0.expires ?? 0) <= now }) { return false }
        }
        return true
    }

    // Validate the decrypted page as a normal service response.
    func firstPage(revision:Int) -> Page? {
        guard let data = read("room"), let result = try? JSONDecoder().decode(Page.self,from:data),
              valid(result,revision:revision) else { return nil }
        return result
    }

    // Never persist search terms, later pages, drafts or detail results.
    func rememberPage(_ page:Page, data:Data) {
        guard let revision = page.revision, valid(page,revision:revision) else { return }
        store(data,as:"room")
    }

    // Never accept display names or arbitrary remote strings as filesystem paths.
    private func filename(_ file:Attachment) -> String? {
        guard file.available, let id = file.id.flatMap(UUID.init(uuidString:)),
              let expires = file.expires, expires > now, let ms = Int64(exactly:expires),
              let size = file.bytes, size > 0, size <= maximum else { return nil }
        return id.uuidString + "." + String(ms)
    }

    // The caller must still check the authenticated one-byte range before using a hit.
    func original(_ file:Attachment) -> Data? {
        guard let name = filename(file), let bytes = read(name), Int64(bytes.count) == file.bytes else { return nil }
        return bytes
    }

    // Persist only complete bytes of a currently valid, immutable original.
    func remember(_ file:Attachment, data:Data) {
        guard let name = filename(file), Int64(data.count) == file.bytes else { return }
        store(data,as:name)
    }

    // Keep the expiry as the final component for the existing encrypted cache sweep.
    private func sampleKey(_ file:Attachment) -> String? {
        guard file.thumbnail == true, file.available, let id = file.id.flatMap(UUID.init(uuidString:)),
              let expires = file.expires, expires > now, let ms = Int64(exactly:expires) else { return nil }
        return id.uuidString + ".thumb-v1." + String(ms)
    }

    // The thumbnail is display-only and cannot populate the original-file cache.
    func sample(_ file:Attachment) -> Data? {
        guard let key = sampleKey(file), let data = read(key), data.count <= 128*1024 else { return nil }
        return data
    }

    // Only persist a fully received and decoded derivative.
    func rememberSample(_ file:Attachment, data:Data) {
        guard let key = sampleKey(file), data.count <= 128*1024 else { return }
        store(data,as:key)
    }

    // Purge a confirmed unavailable object together with its stale page.
    func remove(_ id:String) {
        guard let prefix = UUID(uuidString:id)?.uuidString, active else { return }
        let names = (try? FileManager.default.contentsOfDirectory(atPath:folder.path)) ?? []
        for name in names where name == "room" || name.hasPrefix(prefix + ".") {
            try? FileManager.default.removeItem(at:folder.appendingPathComponent(name))
        }
    }

    // The regular session heartbeat supplies an authoritative clock without creating any extra requests.
    func heartbeat(_ serverTime:Double?) {
        offset = max(0,(serverTime ?? 0)-Date().timeIntervalSince1970*1000)
        guard active, Date() >= nextSweep else { return }
        nextSweep = Date().addingTimeInterval(60)
        prune()
    }

    // Bound disk use separately from the in-memory thumbnail budget.
    private func prune() {
        let keys: Set<URLResourceKey> = [.contentModificationDateKey,.creationDateKey,.fileSizeKey,.isRegularFileKey]
        guard let urls = try? FileManager.default.contentsOfDirectory(at:folder,includingPropertiesForKeys:Array(keys)) else { return }
        var recent: [(URL,Date,Int)] = []
        for url in urls {
            guard let info = try? url.resourceValues(forKeys:keys), info.isRegularFile == true else { continue }
            let name = url.lastPathComponent
            let expiry = name == "room" ? (info.creationDate ?? .distantPast).addingTimeInterval(86400).timeIntervalSince1970*1000 :
                Double(url.pathExtension) ?? 0
            if expiry <= now { try? FileManager.default.removeItem(at:url) }
            else { recent.append((url,info.contentModificationDate ?? .distantPast,info.fileSize ?? 0)) }
        }
        var used = 0
        for (index,entry) in recent.sorted(by:{ $0.1 > $1.1 }).enumerated() {
            used += entry.2
            if index >= 128 || used > 160*1024*1024 { try? FileManager.default.removeItem(at:entry.0) }
        }
    }

    // Queued callbacks from the old pairing cannot recreate its discarded directory.
    func clear() {
        active = false
        try? FileManager.default.removeItem(at:folder)
    }
}
