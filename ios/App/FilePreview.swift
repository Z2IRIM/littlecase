import SwiftUI
import QuickLook
import UniformTypeIdentifiers
import ImageIO

extension Attachment {
    static let pictureExtensions = ["jpg","jpeg","png","heic","heif","tiff","tif","webp","bmp","gif","avif"]
    var available: Bool {
        state == "ready" && id != nil && (expires ?? .infinity) > Date().timeIntervalSince1970*1000
    }
    var missing: Bool { !available && state != "expired" && !(state == "ready" && expires != nil) }
    var availability: String {
        if available { return size + " · " + ((name as NSString).pathExtension.uppercased().nonEmptyValue ?? "文件") }
        return missing ? "原件缺失" : "已过期"
    }
    var isPicture: Bool {
        if mime?.hasPrefix("image/") == true { return true }
        return Self.pictureExtensions.contains((name as NSString).pathExtension.lowercased())
    }
}

private extension String {
    var nonEmptyValue: String? { isEmpty ? nil : self }
}

// Keep only downsampled, memory-limited thumbnails. Originals never enter the image cache.
enum ImageSamples {
    static let shared: NSCache<NSString,UIImage> = {
        let cache = NSCache<NSString,UIImage>()
        cache.totalCostLimit = 24 * 1024 * 1024
        cache.countLimit = 60
        return cache
    }()

    // Parse the actual bytes, respecting EXIF orientation and a fixed maximum pixel dimension.
    static func sample(_ url: URL, limit: Int) async -> UIImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL,[kCGImageSourceShouldCache:false] as CFDictionary) else { return nil }
        let options: [CFString:Any] = [kCGImageSourceCreateThumbnailFromImageAlways:true,
            kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:limit,
            kCGImageSourceShouldCacheImmediately:true]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary) else { return nil }
        return UIImage(cgImage:cg)
    }

    // Safely remove only the per-download folder allocated by API.save.
    static func release(_ url: URL) {
        let dir = url.deletingLastPathComponent()
        guard UUID(uuidString:dir.lastPathComponent) != nil,
              dir.deletingLastPathComponent().standardizedFileURL == FileManager.default.temporaryDirectory.standardizedFileURL else { return }
        try? FileManager.default.removeItem(at:dir)
    }
}

struct PictureSample: View {
    @EnvironmentObject private var inbox: Inbox
    let file: Attachment
    let compact: Bool
    var willResize: (() -> Void)? = nil
    @State private var thumbnail: UIImage?
    @State private var waiting = false
    private var limit: CGFloat { compact ? 46 : 232 }

    var body: some View {
        Group {
            if let thumbnail, file.available {
                if compact {
                    Image(uiImage:thumbnail).resizable().scaledToFill().frame(width:46,height:46).clipped()
                } else {
                    Image(uiImage:thumbnail).resizable().scaledToFit().frame(maxWidth:limit,maxHeight:272)
                }
            } else if compact { FileBadge(file:file) }
            else {
                HStack(spacing:12) {
                    if waiting { ProgressView() } else { Image(systemName:"photo") }
                    VStack(alignment:.leading,spacing:4) {
                        Text(file.name).lineLimit(1).font(.subheadline)
                        Text(file.availability).font(.caption).foregroundStyle(.secondary)
                    }
                }.padding(14).frame(maxWidth:limit,alignment:.leading).background(RoomStyle.tile)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius:compact ? 12 : 18))
        .accessibilityLabel(file.name).task(id:file.id) { await load() }
    }

    // Only visible small images are loaded automatically. A tap always uses the original endpoint.
    private func load() async {
        thumbnail = nil
        guard let api = inbox.client, let id = file.id, file.available,
              let bytes = file.bytes, bytes > 0, bytes <= 6_000_000 else { return }
        let key = (api.device.device.id+"/"+id) as NSString
        if let existing = ImageSamples.shared.object(forKey:key) { willResize?(); thumbnail = existing; return }
        waiting = true
        defer { waiting = false }
        do {
            let url = try await api.save(file)
            defer { ImageSamples.release(url) }
            guard !Task.isCancelled, let image = await ImageSamples.sample(url,limit:640),
                  !Task.isCancelled, file.available, inbox.session?.id == api.device.device.id else { return }
            willResize?()
            thumbnail = image
            ImageSamples.shared.setObject(image,forKey:key,cost:Int(image.size.width * image.size.height * 4))
        } catch {
            if !Task.isCancelled && (try? Connection.current()) == nil { inbox.report(error) }
        }
    }
}

