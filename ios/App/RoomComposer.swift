import SwiftUI
import PhotosUI
import CoreTransferable
import UniformTypeIdentifiers

// PhotosPicker lends a temporary URL. Keep our own private copy until transfer or cancellation.
private struct SelectedPhoto: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType:.image) { incoming in
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:false)
            let local = folder.appendingPathComponent(incoming.file.lastPathComponent)
            do {
                try FileManager.default.copyItem(at:incoming.file,to:local)
                return SelectedPhoto(url:local)
            } catch {
                try? FileManager.default.removeItem(at:folder)
                throw error
            }
        }
    }
}

struct RoomComposer: View {
    @EnvironmentObject private var inbox: Inbox
    var writing: FocusState<Bool>.Binding
    let sent: () -> Void
    @Binding var picking: Bool
    @Binding var choice: Choice?
    enum Choice { case photo, file }
    @State private var files = false
    @State private var photos = false
    @State private var selected: PhotosPickerItem?
    @State private var pending: [URL] = []
    @State private var photo: SelectedPhoto?
    @State private var sample: UIImage?
    @State private var busy = false
    @AppStorage("lc.accent") private var accent = "海松"

    private var ready: Bool { !inbox.text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty }
    var body: some View {
        VStack(spacing:6) {
            if !inbox.status.isEmpty {
                HStack {
                    if busy {
                        ProgressView()
                        Text(inbox.status).font(.caption).lineLimit(2)
                    } else {
                        ViewThatFits(in:.vertical) {
                            Text(inbox.status).fixedSize(horizontal:false,vertical:true)
                            ScrollView { Text(inbox.status).frame(maxWidth:.infinity,alignment:.leading) }
                        }.font(.caption).frame(maxHeight:96)
                        Button("关闭") { inbox.status = "" }.frame(minHeight:44)
                    }
                }.padding(10).background(.regularMaterial,in:RoundedRectangle(cornerRadius:16))
            }
            if !pending.isEmpty { attachments }
            HStack(alignment:.bottom,spacing:9) {
                Button { picking.toggle() } label: {
                    Image(systemName:"plus").rotationEffect(.degrees(picking ? 45 : 0))
                        .animation(.snappy,value:picking).font(.title3).frame(width:45,height:45)
                }.buttonStyle(.plain).roomGlass().disabled(busy || !pending.isEmpty)
                    .accessibilityLabel(picking ? "收起附件" : "添加附件")
                    .anchorPreference(key:AttachmentAnchor.self,value:.bounds) { $0 }
                HStack(alignment:.bottom,spacing:4) {
                    TextField("发消息",text:$inbox.text,axis:.vertical)
                        .focused(writing).lineLimit(1...5).padding(.vertical,11).padding(.leading,15)
                        .disabled(busy)
                        .onChange(of:inbox.text) { _,_ in inbox.textID = UUID().uuidString.lowercased() }
                    if ready {
                        Button { Task { await sendText() } } label: {
                            Image(systemName:"arrow.up").font(.headline.bold()).foregroundStyle(RoomStyle.onTint)
                                .frame(width:36,height:36).background(RoomStyle.tint(accent),in:Circle())
                                .frame(width:46,height:46)
                        }.disabled(busy).accessibilityLabel("发送文字")
                    }
                }.frame(minHeight:46).roomGlass()
            }
        }
        .onChange(of:choice) { _,_ in openPicker() }
        .fileImporter(isPresented:$files,allowedContentTypes:[.item],allowsMultipleSelection:true) { result in
            switch result {
            case .success(let list): pending = list
            case .failure(let error): inbox.report(error)
            }
        }
        .photosPicker(isPresented:$photos,selection:$selected,matching:.images,preferredItemEncoding:.current)
        .task(id:selected) {
            if let selected { await prepare(selected) }
        }
        .onDisappear { if !busy { discard() } }
    }

    // A selection closes the in-app window before the system picker is presented.
    private func openPicker() {
        guard let selection = choice else { return }
        choice = nil
        writing.wrappedValue = false
        if selection == .photo { photos = true }
        else { files = true }
    }

