import SwiftUI

struct RoomView: View {
    @EnvironmentObject private var inbox: Inbox
    @State private var devices = false
    @State private var nearBottom = true
    @State private var unseen = false
    @State private var fetching = false
    @State private var jump = 0
    @FocusState private var writing: Bool

    var body: some View {
        VStack(spacing:0) {
            HStack {
                Text("room").font(.system(size:36,weight:.bold)).tracking(-1.4)
                Spacer()
                Button { devices = true } label: {
                    HStack(spacing:6) {
                        Circle().fill(inbox.error.isEmpty && inbox.session != nil ? Color.mint : Color.orange)
                            .frame(width:7,height:7)
                        Text("\(inbox.session?.devices.count ?? 0) 台设备")
                        Image(systemName:"chevron.right").font(.caption2)
                    }.foregroundStyle(RoomStyle.caption).font(.subheadline).frame(minHeight:44)
                }.buttonStyle(.plain).accessibilityLabel("已配对设备")
                    .accessibilityValue("\(inbox.session?.devices.count ?? 0) 台")
            }.padding(.horizontal,21).padding(.top,7)
            if !inbox.error.isEmpty {
                HStack {
                    Text(inbox.error).foregroundStyle(.red)
                    Spacer()
                    Button("刷新") { Task { await inbox.refresh(force:true) } }
                }.font(.caption).padding(.horizontal,18)
            }
            thread
        }
        .roomBackground()
        .sheet(isPresented:$devices) { DeviceSettings(startInviting:false) }
    }

    private var thread: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(spacing:0) {
                    if inbox.earlier != nil {
                        Button(fetching ? "正在加载…" : "更早的消息") {
                            let top = inbox.room.first?.id
                            fetching = true
                            Task {
                                await inbox.loadRoom(more:true)
                                fetching = false
                                if let top { reader.scrollTo(top,anchor:.top) }
                            }
                        }.disabled(fetching).font(.footnote).frame(minHeight:44)
                    }
                    let current = inbox.room
                    ForEach(Array(current.enumerated()),id:\.element.id) { index, item in
                        let previous = index > 0 ? current[index-1] : nil
                        RoomMessage(entry:item,previous:previous)
                            .id(item.id)
                    }
                    Color.clear.frame(height:12).id("latest")
                        .onAppear { nearBottom = true; unseen = false }
                        .onDisappear { nearBottom = false }
                }.padding(.horizontal,16)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await inbox.refresh(force:true) }
            .overlay {
                if inbox.room.isEmpty {
                    if inbox.session == nil && inbox.error.isEmpty { ProgressView() }
                    else {
                        Text("给你的设备发一条消息").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
            .safeAreaInset(edge:.bottom,spacing:0) {
                VStack(spacing:6) {
                    if unseen {
                        Button { jump += 1 } label: {
                            Label("新消息",systemImage:"arrow.down").font(.footnote.bold()).padding(10)
                        }.roomGlass()
                    }
                    RoomComposer(writing:$writing) { jump += 1 }
                }.padding(.horizontal,15).padding(.bottom,8)
            }
            .onChange(of:inbox.room.last?.id,initial:true) { old,id in
                guard id != nil else { return }
                if old == nil || nearBottom { reader.scrollTo("latest",anchor:.bottom) }
                else { unseen = true }
            }
            .onChange(of:jump) { _,_ in
                unseen = false
                withAnimation(.snappy) { reader.scrollTo("latest",anchor:.bottom) }
            }
            .onChange(of:writing) { _,active in if active && nearBottom { jump += 1 } }
        }
    }
}

private struct RoomMessage: View {
    @EnvironmentObject private var inbox: Inbox
    @AppStorage("lc.avatars") var avatars = true
    @AppStorage("lc.size") var fontSize = 15
    @AppStorage("lc.accent") var accent = "海松"
    let entry: Entry
    let previous: Entry?

    private var mine: Bool { inbox.authoredHere(entry) }
    private var agent: Bool { entry.category == "agents" }
    private var grouped: Bool {
        guard let previous,entry.deviceId != nil,previous.deviceId == entry.deviceId,
              (previous.category == "agents") == agent, previous.source == entry.source else { return false }
        return Calendar.current.isDate(previous.date,equalTo:entry.date,toGranularity:.minute)
    }

