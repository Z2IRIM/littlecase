import SwiftUI
import Charts
import QuickLook

struct EntryDetail: View {
    @EnvironmentObject var inbox: Inbox
    let id: String
    @State private var submitting = false
    @State private var copied = false

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:16) {
                if let entry = inbox.selected, entry.id == id {
                    HStack {
                        Label(inbox.speaker(entry),systemImage:entry.symbol)
                        if let task = entry.task { Text("/ "+task) }
                        Text(entry.date,style:.time)
                        Spacer()
                        Text(entry.kind).foregroundStyle(Color.accentColor)
                    }.font(.caption)
                    if entry.type != "text" || entry.text == nil {
                        Text(entry.title).font(.title2.bold()).textSelection(.enabled)
                    }
                    if let text = entry.text {
                        SelectedText(text:text) { selection in
                            Task { await inbox.sendSelection(selection) }
                        }
                        if entry.type == "text" {
                            Button(copied ? "已复制" : "复制") {
                                UIPasteboard.general.string = text
                                copied = true
                            }.buttonStyle(.borderedProminent)
                        }
                    }
                    if let graph = entry.chart { GraphView(graph:graph) }
                    if let file = entry.file { FileRow(file:file,entry:entry) }
                    if let fields = entry.fields { interaction(entry,fields) }
                    if entry.type == "report" {
                        Text("已验证").bold()
                        Text(entry.verified?.joined(separator:"\n").nonempty ?? "未提供")
                        Text("未验证").bold()
                        Text(entry.unverified?.joined(separator:"\n").nonempty ?? "未提供")
                    }
                    if let files = entry.attachments {
                        ForEach(files.indices,id:\.self) { index in FileRow(file:files[index],entry:entry) }
                    }
                } else if inbox.error.isEmpty { ProgressView() }
                if !inbox.error.isEmpty { Text(inbox.error).foregroundStyle(.red) }
            }.frame(maxWidth:.infinity,alignment:.leading).padding(18)
        }
        .navigationBarTitleDisplayMode(.inline)
        .roomBackground()
        .task(id:id) { await inbox.openDetail(id) }
        .refreshable { await inbox.load(id) }
    }

    // Answer fields are keyed by both request and field, so leaving the view preserves drafts.
    private func value(_ field: Field) -> Binding<String> {
        Binding(get:{inbox.drafts[id]?[field.id]?.string ?? ""},
                set:{inbox.drafts[id,default:[:]][field.id] = .single($0)})
    }

    // Keep a multi-select draft free of duplicates.
    private func checked(_ field: Field, _ option: String) -> Binding<Bool> {
        Binding(get:{inbox.drafts[id]?[field.id]?.values.contains(option) ?? false},
                set:{ selected in
            var choices = inbox.drafts[id]?[field.id]?.values ?? []
            choices.removeAll { $0 == option }
            if selected { choices.append(option) }
            inbox.drafts[id,default:[:]][field.id] = .many(choices)
        })
    }

    // Render only structured controls. An acknowledgement never implies task execution.
    @ViewBuilder private func interaction(_ item: Entry, _ fields: [Field]) -> some View {
        if item.status == "cancelled" { Text("请求已撤销") }
        else if let result = item.result {
            Text(item.status == "received" ? "已送达" : (item.type == "form" ? "已提交，待送达" : "已回复，待送达")).bold()
            ForEach(fields) { f in Text(f.label+"　"+(result[f.id]?.string ?? "—")) }
        } else {
            ForEach(fields) { field in
                Text(field.label+(field.required ? " *" : "")).bold()
                if field.type == "text" {
                    TextField(field.label,text:value(field),axis:.vertical).textFieldStyle(.roundedBorder)
                } else if field.type == "single" {
                    ForEach(field.options ?? [],id:\.self) { option in
                        Button { value(field).wrappedValue = option } label: {
                            Label(option,systemImage:value(field).wrappedValue == option ? "checkmark.circle.fill":"circle")
                                .frame(maxWidth:.infinity,alignment:.leading)
                        }.buttonStyle(.bordered)
                    }
                } else if field.type == "multi" {
                    ForEach(field.options ?? [],id:\.self) { option in Toggle(option,isOn:checked(field,option)) }
                }
            }
            HStack {
                Text("发回 "+item.source).font(.caption)
                Spacer()
                Button(item.type == "form" ? "提交配置" : "发送回答") {
                    submitting = true
                    Task { await inbox.submit(item); submitting = false }
                }.buttonStyle(.borderedProminent).disabled(submitting)
            }
        }
    }
}

