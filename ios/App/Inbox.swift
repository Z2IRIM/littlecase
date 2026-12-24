import SwiftUI
import WidgetKit
import UserNotifications

@MainActor final class Inbox: ObservableObject {
    @Published var client: API?
    @Published var session: Snapshot?
    @Published var rows: [Entry] = []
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
        client?.device.clear()
        client = nil
        session = nil
        rows = []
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
            session = info
            if force || revision != info.revision || !error.isEmpty {
                error = ""
                await search(keepPages:true)
                if let id = path.last { await load(id) }
                if error.isEmpty && !Task.isCancelled { revision = info.revision }
                WidgetCenter.shared.reloadAllTimelines()
            }
        } catch { report(error) }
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
                let page = try await client.page(search)
                guard !Task.isCancelled, serial == generation else { return }
                result.append(contentsOf: page.items)
                next = page.next
                anchor = page.anchor
                sources = page.sources
                total = page.total
                if let next { search["before"] = next; search["anchor"] = anchor }
            } while next != nil && result.count < needed
            rows = result
        } catch { if serial == generation { report(error) } }
    }

    // Fetch current details even after a widget or an old notification is tapped.
    func load(_ id: String) async {
        guard let client else { return }
        opened += 1
        let serial = opened
        if selected?.id != id { selected = nil }
        do {
            let item = try await client.entry(id)
            guard serial == opened, path.last == id else { return }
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
        await search(keepPages:true)
    }

    // Send all picked files independently and report each actual publication result.
    func upload(_ files: [URL]) async {
        guard let client else { return }
        var outcomes: [String] = []
        for file in files {
            guard !Task.isCancelled, self.client != nil else { return }
            status = "正在发送 "+file.lastPathComponent
            do {
                try await client.send(file:file,name:file.lastPathComponent,op:UUID().uuidString.lowercased())
                outcomes.append(file.lastPathComponent+" · 已发送")
            } catch {
                report(error)
                outcomes.append(file.lastPathComponent+" · 未发送")
            }
        }
        status = outcomes.joined(separator:"\n")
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