// A single presentation owns the original through decoding, sharing and export.
struct PreviewSheet: View {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.dismiss) private var dismiss
    @StateObject private var transfer = OriginalTransfer()
    @State private var attempt = 0
    @AppStorage("lc.appearance") private var mode = "跟随系统"
    @State private var info = false
    @State private var fullscreen = false
    @State private var exporting: LocalOriginal?
    @State private var content = FileContent.loading
    let selection: PreviewSelection

    private var file: Attachment { selection.file }
    private var dark: Bool { content.cinema && !transfer.expired }
    private var available: Bool { file.available && !transfer.expired && transfer.original != nil }

    var body: some View {
        VStack(spacing:0) {
            header.opacity(fullscreen ? 0 : 1).allowsHitTesting(!fullscreen).accessibilityHidden(fullscreen)
            Group {
                if transfer.expired || transfer.original == nil {
                    TransferStatus(transfer:transfer,file:file) { attempt += 1 }
                } else if let local = transfer.original {
                    preview(local.url)
                }
            }.frame(maxWidth:.infinity,maxHeight:.infinity)
                .roomFeedback(inbox.roomNotice)
        }
        .background((dark ? Color.black : RoomStyle.adaptive(0xe9eef1,0x14191f)).ignoresSafeArea())
        .preferredColorScheme(dark ? .dark : (mode == "跟随系统" ? nil : (mode == "深色" ? .dark : .light)))
        .statusBarHidden(fullscreen)
        .task(id:attempt) {
            await transfer.load(file,inbox:inbox)
            if let local = transfer.original {
                let result = await FileContent.read(local.url,file:file)
                guard !Task.isCancelled, !transfer.expired else { return }
                content = result
            }
        }
        .task {
            await transfer.observeExpiry(file)
            if transfer.expired { fullscreen = false; content = .loading }
        }
        .sheet(item:$exporting) { original in OriginalExporter(original:original,file:file) }
    }

    private var header: some View {
        HStack(spacing:8) {
            Button { dismiss() } label: {
                Image(systemName:"xmark").frame(width:44,height:44)
            }.buttonStyle(.plain).roomGlass().accessibilityLabel("关闭预览")
            Spacer(minLength:0)
            Button { info = true } label: {
                VStack(spacing:3) {
                    HStack(spacing:4) {
                        Text(file.name).font(.subheadline.bold()).truncationMode(.middle)
                        Image(systemName:"chevron.down").font(.caption2)
                    }
                    Text(inbox.speaker(selection.entry)+" · "+file.size)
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
            } else { Color.clear.frame(width:44,height:44) }
        }.font(.body.weight(.medium)).padding(.horizontal,14).padding(.vertical,9)
    }

    private var metadata: some View {
        VStack(spacing:12) {
            HStack {
                Text("文件信息").font(.headline)
                Spacer()
                Button { info = false } label: { Image(systemName:"xmark").frame(width:44,height:44) }
                    .accessibilityLabel("关闭文件信息")
            }
            Divider()
            LabeledContent("文件名",value:file.name)
            LabeledContent("来源",value:inbox.speaker(selection.entry))
            LabeledContent("收到时间",value:selection.entry.date.formatted(date:.numeric,time:.shortened))
            LabeledContent("大小",value:file.size)
            if let ms = file.expires {
                LabeledContent("保留至",value:Date(timeIntervalSince1970:ms/1000).formatted(date:.numeric,time:.standard))
            }
            if !available { Text(file.available ? "尚未取得原件" : file.availability).foregroundStyle(.secondary) }
        }.font(.subheadline).padding(18).frame(idealWidth:312)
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
            PictureReader(image:image,animation: animated ? url : nil,fullscreen:$fullscreen)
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
