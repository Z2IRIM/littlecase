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
    @State private var picking = false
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
                Button { writing.wrappedValue = false; picking = true } label: {
                    Image(systemName:"plus").font(.title3).frame(width:45,height:45)
                }.buttonStyle(.plain).roomGlass().disabled(busy || !pending.isEmpty)
                    .accessibilityLabel("添加附件")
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
                    } else {
                        Button { photos = true } label: {
                            Image(systemName:"photo").font(.title3).frame(width:46,height:46)
                        }.buttonStyle(.plain).disabled(busy || !pending.isEmpty).accessibilityLabel("选择照片")
                    }
                }.frame(minHeight:46).roomGlass()
            }
        }
        .confirmationDialog("添加附件",isPresented:$picking,titleVisibility:.visible) {
            Button("照片") { photos = true }
            Button("文件") { files = true }
            Button("取消",role:.cancel) {}
        } message: {
            if let rule = inbox.session?.policy { Text("原件保留 \(rule.hours) 小时 · 单件上限 \(rule.mb) MB") }
        }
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
