import SwiftUI

// History has its own paginated query. The room always presents the unfiltered timeline.
struct HistoryView: View {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Namespace private var tabsMotion
    @State private var filtering = false
    @FocusState private var editing: Bool
    private let tabs = [("", "全部"),("file","文件"),("text","剪贴板"),("agents","Agents")]

    var body: some View {
        VStack(alignment:.leading,spacing:0) {
            search
            categories
            if !inbox.error.isEmpty {
                Text(inbox.error).font(.caption).foregroundStyle(.red).padding(.horizontal,18)
            }
            ScrollView {
                LazyVStack(alignment:.leading,spacing:0) {
                    if inbox.session != nil && inbox.rows.isEmpty {
                        ContentUnavailableView("暂无匹配内容",systemImage:"magnifyingglass")
                    }
                    let rows = inbox.photoBatches.messages(inbox.rows)
                    ForEach(Array(rows.enumerated()),id:\.element.id) { index, message in
                        let entry = message.entry
                        if index == 0 || !Calendar.current.isDate(rows[index-1].entry.date,inSameDayAs:entry.date) {
                            Text(day(entry.date)).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                                .padding(.top,19).padding(.bottom,5)
                        }
                        historyRow(message)
                        Divider().opacity(0.5)
                    }
                    if inbox.next != nil {
                        Button("加载更多") { Task { await inbox.search(more:true) } }
                            .frame(maxWidth:.infinity,minHeight:52)
                    }
                }.padding(.horizontal,18)
            }
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await inbox.refresh(force:true) }
        }
        .roomBackground()
        .task(id:[inbox.query,inbox.category,inbox.source,inbox.type]) {
            try? await Task.sleep(for:.milliseconds(180))
            if !Task.isCancelled { await inbox.search() }
        }
    }

    private var search: some View {
        VStack(spacing:4) {
            HStack(spacing:9) {
                Image(systemName:"magnifyingglass").foregroundStyle(.secondary)
                TextField("搜索历史",text:$inbox.query).focused($editing).submitLabel(.search)
                Button { filtering.toggle(); editing = false } label: {
                    Image(systemName:filtering ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease")
                        .frame(width:44,height:44)
                }.accessibilityLabel("筛选")
            }.padding(.leading,14).background(Color.secondary.opacity(0.09),in:RoundedRectangle(cornerRadius:18))
            if filtering {
                HStack {
                    Picker("来源",selection:$inbox.source) {
                        Text("全部来源").tag("")
                        ForEach(inbox.sources,id:\.self) { Text($0).tag($0) }
                    }
                    Spacer()
                    Picker("类型",selection:$inbox.type) {
                        Text("全部类型").tag("")
                        ForEach(Entry.types.keys.sorted(),id:\.self) { k in Text(Entry.types[k] ?? k).tag(k) }
                    }
                }
            }
            if !inbox.query.isEmpty || !inbox.source.isEmpty || !inbox.type.isEmpty {
                HStack {
                    Text("\(inbox.total) 条结果").foregroundStyle(.secondary)
                    Spacer()
                    Button("清除条件") { inbox.query = ""; inbox.source = ""; inbox.type = "" }.frame(minHeight:40)
                }.font(.caption)
            }
        }.padding(.horizontal,18)
            .animation(reduced ? nil : .snappy(duration:0.22),value:filtering)
    }

    private var categories: some View {
        HStack(spacing:0) {
            ForEach(tabs.indices,id:\.self) { i in
                let active = tabs[i].0 == inbox.category
                Button { editing = false; inbox.category = tabs[i].0 } label: {
                    Text(tabs[i].1).font(.subheadline.weight(active ? .bold : .regular)).lineLimit(1)
                        .foregroundStyle(active ? Color.accentColor : Color.secondary)
                        .frame(minHeight:44)
                        .overlay(alignment:.bottom) {
                            if active {
                                Capsule().fill(Color.accentColor).frame(height:3)
                                    .matchedGeometryEffect(id:"selection",in:tabsMotion)
                            }
                        }
                        .frame(maxWidth:.infinity).contentShape(Rectangle())
                }.buttonStyle(RoomPress())
            }
        }.padding(.horizontal,13).padding(.top,5)
            .animation(reduced ? nil : .snappy(duration:0.22),value:inbox.category)
    }

    // Keep the file metadata route available even for quickly previewed entries.
    private func historyRow(_ message:TimelineMessage) -> some View {
        HStack(spacing:5) {
            historyContent(message)
            if message.photos.count > 1 {
                Menu {
                    ForEach(message.photos) { item in
                        if let file = item.file, file.available {
                            Button(file.name) { inbox.download = PreviewSelection(file:file,entry:item) }
                        }
                    }
                } label: {
                    Image(systemName:"arrow.down.to.line").frame(width:44,height:44)
                }.accessibilityLabel("选择要下载的照片")
            } else if let file = message.entry.file { DownloadButton(file:file,entry:message.entry) }
        }
    }

    // Keep preview and direct export as separate, non-overlapping actions.
    private func historyContent(_ message:TimelineMessage) -> some View {
        let entry = message.entry
        let multiple = message.photos.count > 1
        return Button {
            if let file = entry.file {
                inbox.preview = PreviewSelection(file:file,entry:entry,photos:message.photos)
            } else { inbox.showDetail(entry) }
        } label: {
            HStack(spacing:12) {
                if let file = entry.file {
                    if file.isPicture && file.available { PictureSample(file:file,compact:true) }
                    else { FileBadge(file:file) }
                } else {
                    Image(systemName:entry.symbol).foregroundStyle(Color.accentColor)
                        .frame(width:46,height:46).background(Color.accentColor.opacity(0.10),in:RoundedRectangle(cornerRadius:13))
                }
                VStack(alignment:.leading,spacing:5) {
                    Text(multiple ? "\(message.photos.count) 张照片" : entry.title)
                        .font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
                    Text(multiple ? inbox.speaker(entry) : subtitle(entry))
                        .font(.caption).foregroundStyle(RoomStyle.caption).lineLimit(2)
                }
                Spacer(minLength:2)
                Text(entry.date,style:.time).font(.caption2).foregroundStyle(RoomStyle.caption)
            }.frame(minHeight:72).contentShape(Rectangle())
        }.buttonStyle(RoomPress())
        .contextMenu {
            if multiple {
                ForEach(message.photos) { item in
                    Button(item.title) { inbox.showDetail(item) }
                }
            } else { Button("查看详情") { inbox.showDetail(entry) } }
        }
    }

    // Preserve delivery status on structured messages and the original file's expiration.
    private func subtitle(_ row:Entry) -> String {
        if let file = row.file { return inbox.speaker(row)+" · "+(file.available ? file.size : file.availability) }
        let status = ["submitted":" · 已提交","received":" · 已送达","cancelled":" · 已撤销"][row.status ?? ""] ?? ""
        return inbox.speaker(row)+" · "+row.kind+status
    }

    // Group entries by the user's local calendar, including year boundaries.
    private func day(_ date:Date) -> String {
        if Calendar.current.isDateInToday(date) { return "今天" }
        if Calendar.current.isDateInYesterday(date) { return "昨天" }
        return date.formatted(date:.abbreviated,time:.omitted)
    }
}
