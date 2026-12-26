import SwiftUI
import ImageIO

extension Attachment {
    static let pictureExtensions = ["jpg","jpeg","png","heic","heif","tiff","tif","webp","bmp","gif","avif"]
    var available: Bool {
        state == "ready" && id != nil && (expires ?? .infinity) > Date().timeIntervalSince1970*1000
    }
    var canSampleOriginal: Bool { isPicture && (bytes ?? 0) > 0 && (bytes ?? .max) <= 6_000_000 }
    var autoSample: Bool { isPicture && (thumbnail == true || canSampleOriginal) }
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

enum ImageSamples {
    // Read the original resolution without expanding the bitmap or reporting the display sample's size.
    static func dimensions(_ url:URL) async -> String? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL,nil),
              let props = CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any],
              let width = props[kCGImagePropertyPixelWidth] as? Int,
              let height = props[kCGImagePropertyPixelHeight] as? Int else { return nil }
        let orientation = props[kCGImagePropertyOrientation] as? Int ?? 1
        return (5...8).contains(orientation) ? "\(height) × \(width)" : "\(width) × \(height)"
    }

    // Parse the actual bytes, respecting EXIF orientation and a fixed maximum pixel dimension.
    static func sample(_ url: URL, limit: Int) async -> UIImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL,[kCGImageSourceShouldCache:false] as CFDictionary) else { return nil }
        return sample(source,limit:limit)
    }

    // Restore only preview pixels from authenticated cache bytes, without a plaintext file.
    static func sample(_ data:Data, limit:Int) async -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData,[kCGImageSourceShouldCache:false] as CFDictionary) else { return nil }
        return sample(source,limit:limit)
    }

    // Use identical orientation and downsampling for both sources.
    private static func sample(_ source:CGImageSource, limit:Int) -> UIImage? {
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

// Size the visible pixels first. Both the thumbnail and the stack include their corners inside the cap.
enum PhotoLayout {
    static let height: CGFloat = 220
    static let width: CGFloat = 218

    // Fit the whole single image and anchor its real edge, regardless of aspect ratio.
    static func fit(_ size:CGSize) -> CGSize {
        let ratio = min(width/max(1,size.width),height/max(1,size.height))
        return CGSize(width:size.width*ratio,height:size.height*ratio)
    }

    // Reserve room for the stepped right edge of the second and third cards.
    static func stackWidth(_ count:Int) -> CGFloat {
        return height * (count == 2 ? 257 : 270) / 320
    }
}

struct PictureSample: View {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.accessibilityReduceMotion) private var reduced
    let file: Attachment
    var compact = false
    var mine = false
    var tile: CGSize? = nil
    var preload = true
    @State private var loaded: UIImage?
    @State private var waiting = false
    @State private var expired = false

    private var thumbnail: UIImage? {
        guard file.available, !expired, !inbox.cache.missing(file) else { return nil }
        return loaded ?? inbox.cache.image(file)
    }

    var body: some View {
        Group {
            if let bounds = tile ?? (compact ? CGSize(width:46,height:46) : nil) {
                cropped(bounds)
            } else {
                single
            }
        }
        .accessibilityLabel(file.name)
        .onReceive(inbox.cache.imageChanged) { id in
            guard id == file.id else { return }
            loaded = inbox.cache.image(file)
            waiting = inbox.cache.downloading(file)
        }
        .task(id:file) { await load() }
        .task(id:file.expires) {
            await file.waitForExpiry()
            if !Task.isCancelled, !file.available { expired = true; loaded = nil }
        }
        .onDisappear { loaded = nil }
    }

    @ViewBuilder private var single: some View {
        let image = thumbnail
        let fit = image.map { PhotoLayout.fit($0.size) }
        let height = inbox.cache.reservedHeight(for:file,fit:fit)
        Group {
            if let image, let fit {
                Image(uiImage:image).resizable().scaledToFit()
                    .frame(width:fit.width,height:fit.height)
                    .clipShape(RoundedRectangle(cornerRadius:min(18,fit.width/5,fit.height/5)))
            } else {
                HStack(spacing:10) {
                    if waiting { ProgressView() } else { Image(systemName:"photo") }
                    VStack(alignment:.leading,spacing:4) {
                        Text(file.name).lineLimit(1).truncationMode(.middle).font(.subheadline)
                        Text(inbox.cache.missing(file) && file.available ? "原件不可用" : file.availability)
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }.padding(12).frame(width:PhotoLayout.width,height:height)
                    .background(RoomStyle.tile,in:RoundedRectangle(cornerRadius:18))
            }
        }
        .frame(height:height,alignment:mine ? .bottomTrailing : .bottomLeading)
    }

    // The filmstrip and fanned cards crop only their covers. Opening them always uses the entire original.
    private func cropped(_ size:CGSize) -> some View {
        ZStack {
            RoomStyle.tile
            if let image = thumbnail {
                Image(uiImage:image).resizable().scaledToFill()
            } else if compact { FileBadge(file:file) }
            else if waiting { ProgressView() }
            else { Image(systemName:"photo").foregroundStyle(.secondary) }
        }
        .frame(width:size.width,height:size.height)
        .clipShape(RoundedRectangle(cornerRadius:compact ? 12 : 7))
    }

    // Join pending validation even if another visible row has already restored a sample.
    private func load() async {
        loaded = inbox.cache.image(file)
        expired = !file.available
        guard preload, file.autoSample, let api = inbox.client else { return }
        waiting = inbox.cache.downloading(file)
        defer { waiting = false }
        do {
            let image = try await inbox.cache.thumbnail(file,api:api)
            guard !Task.isCancelled, file.available, inbox.client?.traffic === api.traffic else { return }
            if loaded !== image {
                withAnimation(reduced ? nil : .easeOut(duration:0.16)) { loaded = image }
            }
        } catch {
            if !Task.isCancelled, inbox.client?.device.device.id == api.device.device.id,
               (try? Connection.current()) == nil { inbox.report(error) }
        }
    }
}

struct PhotoStack: View {
    let photos: [Entry]
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let height = PhotoLayout.height
        let width = PhotoLayout.stackWidth(photos.count)
        ZStack(alignment:.topLeading) {
            ForEach(Array(photos.prefix(3).indices.reversed()),id:\.self) { index in
                if let file = photos[index].file {
                    let h = height * (1 - CGFloat(index) * 0.1)
                    let w = h * 0.75
                    let x = CGFloat([240,257,269][index]) * height / 320 - w
                    let y = CGFloat([0,19,39][index]) * height / 320
                    PictureSample(file:file,tile:CGSize(width:w,height:h))
                        .id(file.id)
                        .brightness(-Double(index)*0.075)
                        .overlay {
                            RoundedRectangle(cornerRadius:7)
                                .strokeBorder(scheme == .dark ? .white.opacity(0.3) : .black.opacity(0.16),lineWidth:0.7)
                        }
                        .shadow(color:.black.opacity(0.16),radius:3,x:1,y:1)
                        .rotationEffect(.degrees([0,1.8,3.45][index]),anchor:.topTrailing)
                        .offset(x:x,y:y)
                }
            }
        }
        .frame(width:width,height:height,alignment:.topLeading)
        .contentShape(Rectangle())
        .accessibilityElement(children:.ignore).accessibilityLabel("\(photos.count) 张照片")
    }
}
