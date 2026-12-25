import SwiftUI
import QuickLook

// A single presentation owns the original through decoding, sharing and export.
struct FilePage: View {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.dismiss) private var dismiss
    @StateObject private var transfer = OriginalTransfer()
    @State private var attempt = 0
    @AppStorage("lc.appearance") private var mode = "跟随系统"
    @State private var info = false
    @State private var dimensions: String?
    @State private var exporting: LocalOriginal?
    @State private var content = FileContent.loading
    let selection: PreviewSelection
    @Binding var fullscreen: Bool
    @Binding var zoom: Double
    var insets = EdgeInsets()
    var hasStrip = false

    private var file: Attachment { selection.file }
    private var dark: Bool { file.isPicture || (content.cinema && !transfer.expired) }
    private var available: Bool { file.available && !transfer.expired && transfer.original != nil }

    var body: some View {
        Group {
            if file.isPicture {
                ZStack(alignment:.top) {
                    pageBody
                    header
                        .padding(.top,insets.top).padding(.horizontal,max(insets.leading,insets.trailing))
                        .background {
                            LinearGradient(colors:[.black.opacity(0.42),.clear],startPoint:.top,endPoint:.bottom)
                                .padding(.bottom,-30).allowsHitTesting(false)
                        }
                        .opacity(fullscreen ? 0 : 1).allowsHitTesting(!fullscreen).accessibilityHidden(fullscreen)
                }
            } else {
                VStack(spacing:0) {
                    header
                    pageBody
                }
            }
        }
        .background((dark ? Color.black : RoomStyle.adaptive(0xe9eef1,0x14191f)).ignoresSafeArea())
        .preferredColorScheme(dark ? .dark : (mode == "跟随系统" ? nil : (mode == "深色" ? .dark : .light)))
        .task(id:attempt) {
            await transfer.load(file,inbox:inbox)
            if let local = transfer.original, !Task.isCancelled {
                let result = await FileContent.read(local.url,file:file)
                guard !Task.isCancelled, !transfer.expired else { return }
                content = result
                if case .picture = result { return }
                fullscreen = false
            }
        }
        .task {
            await transfer.observeExpiry(file)
            if transfer.expired { fullscreen = false; content = .loading; exporting = nil }
        }
        .sheet(item:$exporting) { original in OriginalExporter(original:original,file:file) }
    }

    // Keep a checked thumbnail in place while the original is verified and decoded.
    private var pageBody: some View {
        Group {
            if transfer.expired || !transfer.failure.isEmpty {
                TransferStatus(transfer:transfer,file:file) { attempt += 1 }
            } else if let local = transfer.original, !loadingPhoto {
                preview(local.url)
            } else if file.isPicture, let image = inbox.cache.image(file) {
                Image(uiImage:image).resizable().scaledToFit()
                    .overlay(alignment:.bottomTrailing) {
                        if transfer.percent > 0 && transfer.percent < 100 {
                            ProgressView(value:Double(transfer.percent),total:100)
                                .progressViewStyle(.circular).padding(14)
                        }
                    }
            } else {
                TransferStatus(transfer:transfer,file:file) { attempt += 1 }
            }
        }.frame(maxWidth:.infinity,maxHeight:.infinity)
            .roomFeedback(inbox.roomNotice)
            .onChange(of:transfer.failure) { _,failure in if !failure.isEmpty { fullscreen = false } }
    }

    private var loadingPhoto:Bool {
        if case .loading = content { return file.isPicture }
        return false
    }

    private var header: some View {
        HStack(spacing:8) {
            Button { dismiss() } label: {
                Image(systemName:"xmark").frame(width:44,height:44)
            }.buttonStyle(RoomPress()).roomGlass().accessibilityLabel("关闭预览")
            Spacer(minLength:0)
            Button { info = true } label: {
                VStack(spacing:3) {
                    HStack(spacing:4) {
                        Text(file.name).font(.subheadline.bold()).truncationMode(.middle)
                        Image(systemName:"chevron.down").font(.caption2)
                    }
                    Text(inbox.speaker(selection.entry)+" · "+(file.isPicture
                         ? selection.entry.date.formatted(date:.omitted,time:.shortened) : file.size))
                        .font(.caption).foregroundStyle(.secondary).truncationMode(.middle)
                }.lineLimit(1).frame(minHeight:44)
            }.buttonStyle(.plain).accessibilityHint("查看文件信息")
            .popover(isPresented:$info,arrowEdge:.top) {
                metadata.presentationCompactAdaptation(.popover)
            }
            Spacer(minLength:0)
            if available, let original = transfer.original {
                HStack(spacing:0) {
                    if !content.unsupported {
                        let saved = inbox.exported.contains(file.id ?? "")
                        Button { export() } label: {
                            Image(systemName:saved ? "checkmark" : "arrow.down.to.line")
                                .frame(width:44,height:44)
                        }.accessibilityLabel(saved ? "再次下载" : "下载原件")
                        Divider().frame(height:19)
                    }
                    ShareLink(item:original.url) {
                        Image(systemName:"square.and.arrow.up").frame(width:44,height:44)
                    }.foregroundStyle(.primary).accessibilityLabel("分享原件")
                }.roomGlass()
            } else { Color.clear.frame(width:file.isPicture ? 89 : 44,height:44) }
        }.font(.body.weight(.medium)).padding(.horizontal,14).padding(.vertical,9)
    }

    private var metadata: some View {
        VStack(spacing:12) {
            HStack {
                Text(file.isPicture ? "照片信息" : "文件信息").font(.headline)
                Spacer()
                Button { info = false } label: { Image(systemName:"xmark").frame(width:44,height:44) }
                    .accessibilityLabel("关闭文件信息")
            }
            Divider()
            LabeledContent("文件名",value:file.name)
            LabeledContent("来源",value:inbox.speaker(selection.entry))
            if let dimensions { LabeledContent("分辨率",value:dimensions) }
            LabeledContent("收到时间",value:selection.entry.date.formatted(date:.numeric,time:.shortened))
            LabeledContent("大小",value:file.size)
            if let ms = file.expires {
                LabeledContent("保留至",value:Date(timeIntervalSince1970:ms/1000).formatted(date:.numeric,time:.standard))
            }
            if !available { Text(file.available ? "尚未取得原件" : file.availability).foregroundStyle(.secondary) }
        }.font(.subheadline).padding(18).frame(idealWidth:312)
            .task(id:transfer.original?.url) {
                guard file.isPicture, let local = transfer.original else { return }
                let value = await ImageSamples.dimensions(local.url)
                if !Task.isCancelled { dimensions = value }
            }
    }

    // Reuse the exact downloaded original, including when the renderer cannot open it.
    private func export() {
        guard available else { transfer.expired = true; return }
        exporting = transfer.original
    }

    // Keep every renderer read-only and use a common fallback for unavailable decoders.
    @ViewBuilder private func preview(_ url:URL) -> some View {
        switch content {
        case .loading: ProgressView("正在打开")
        case .picture(let image,let animated):
            PictureReader(image:image,animation:animated ? url : nil,fullscreen:$fullscreen,zoom:$zoom,
                          insets:insets,hasStrip:hasStrip)
        case .text(let text,let ext): TextReader(text:text,ext:ext)
        case .pdf(let document): PDFReader(document:document)
        case .office: SystemPreview(url:url)
        case .media(let asset,let video):
            MediaReader(asset:asset,video:video) { content = .unknown(true) }
        case .unknown(let codec):
            VStack(spacing:16) {
                FileBadge(file:file).scaleEffect(1.4).padding(.bottom,14)
                Text(codec ? "无法播放此文件" : "暂不支持预览").font(.title2.bold())
                Text(codec ? "当前设备无法解码，可用其他播放器打开。" : "可存入“文件”，用其他应用打开。")
                    .font(.subheadline).foregroundStyle(.secondary)
                Button("下载原件",systemImage:"arrow.down.to.line",action:export)
                    .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.large)
            }.multilineTextAlignment(.center).padding(20)
        }
    }
}

private struct SystemPreview: UIViewControllerRepresentable {
    let url: URL
    // Keep a strongly held data source, independent of the presenting list cell.
    func makeCoordinator() -> Source { Source(url) }
    func makeUIViewController(context:Context) -> QLPreviewController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        return controller
    }
    // The URL is immutable for the entire lifetime of this reader.
    func updateUIViewController(_ controller:QLPreviewController,context:Context) {}
    final class Source: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(_ url: URL) { self.url = url }
        func numberOfPreviewItems(in controller:QLPreviewController) -> Int { 1 }
        func previewController(_ controller:QLPreviewController,previewItemAt index:Int) -> QLPreviewItem { url as NSURL }
    }
}
