import SwiftUI
import WidgetKit
import UserNotifications

@MainActor final class Inbox: ObservableObject {
    @Published var client: API?
    @Published var session: Snapshot?
    @Published var rows: [Entry] = []
    @Published var room: [Entry] = []
    @Published var earlier: Int?
    @Published var download: PreviewSelection?
    @Published var exported: Set<String> = []
    @Published var preview: PreviewSelection?
    @Published var roomNotice = ""
    let cache = InboxCache()
    var photoBatches = PhotoBatches()
    private var openedFromList: String?
    private var roomSerial = 0
    private var roomAnchor = 0
    @Published var sources: [String] = []
    @Published var selected: Entry?
    @Published var path: [String] = []
    @Published var next: Int?
    @Published var total = 0
    @Published var query = ""
    @Published var source = ""
    @Published var type = ""
    @Published var category = ""
    @Published var error = ""
    @Published var status = ""
    @Published var drafts: [String: [String: Answer]] = [:]
    @Published var text = ""
    @Published var textID = UUID().uuidString.lowercased()
    @Published var pushEnabled = UserDefaults.standard.bool(forKey: "reminders")
    private var generation = 0
    private var opened = 0
    private var anchor = 0
    private var revision = -1
    private var operations: [String: String] = [:]

    // Restore only an existing device. No user data is read before server authentication.
    init() {
        if let device = try? Connection.current() { client = API(device: device) }
    }

    // Clear in-memory history and drafts together after confirmed device loss.
    func disconnect() {
        generation += 1
        opened += 1
        photoBatches.clear(device:client?.device.device.id)
        client?.device.clear()
        client = nil
        session = nil
        rows = []
        roomSerial += 1
        room = []
        earlier = nil
        roomAnchor = 0
        download = nil
        exported = []
        preview = nil
        roomNotice = ""
        cache.clear()
        openedFromList = nil
        sources = []
        path = []
        selected = nil
        query = ""
        source = ""
        type = ""
        category = ""
        drafts = [:]
        operations = [:]
        text = ""
        textID = UUID().uuidString.lowercased()
        status = ""
        revision = -1
        next = nil
        total = 0
        anchor = 0
        pushEnabled = false
        UserDefaults.standard.set(false, forKey: "reminders")
        WidgetCenter.shared.reloadAllTimelines()
    }

    // Keep the current view during temporary outages; revoked sessions drop private state.
    func report(_ failure: Error) {
        guard !Task.isCancelled else { return }
        if client != nil, (try? Connection.current()) == nil { disconnect() }
        error = (failure as? Message)?.errorDescription ?? "无法连接，请检查网络和服务证书"
    }

    // Recheck on return from the background and when the server revision changes.
    func refresh(force: Bool = false) async {
        guard let client else { return }
        do {
            let info = try JSONDecoder().decode(Snapshot.self, from: await client.data("session"))
            guard self.client?.device.device.id == info.id else { return }
            photoBatches.connect(info.id)
            await cache.connect(client.device,serverTime:info.now)
            guard self.client?.traffic === client.traffic, !Task.isCancelled else { return }
            cache.purgeExpired()
            session = info
            if force || revision != info.revision || !error.isEmpty {
                error = ""
                await loadRoom(restoring:!force && revision == -1 ? info.revision : nil)
                guard self.client?.device.device.id == info.id else { return }
                if category.isEmpty && source.isEmpty && query.isEmpty && type.isEmpty,
                   rows.count <= room.count, earlier == nil {
                    generation += 1
                    rows = Array(room.reversed())
                    total = rows.count
                    sources = Array(Set(rows.map(\.source))).sorted()
                    next = nil
                } else {
                    await search(keepPages:true)
                }
                if let id = path.last { await load(id) }
                if error.isEmpty && !Task.isCancelled { revision = info.revision }
                WidgetCenter.shared.reloadAllTimelines()
            }
        } catch { report(error) }
    }

    // Read unfiltered chat independently. Preserve loaded pages and the anchor while going back.
    func loadRoom(more: Bool = false, restoring:Int? = nil) async {
        guard let client, !more || earlier != nil else { return }
        roomSerial += 1
        let serial = roomSerial
        var request: [String:Any] = [:]
        if more, let earlier { request = ["before":earlier, "anchor":roomAnchor] }
        var result: [Entry] = []
        let wanted = more ? 1 : max(1,room.count)
        do {
            repeat {
                let page: Page
                if request.isEmpty, let restoring, let hit = await cache.disk?.firstPage(revision:restoring) {
                    page = hit
                } else {
                    let response = try await client.pageData(request)
                    guard serial == roomSerial, !Task.isCancelled else { return }
                    page = try JSONDecoder().decode(Page.self,from:response)
                    if request.isEmpty { await cache.disk?.rememberPage(page,data:response) }
                }
                guard serial == roomSerial, !Task.isCancelled else { return }
                result.append(contentsOf:page.items)
                if let cursor = page.next, result.count < wanted || photoBatches.continues(result) {
                    request = ["before":cursor,"anchor":page.anchor]
                } else {
                    earlier = page.next
                    roomAnchor = page.anchor
                    cache.reconcile(result)
                    room = Array(result.reversed()) + (more ? room : [])
                    return
                }
            } while true
        } catch { if serial == roomSerial { report(error) } }
    }

    // Use stable per-device identity, never a display name, to determine message alignment.
    func authoredHere(_ entry: Entry) -> Bool {
        guard entry.category != "agents", let id = entry.deviceId else { return false }
        return id == session?.id
    }

