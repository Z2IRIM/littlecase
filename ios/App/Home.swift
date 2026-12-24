import SwiftUI
import UniformTypeIdentifiers

struct Home: View {
    @EnvironmentObject var inbox: Inbox
    @State private var filtering = false
    @State private var importing = false
    @State private var sheet: Screen?
    @FocusState private var editing: Bool
    private let tabs = [("", "全部"), ("file","文件"), ("text","剪贴板"), ("agents","Agents")]

    private enum Screen: String, Identifiable {
        case compose, settings
        var id: String { rawValue }
    }

    var body: some View {
        NavigationStack(path:$inbox.path) {
            ScrollView {
                LazyVStack(spacing:4) {
                    drop
                    filters
                    if let info = inbox.session, info.policy.hours > 0, inbox.rows.isEmpty {
                        ContentUnavailableView("暂无匹配内容", systemImage:"tray")
                    }
                    ForEach(inbox.rows) { row in
                        Button { inbox.path = [row.id] } label: {
                            HStack(spacing:12) {
                                Image(systemName:row.symbol).foregroundStyle(Color.accentColor)
                                    .frame(width:36,height:36).background(Color.accentColor.opacity(0.1), in:RoundedRectangle(cornerRadius:10))
                                VStack(alignment:.leading,spacing:5) {
                                    HStack {
                                        Text(row.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                                        Spacer()
                                        Text(row.date,style:.time).font(.caption).foregroundStyle(.secondary)
                                    }
                                    Text(subtitle(row)).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                                }
                            }.padding(.horizontal,8).frame(minHeight:64)
                        }.buttonStyle(.plain)
                    }
                    if inbox.next != nil { Button("加载更多") { Task { await inbox.search(more:true) } }.padding() }
                }.padding(.horizontal,14)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Color(uiColor:.systemGroupedBackground))
            .navigationTitle("收件箱")
            .toolbar {
                ToolbarItem(placement:.principal) { Label("LittleCase",systemImage:"tray.fill").font(.headline) }
                ToolbarItem(placement:.topBarTrailing) {
                    Button { sheet = .settings } label: { Label("文件和设备设置",systemImage:"slider.horizontal.3") }
                }
            }
            .refreshable { await inbox.refresh(force:true) }
            .navigationDestination(for:String.self) { id in EntryDetail(id:id) }
        }
        .task(id:[inbox.query,inbox.category,inbox.source,inbox.type]) {
            try? await Task.sleep(for:.milliseconds(180))
            if !Task.isCancelled { await inbox.search() }
        }
        .sheet(item:$sheet) { screen in
            if screen == .compose { Composer() } else { SettingsView() }
        }
        .fileImporter(isPresented:$importing,allowedContentTypes:[.item],allowsMultipleSelection:true) { result in
            switch result {
            case .success(let urls): Task { await inbox.upload(urls) }
            case .failure(let error): inbox.report(error)
            }
        }
    }

    // Present the file's own availability, independent of the currently active rule.
    private func subtitle(_ row: Entry) -> String {
        if let file = row.file { return row.source+" · "+(file.state == "ready" ? file.size : "文件不可用") }
        let status = ["submitted":" · 已提交","received":" · 已送达","cancelled":" · 已撤销"][row.status ?? ""] ?? ""
        return row.source+" · "+row.kind+status
    }

    private var drop: some View {
        VStack(spacing:9) {
            HStack {
                Button { importing = true } label: { Label("发文件",systemImage:"square.and.arrow.up").frame(maxWidth:.infinity,minHeight:32) }
                    .buttonStyle(.borderedProminent)
                Button { sheet = .compose } label: { Label("发文字",systemImage:"text.cursor").frame(maxWidth:.infinity,minHeight:32) }
                    .buttonStyle(.bordered)
            }
            if let policy = inbox.session?.policy {
                Text("保留 \(policy.hours) 小时 · 单件上限 \(policy.mb) MB").font(.caption).foregroundStyle(.secondary)
            }
            if !inbox.status.isEmpty { Text(inbox.status).font(.caption) }
            if !inbox.error.isEmpty { Text(inbox.error).font(.caption).foregroundStyle(.red) }
        }.padding(12).background(Color(uiColor:.secondarySystemGroupedBackground),in:RoundedRectangle(cornerRadius:14))
    }

    private var filters: some View {
        VStack(spacing:7) {
            HStack {
                Image(systemName:"magnifyingglass").foregroundStyle(.secondary)
                TextField("搜索收件箱",text:$inbox.query).focused($editing).submitLabel(.search)
                Button { filtering.toggle() } label: { Label("筛选",systemImage:"line.3.horizontal.decrease") }
            }.padding(.horizontal,10).frame(minHeight:44)
                .background(Color(uiColor:.secondarySystemGroupedBackground),in:RoundedRectangle(cornerRadius:10))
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
            HStack(spacing:0) {
                ForEach(tabs.indices,id:\.self) { i in
                    let active = tabs[i].0 == inbox.category
                    Button { editing = false; inbox.category = tabs[i].0 } label: {
                        Text(tabs[i].1).font(.subheadline.weight(active ? .bold : .regular)).lineLimit(1)
                            .foregroundStyle(active ? Color.accentColor : Color.secondary)
                            .frame(minHeight:44)
                            .overlay(alignment:.bottom) { if active { Capsule().fill(Color.accentColor).frame(height:3) } }
                            .frame(maxWidth:.infinity).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
            }
            if !inbox.query.isEmpty || !inbox.source.isEmpty || !inbox.type.isEmpty {
                HStack {
                    Text("\(inbox.total) 条结果").foregroundStyle(.secondary)
                    Spacer()
                    Button("清除条件") { inbox.query = ""; inbox.source = ""; inbox.type = "" }
                }.font(.caption)
            }
        }.padding(.top,10)
    }
}

struct Composer: View {
    @EnvironmentObject var inbox: Inbox
    @Environment(\.dismiss) var dismiss
    @State private var busy = false
    var body: some View {
        NavigationStack {
            VStack {
                TextEditor(text:$inbox.text).padding(12).disabled(busy)
                    .onChange(of:inbox.text) { _,_ in inbox.textID = UUID().uuidString.lowercased() }
                Text(inbox.error).foregroundStyle(.red)
            }
            .navigationTitle("发文字").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement:.confirmationAction) {
                    Button("发送") { Task { await submit() } }.disabled(busy || inbox.text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }

    // Preserve failed drafts and display success only after receiving a server receipt.
    private func submit() async {
        guard let api = inbox.client else { return }
        busy = true
        defer { busy = false }
        do {
            try await api.send(inbox.text,op:inbox.textID)
            inbox.text = ""
            dismiss()
            await inbox.refresh(force:true)
        } catch { inbox.report(error) }
    }
}