private extension String {
    var nonempty: String? { isEmpty ? nil : self }
}

struct GraphView: View {
    let graph: Graph
    @State private var style: String

    init(graph: Graph) {
        self.graph = graph
        _style = State(initialValue:graph.style)
    }

    struct Point: Identifiable {
        let id: String
        let name: String
        let label: String
        let segment: String
        let value: Double
    }

    // Split lines where measurements are absent instead of interpolating across gaps.
    private var points: [Point] {
        var output: [Point] = []
        for (k,series) in graph.series.enumerated() {
            var segment = 0
            for (i,label) in graph.labels.enumerated() where series.values.indices.contains(i) {
                guard let v = series.values[i] else { segment += 1; continue }
                output.append(Point(id:"\(k)-\(i)",name:series.name,label:label,segment:"\(k)-\(segment)",value:v))
            }
        }
        return output
    }

    var body: some View {
        VStack(alignment:.leading,spacing:10) {
            Text(graph.title+"（"+graph.unit+"）").font(.headline)
            Picker("视图",selection:$style) {
                Text("折线图").tag("line"); Text("柱状图").tag("bar"); Text("表格").tag("table")
            }.pickerStyle(.segmented)
            Text(graph.range).font(.caption)
            if style == "table" {
                ScrollView(.horizontal) {
                    Grid(alignment:.leading,horizontalSpacing:18) {
                        GridRow {
                            Text("项目")
                            ForEach(graph.series.indices,id:\.self) { k in Text(graph.series[k].name) }
                        }.bold()
                        ForEach(graph.labels.indices,id:\.self) { i in
                            GridRow {
                                Text(graph.labels[i])
                                ForEach(graph.series.indices,id:\.self) { k in
                                    let v = graph.series[k].values
                                    Text(v.indices.contains(i) ? (v[i]?.formatted() ?? "—") : "—")
                                }
                            }
                        }
                    }.font(.caption)
                }
            } else {
                Chart(points) { p in
                    if style == "bar" {
                        BarMark(x:.value("项目",p.label),y:.value(graph.unit,p.value))
                            .position(by:.value("系列",p.name)).foregroundStyle(by:.value("系列",p.name))
                    } else {
                        LineMark(x:.value("项目",p.label),y:.value(graph.unit,p.value),series:.value("区段",p.segment))
                            .foregroundStyle(by:.value("系列",p.name)).symbol(by:.value("系列",p.name))
                    }
                }.frame(height:190)
            }
        }.padding(12).background(Color(uiColor:.secondarySystemBackground),in:RoundedRectangle(cornerRadius:12))
    }
}

struct FileRow: View {
    @EnvironmentObject var inbox: Inbox
    let file: Attachment
    let entry: Entry

    var body: some View {
        HStack(spacing:6) {
            attachment
            DownloadButton(file:file,entry:entry)
        }.padding(12).background(RoomStyle.tile,in:RoundedRectangle(cornerRadius:18))
    }

    private var attachment: some View {
        Button {
            inbox.preview = PreviewSelection(file:file,entry:entry)
        } label: {
            VStack(alignment:.leading,spacing:9) {
                if file.isPicture && file.available { PictureSample(file:file,compact:false) }
                HStack {
                    FileBadge(file:file)
                    VStack(alignment:.leading,spacing:4) {
                        Text(file.name).bold().lineLimit(3)
                        Text(file.availability).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                }
                if let ms = file.expires {
                    Text("到期 "+Date(timeIntervalSince1970:ms/1000).formatted(date:.numeric,time:.standard))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .contentShape(Rectangle())
        }.buttonStyle(.plain).disabled(!file.available)
    }
}
