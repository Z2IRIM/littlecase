import SwiftUI
import QuickLook
import UniformTypeIdentifiers
import ImageIO

struct PreviewSelection: Identifiable {
    let file: Attachment
    let id = UUID()
}

extension Attachment {
    static let pictureExtensions = ["jpg","jpeg","png","heic","heif","tiff","tif","webp","bmp","gif","avif"]
    var available: Bool {
        state == "ready" && id != nil && (expires ?? .infinity) > Date().timeIntervalSince1970*1000
    }
    var availability: String {
        if available { return size + " · " + ((name as NSString).pathExtension.uppercased().nonEmptyValue ?? "文件") }
        return state == "expired" || (state == "ready" && expires != nil) ? "已过期" : "原件缺失"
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
        if let existing = ImageSamples.shared.object(forKey:key) { thumbnail = existing; return }
        waiting = true
        defer { waiting = false }
        do {
            let url = try await api.save(file)
            defer { ImageSamples.release(url) }
            guard !Task.isCancelled, let image = await ImageSamples.sample(url,limit:640),
                  !Task.isCancelled, file.available, inbox.session?.id == api.device.device.id else { return }
            thumbnail = image
            ImageSamples.shared.setObject(image,forKey:key,cost:Int(image.size.width * image.size.height * 4))
        } catch {
            if !Task.isCancelled && (try? Connection.current()) == nil { inbox.report(error) }
        }
    }
}

// The preview sheet owns the downloaded URL for the full lifetime of Quick Look and sharing.
struct PreviewSheet: View {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.dismiss) private var dismiss
    let file: Attachment
    @State private var local: URL?
    @State private var picture: UIImage?
    @State private var text: String?
    @State private var failure = ""
    @State private var attempt = 0

    var body: some View {
        NavigationStack {
            VStack(spacing:8) {
                if let local {
                    if let picture {
                        ZoomImage(image:picture).background(.black)
                    } else if let text {
                        ScrollView {
                            SelectedText(text:text) { selection in Task { await inbox.sendSelection(selection) } }
                                .padding().frame(maxWidth:.infinity,alignment:.leading)
                        }
                    } else if supportsQuickLook(local) {
                        SystemPreview(url:local)
                    } else {
                        ContentUnavailableView("暂不能预览此格式",systemImage:"doc",
                                               description:Text("可以将文件存入“文件”或用其他应用打开。"))
                    }
                    ShareLink(item:local) { Label("保存到文件或分享",systemImage:"square.and.arrow.up") }
                        .frame(minHeight:44)
                } else if !failure.isEmpty {
                    ContentUnavailableView(failure,systemImage:"doc.badge.ellipsis")
                    Button("重新打开") { attempt += 1 }.frame(minHeight:44)
                } else {
                    Spacer()
                    ProgressView("正在打开 · "+file.size)
                    Spacer()
                }
                if let ms = file.expires {
                    Text("到期 "+Date(timeIntervalSince1970:ms/1000).formatted(date:.numeric,time:.standard))
                        .font(.caption).foregroundStyle(.secondary).padding(.bottom,5)
                }
            }
            .navigationTitle(file.name).navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.visible,for:.navigationBar)
            .toolbar { ToolbarItem(placement:.confirmationAction) { Button("完成") { dismiss() } } }
            .task(id:attempt) { await load() }
        }
        // The image canvas is black in either theme. Keep its title and controls legible.
        .preferredColorScheme(picture == nil ? nil : .dark)
        .onDisappear {
            if let local { ImageSamples.release(local) }
            local = nil
            picture = nil
            text = nil
        }
    }

    // Ask this OS about the downloaded item, using a safe set of document and media formats.
    private func supportsQuickLook(_ url: URL) -> Bool {
        let types = ["pdf","doc","docx","xls","xlsx","ppt","pptx","pages","numbers","key","rtf",
                     "csv","txt","md","json","mp3","aac","wav","m4a","mp4","mov","m4v"] + Attachment.pictureExtensions
        return types.contains(url.pathExtension.lowercased())
            && QLPreviewController.canPreview(url as NSURL)
    }

    // Keep potentially active text formats inert and skip unnecessary decoding of large files.
    private func load() async {
        failure = ""
        guard let api = inbox.client, file.available else { failure = "原件已过期或不可用"; return }
        do {
            let url = try await api.save(file)
            var retained = false
            defer { if !retained { ImageSamples.release(url) } }
            let ext = url.pathExtension.lowercased()
            let plain = ["txt","md","json","log","csv","tsv","xml","html","js","ts","css","py"]
            let sample = file.isPicture && ext != "gif" ? await ImageSamples.sample(url,limit:4096) : nil
            guard !Task.isCancelled, inbox.session?.id == api.device.device.id else { return }
            if (file.bytes ?? .max) <= 1_000_000, plain.contains(ext) {
                text = try? String(contentsOf:url,encoding:.utf8)
            }
            picture = sample
            local = url
            retained = true
        } catch {
            if !Task.isCancelled {
                failure = (error as? Message)?.errorDescription ?? "无法下载原件，请检查网络"
                if (try? Connection.current()) == nil { inbox.report(error) }
            }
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
    func updateUIViewController(_ controller:QLPreviewController,context:Context) {}
    final class Source: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(_ url: URL) { self.url = url }
        func numberOfPreviewItems(in controller:QLPreviewController) -> Int { 1 }
        func previewController(_ controller:QLPreviewController,previewItemAt index:Int) -> QLPreviewItem { url as NSURL }
    }
}

private struct ZoomImage: UIViewRepresentable {
    let image: UIImage
    // Let UIKit handle centered pinch zoom, panning and double-tap reset.
    func makeUIView(context:Context) -> Canvas { Canvas(image:image) }
    func updateUIView(_ view:Canvas,context:Context) {}
    final class Canvas: UIScrollView, UIScrollViewDelegate {
        let photo: UIImageView
        private var previousSize = CGSize.zero
        init(image:UIImage) {
            photo = UIImageView(image:image)
            super.init(frame:.zero)
            delegate = self
            addSubview(photo)
            let tap = UITapGestureRecognizer(target:self,action:#selector(toggle(_:)))
            tap.numberOfTapsRequired = 2
            addGestureRecognizer(tap)
        }
        required init?(coder:NSCoder) { nil }
        override func layoutSubviews() {
            super.layoutSubviews()
            guard previousSize != bounds.size, bounds.width > 0, bounds.height > 0, let image = photo.image else { return }
            previousSize = bounds.size
            let fit = min(bounds.width/image.size.width,bounds.height/image.size.height)
            minimumZoomScale = fit
            maximumZoomScale = max(4 * fit,1)
            zoomScale = fit
            scrollViewDidZoom(self)
        }
        func viewForZooming(in scrollView:UIScrollView) -> UIView? { photo }
        func scrollViewDidZoom(_ scrollView:UIScrollView) {
            photo.center = CGPoint(x:max(contentSize.width,bounds.width)/2,y:max(contentSize.height,bounds.height)/2)
        }
        @objc private func toggle(_ tap:UITapGestureRecognizer) {
            if zoomScale > minimumZoomScale * 1.01 { setZoomScale(minimumZoomScale,animated:true) }
            else {
                let p = tap.location(in:photo), scale = min(maximumZoomScale,minimumZoomScale * 2.5)
                let w = bounds.width/scale, h = bounds.height/scale
                zoom(to:CGRect(x:p.x-w/2,y:p.y-h/2,width:w,height:h),animated:true)
            }
        }
    }
}
