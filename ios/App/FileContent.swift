import SwiftUI
import PDFKit
import QuickLook
import AVFoundation

enum FileContent {
    case loading, picture(UIImage,Bool), text(String,String), pdf(PDFDocument), office, media(AVURLAsset,Bool), unknown(Bool)

    var cinema: Bool {
        switch self {
        case .picture, .media(_,true): return true
        default: return false
        }
    }
    var unsupported: Bool {
        if case .unknown = self { return true }
        return false
    }

    // Use native decoders for a checked local file. Never execute a text or web attachment.
    static func read(_ url:URL,file:Attachment) async -> FileContent {
        let ext = url.pathExtension.lowercased()
        let plain = ["txt","md","json","log","csv","tsv","xml","html","js","ts","css","py"]
        if plain.contains(ext), (file.bytes ?? .max) <= 1_000_000,
           let text = try? String(contentsOf:url,encoding:.utf8) {
            return .text(text,ext)
        }
        if file.isPicture, let image = await ImageSamples.sample(url,limit:4096) {
            return .picture(image,ext == "gif")
        }
        if ext == "pdf", let document = PDFDocument(url:url), !document.isLocked, document.pageCount > 0 {
            return .pdf(document)
        }
        let video = ["mp4","mov","m4v"].contains(ext)
        if video || ["mp3","aac","wav","m4a"].contains(ext) {
            // Local media must not instruct AVFoundation to fetch other files or remote streams.
            let asset = AVURLAsset(url:url,options:[AVURLAssetReferenceRestrictionsKey:AVAssetReferenceRestrictions.forbidAll.rawValue])
            guard (try? await asset.load(.isPlayable)) == true else { return .unknown(true) }
            return .media(asset,video)
        }
        let documents = ["pdf","doc","docx","xls","xlsx","ppt","pptx","pages","numbers","key","rtf","csv","txt","md","json"]
        if (documents + Attachment.pictureExtensions).contains(ext),
           await MainActor.run(body:{ QLPreviewController.canPreview(url as NSURL) }) {
            return .office
        }
        return .unknown(false)
    }
}