    // Disambiguate same-name senders, including older devices which have since been revoked.
    func speaker(_ entry: Entry) -> String {
        guard entry.category != "agents", let id = entry.deviceId else { return entry.source }
        let peers = session?.devices ?? []
        if peers.contains(where:{ $0.name == entry.source && $0.id != id }) ||
            !peers.contains(where:{ $0.id == id }) {
            return entry.source + " · " + id.prefix(5).uppercased()
        }
        return entry.source
    }

    // A deliberate menu action sends only the selected text, without touching the pasteboard.
    func sendSelection(_ selection: String) async {
        guard let client, !selection.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { return }
        do {
            try await client.send(selection,op:UUID().uuidString.lowercased())
            guard client.device.device.id == self.client?.device.device.id else { return }
            roomNotice = "已发送到剪贴板"
            await refresh(force:true)
        } catch {
            report(error)
            if client.device.device.id == self.client?.device.device.id { roomNotice = self.error }
        }
    }

    // Reconcile all previously visible pages. Late search results never replace a newer query.
    func search(more: Bool = false, keepPages: Bool = false) async {
        guard let client else { return }
        generation += 1
        let serial = generation
        let needed = keepPages ? max(1,rows.count) : 1
        var result = more ? rows : []
        var search: [String: Any] = ["category":category,"source":source,"type":type,"query":query]
        if more, let next { search["before"] = next; search["anchor"] = anchor }
        do {
            repeat {
                let page: Page
                if !more, result.isEmpty, source.isEmpty, query.isEmpty, category.isEmpty, type.isEmpty,
                   let revision = session?.revision, let hit = await cache.disk?.firstPage(revision:revision) {
                    page = hit
                } else {
                    page = try await client.page(search)
                }
                guard !Task.isCancelled, serial == generation else { return }
                result.append(contentsOf: page.items)
                next = page.next
                anchor = page.anchor
                sources = page.sources
                total = page.total
                if let next { search["before"] = next; search["anchor"] = anchor }
            } while next != nil && (result.count < needed ||
                (query.isEmpty && source.isEmpty && photoBatches.continues(result)))
            cache.reconcile(result)
            rows = result
        } catch { if serial == generation { report(error) } }
    }

    // Only immutable clipboard text can bypass a repeat detail fetch from a visible list.
    func showDetail(_ entry:Entry) {
        openedFromList = entry.type == "text" ? entry.id : nil
        if openedFromList != nil { selected = cache.text(entry.id) }
        path = [entry.id]
    }

    // External links and explicit refreshes always check the current server record.
    func openDetail(_ id:String) async {
        let fromList = openedFromList == id
        openedFromList = nil
        if fromList, let cached = cache.text(id) {
            opened += 1
            selected = cached
            return
        }
        await load(id)
    }

    // Ignore a late response once navigation or the paired device changes.
    func load(_ id: String) async {
        guard let client else { return }
        opened += 1
        let serial = opened
        if selected?.id != id { selected = nil }
        do {
            let item = try await client.entry(id)
            guard serial == opened, path.last == id, !Task.isCancelled else { return }
            cache.storeText(item)
            selected = item
            if let fields = item.fields, drafts[id] == nil {
                var initial: [String: Answer] = [:]
                for f in fields { initial[f.id] = f.initial }
                drafts[id] = initial
            }
        } catch { if serial == opened { report(error) } }
    }

    // Preserve one operation per answer while a receipt is uncertain.
    func submit(_ item: Entry) async {
        guard let client, let values = drafts[item.id] else { return }
        struct Submission: Encodable { let op: String; let values: [String: Answer] }
        let op = operations[item.id] ?? UUID().uuidString.lowercased()
        operations[item.id] = op
        do {
            let payload = try JSONEncoder().encode(Submission(op:op,values:values))
            _ = try await client.data("requests/"+item.id+"/responses","POST",payload)
            drafts[item.id] = nil
            operations[item.id] = nil
        } catch { report(error) }
        await load(item.id)
        await loadRoom()
        await search(keepPages:true)
    }

    // Send all picked files independently and report each actual publication result.
    func upload(_ files: [URL]) async {
        guard let api = client else { return }
        var failures = [String?](repeating:nil,count:files.count)
        var completed = 0
        status = files.count == 1 ? "正在发送 "+files[0].lastPathComponent : "正在发送文件 0 / \(files.count)"
        await sendBatch(count:files.count,api:api) { [self] index in
            let file = files[index]
            do {
                try await api.send(file:file,name:file.lastPathComponent,op:UUID().uuidString.lowercased())
            } catch {
                guard !Task.isCancelled, self.client?.traffic === api.traffic else { return }
                report(error)
                failures[index] = file.lastPathComponent+" · "+self.error
            }
            guard self.client?.traffic === api.traffic else { return }
            completed += 1
            if files.count > 1 { status = "正在发送文件 \(completed) / \(files.count)" }
        }
        guard !Task.isCancelled, self.client?.traffic === api.traffic else { return }
        let errors = failures.compactMap { $0 }
        status = errors.joined(separator:"\n")
        let sent = files.count - errors.count
        roomNotice = errors.isEmpty ? "已发送 \(sent) 个文件" : "已发送 \(sent) 个，\(errors.count) 个未发送"
        await refresh(force:true)
    }

    // Registration is opt-in and only a successful server response commits the preference.
    func configurePush(_ token: Data?) async {
        guard let client else { return }
        do {
            var payload: [String: Any] = ["enabled":token != nil]
            if let token { payload["token"] = token.map { String(format:"%02x",$0) }.joined() }
            _ = try await client.data("notifications","PUT",JSONSerialization.data(withJSONObject:payload))
            pushEnabled = token != nil
            UserDefaults.standard.set(pushEnabled, forKey:"reminders")
        } catch { report(error) }
    }
}