    var body: some View {
        VStack(spacing:0) {
            if previous.map({ !Calendar.current.isDate($0.date,inSameDayAs:entry.date) }) ?? true {
                Text(Calendar.current.isDateInToday(entry.date) ? "今天" : entry.date.formatted(.dateTime.month().day().year()))
                    .font(.caption).foregroundStyle(RoomStyle.caption).padding(.top,16)
            }
            HStack(alignment:.top,spacing:9) {
                if mine { Spacer(minLength:44) }
                else if avatars {
                    DeviceAvatar(source:entry.source,agent:agent).opacity(grouped ? 0 : 1)
                }
                VStack(alignment:mine ? .trailing : .leading,spacing:6) {
                    if !mine && !grouped {
                        HStack(spacing:7) {
                            Text(inbox.speaker(entry)).fontWeight(.medium)
                            Text(entry.date,style:.time)
                        }.font(.caption).foregroundStyle(RoomStyle.caption)
                    }
                    Button { open() } label: { content }
                        .buttonStyle(.plain)
                        .contextMenu {
                            Button { inbox.path = [entry.id] } label: { Label("查看详情",systemImage:"info.circle") }
                            if entry.type == "text" {
                                Button { Task { await copyMessage() } } label: { Label("复制全文",systemImage:"doc.on.doc") }
                            }
                        }
                    if mine { Text(entry.date,style:.time).font(.caption2).foregroundStyle(RoomStyle.caption) }
                }
                if !mine { Spacer(minLength:11) }
            }.padding(.top,grouped ? 6 : 17)
        }
    }

    @ViewBuilder private var content: some View {
        if let file = entry.file {
            if file.isPicture && file.available {
                PictureSample(file:file,compact:false)
            } else {
                HStack(spacing:10) {
                    FileBadge(file:file)
                    VStack(alignment:.leading,spacing:4) {
                        Text(file.name).font(.subheadline.weight(.semibold)).lineLimit(2)
                        Text(file.availability).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer(minLength:0)
                    Image(systemName:"chevron.right").font(.caption2).foregroundStyle(.secondary)
                }.frame(maxWidth:220).padding(13).background(RoomStyle.tile,in:bubble)
            }
        } else {
            VStack(alignment:.leading,spacing:5) {
                if agent { Label(entry.kind,systemImage:entry.symbol).font(.caption.bold()).foregroundStyle(.secondary) }
                Text(entry.type == "text" ? (entry.summary ?? entry.title) : entry.title)
                    .font(.system(size:CGFloat(fontSize))).lineSpacing(3).multilineTextAlignment(.leading)
                if entry.type == "text", (entry.summary?.unicodeScalars.count ?? 0) >= 120 {
                    Text("查看全文").font(.caption)
                }
                if agent, let note = entry.summary { Text(note).font(.footnote).lineLimit(3).foregroundStyle(.secondary) }
            }
            .padding(.vertical,11).padding(.horizontal,15)
            .foregroundStyle(mine ? RoomStyle.onTint : Color.primary)
            .background(mine ? RoomStyle.tint(accent) : RoomStyle.tile,in:bubble)
        }
    }

    private var bubble: some Shape {
        UnevenRoundedRectangle(topLeadingRadius:mine ? 19 : 6,bottomLeadingRadius:19,
                               bottomTrailingRadius:mine ? 6 : 19,topTrailingRadius:19)
    }

    // Open an available attachment immediately. Expired entries retain their metadata.
    private func open() {
        if let file = entry.file, file.available { inbox.preview = PreviewSelection(file:file) }
        else { inbox.path = [entry.id] }
    }

    // The query provides only a short summary, so copy the full authorized message.
    private func copyMessage() async {
        guard let api = inbox.client else { return }
        do {
            let full = try await api.entry(entry.id)
            guard inbox.session?.id == api.device.device.id, let text = full.text else { return }
            UIPasteboard.general.string = text
            inbox.roomNotice = "已复制"
        } catch { inbox.report(error) }
    }
}