    private var attachments: some View {
        VStack(alignment:.leading,spacing:3) {
            HStack(spacing:10) {
                if let sample {
                    Image(uiImage:sample).resizable().scaledToFill().frame(width:44,height:44).clipShape(RoundedRectangle(cornerRadius:9))
                } else { Image(systemName:"doc") }
                Text(pending.count > 1 ? "\(pending.count) 个文件" : pending.first?.lastPathComponent ?? "")
                    .lineLimit(2).font(.subheadline)
                Spacer()
                Button("取消") { discard() }.frame(minHeight:44)
                Button("发送") { Task { await sendFiles() } }.bold().frame(minHeight:44)
            }.disabled(busy)
            if let rule = inbox.session?.policy {
                Text("原件保留 \(rule.hours) 小时 · 单件上限 \(rule.mb) MB").font(.caption).foregroundStyle(.secondary)
            }
        }.padding(12).background(.regularMaterial,in:RoundedRectangle(cornerRadius:21))
    }

    // Load a single user-selected representation, with no whole-library access.
    private func prepare(_ item:PhotosPickerItem) async {
        busy = true
        defer { busy = false; selected = nil }
        do {
            guard let media = try await item.loadTransferable(type:SelectedPhoto.self) else { throw Message("无法读取照片") }
            let image = await ImageSamples.sample(media.url,limit:140)
            guard !Task.isCancelled else { ImageSamples.release(media.url); return }
            photo = media
            sample = image
            pending = [media.url]
        } catch { if !Task.isCancelled { inbox.error = "无法读取所选照片，请重新选择" } }
    }

    // Picker documents remain owned by the user. Only remove our imported photo copy.
    private func discard() {
        if let photo { ImageSamples.release(photo.url) }
        photo = nil
        sample = nil
        pending = []
    }

    // Upload only after the send gesture. Keep a concurrent text draft untouched.
    private func sendFiles() async {
        guard !busy, !pending.isEmpty else { return }
        busy = true
        defer { busy = false; discard() }
        await inbox.upload(pending)
        sent()
    }

    // Reuse an operation ID until the exact draft is acknowledged or edited.
    private func sendText() async {
        guard !busy, ready, let api = inbox.client else { return }
        busy = true
        defer { busy = false }
        let op = inbox.textID
        do {
            try await api.send(inbox.text,op:op)
            guard api.device.device.id == inbox.client?.device.device.id else { return }
            if op == inbox.textID { inbox.text = "" }
            await inbox.refresh(force:true)
            sent()
        } catch { inbox.report(error) }
    }
}

// The plus button supplies a live anchor, including when the keyboard or a draft changes height.
struct AttachmentAnchor: PreferenceKey {
    static var defaultValue: Anchor<CGRect>? { nil }
    static func reduce(value:inout Anchor<CGRect>?,nextValue:()->Anchor<CGRect>?) {
        value = nextValue() ?? value
    }
}

struct AttachmentWindow: View {
    @Binding var picking: Bool
    @Binding var choice: RoomComposer.Choice?
    let anchor: Anchor<CGRect>

    var body: some View {
        GeometryReader { proxy in
            let key = proxy[anchor]
            ZStack(alignment:.topLeading) {
                Button { picking = false } label: {
                    Color.clear.contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityLabel("收起附件")
                HStack(spacing:4) {
                    option(.photo,"照片",symbol:"photo.fill.on.rectangle.fill",color:.teal)
                    option(.file,"文件",symbol:"folder.fill",color:.blue)
                }
                .padding(9)
                .background(.regularMaterial,in:RoundedRectangle(cornerRadius:25))
                .overlay { RoundedRectangle(cornerRadius:25).strokeBorder(Color.white.opacity(0.20)) }
                .shadow(color:.black.opacity(0.13),radius:16,y:6)
                .position(x:key.minX+98,y:max(52,key.minY-62))
            }
        }.accessibilityAction(.escape) { picking = false }
    }

    // Two independent native picker actions share the same non-resizing window.
    private func option(_ value:RoomComposer.Choice,_ label:String,symbol:String,color:Color) -> some View {
        Button {
            picking = false
            choice = value
        } label: {
            VStack(spacing:7) {
                Image(systemName:symbol).font(.system(size:32)).symbolRenderingMode(.hierarchical)
                    .foregroundStyle(color.gradient).frame(height:39)
                Text(label).font(.subheadline.weight(.medium))
            }.frame(width:87,height:82).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(label)
    }
}
