import SwiftUI
import WidgetKit

struct Recent: TimelineEntry {
    let date: Date
    let rows: [Entry]
    let message: String
}

struct RecentProvider: TimelineProvider {
    // Previews do not expose the owner's private items.
    func placeholder(in context: Context) -> Recent {
        Recent(date:Date(),rows:[],message:"打开收件箱")
    }

    // Query only when the widget is actually displayed, never in the gallery.
    func getSnapshot(in context: Context, completion: @escaping (Recent) -> Void) {
        if context.isPreview { completion(placeholder(in:context)) }
        else { Task { completion(await latest()) } }
    }

    // Request an update and also expire the view locally if the network goes away.
    func getTimeline(in context: Context, completion: @escaping (Timeline<Recent>) -> Void) {
        Task {
            let now = await latest()
            let stale = Recent(date:now.date.addingTimeInterval(1800),rows:[],message:"请打开收件箱刷新")
            completion(Timeline(entries:[now,stale],policy:.after(now.date.addingTimeInterval(900))))
        }
    }

    // No persistent content cache. Failed checks always return an empty widget.
    private func latest() async -> Recent {
        do {
            let api = API(device:try Connection.current())
            let page = try await api.page([:])
            return Recent(date:Date(),rows:Array(page.items.prefix(3)),message:"暂无内容")
        } catch { return Recent(date:Date(),rows:[],message:"打开收件箱检查连接") }
    }
}

struct RecentView: View {
    let entry: Recent
    @Environment(\.widgetFamily) var family

    var body: some View {
        VStack(alignment:.leading,spacing:8) {
            Label("LittleCase",systemImage:"tray.fill").font(.headline)
            if entry.rows.isEmpty {
                Text(entry.message).font(.caption)
            } else if family == .systemSmall, let first = entry.rows.first {
                row(first).widgetURL(link(first))
            } else {
                ForEach(entry.rows) { item in
                    if let url = link(item) { Link(destination:url) { row(item) } }
                }
            }
        }.frame(maxWidth:.infinity,alignment:.leading)
            .containerBackground(.fill.tertiary,for:.widget)
    }

    // Use only the opaque item id in the link. The app retrieves the latest state.
    private func link(_ item: Entry) -> URL? { URL(string:"littlecase://item/"+item.id) }

    // Hide sensitive content on surfaces where the OS requests redaction.
    private func row(_ item: Entry) -> some View {
        HStack {
            Text(item.title).lineLimit(1)
            Spacer()
            Text(status(item)).foregroundStyle(.secondary).lineLimit(1)
        }.font(.caption).privacySensitive()
    }

    // A file can reach expiry between two network refreshes.
    private func status(_ item: Entry) -> String {
        if let expiration = item.file?.expires, expiration <= entry.date.timeIntervalSince1970*1000 { return "已过期" }
        return ["submitted":"已提交","received":"已送达","cancelled":"已撤销","open":"未提交"][item.status ?? ""] ?? item.kind
    }
}

@main struct RecentWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind:"LittleCaseRecent",provider:RecentProvider()) { entry in RecentView(entry:entry) }
            .configurationDisplayName("LittleCase").description("最近条目和处理状态")
            .supportedFamilies([.systemSmall,.systemMedium])
    }
}
