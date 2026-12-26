import SwiftUI

struct PreviewSelection: Identifiable {
    let id = UUID()
    let file: Attachment
    let entry: Entry
    var photos: [Entry] = []
}

// Retain the checked local original until both the reader and any Files picker release it.
final class LocalOriginal: Identifiable {
    let url: URL
    init(_ url:URL) { self.url = url }
    deinit { ImageSamples.release(url) }
}

@MainActor final class OriginalTransfer: ObservableObject {
    @Published var original: LocalOriginal?
    @Published var failure = ""
    @Published var percent = 0
    @Published var expired = false

    // Ignore late callbacks from a cancelled transfer and stale responses after re-pairing.
    func load(_ file:Attachment, inbox:Inbox) async {
        failure = ""
        percent = 0
        guard let api = inbox.client, file.available else { expired = true; return }
        let total = Double(file.bytes ?? 0)
        do {
            let local = try await inbox.cache.original(file,api:api) { [weak self] bytes in
                guard total > 0 else { return }
                let value = Int(min(99,100 * Double(bytes) / total))
                Task { @MainActor in
                    if let self, self.failure.isEmpty, value > self.percent { self.percent = value }
                }
            }
            try Task.checkCancellation()
            guard file.available, !expired, inbox.client?.device.device.id == api.device.device.id else {
                expired = true
                return
            }
            percent = 100
            original = local
        } catch {
            guard !Task.isCancelled else { return }
            if (try? Connection.current()) == nil { inbox.report(error) }
            failure = (error as? Message)?.errorDescription ?? "网络连接中断，请检查后重试"
            expired = !file.available || error is OriginalUnavailable
        }
    }

    // Recheck availability on expiry even if the server's next revision has not arrived.
    func observeExpiry(_ file:Attachment) async {
        await file.waitForExpiry()
        guard !Task.isCancelled, !file.available else { return }
        expired = true
        original = nil
    }
}

extension Attachment {
    // Sleep in bounded intervals to support long retention policies and cancellation.
    func waitForExpiry() async {
        guard let expires else { return }
        while !Task.isCancelled {
            let remaining = expires/1000 - Date().timeIntervalSince1970
            guard remaining.isFinite, remaining > 0 else { return }
            do { try await Task.sleep(for:.seconds(min(remaining,86_400))) }
            catch { return }
        }
    }
}

struct DownloadButton: View {
    @EnvironmentObject private var inbox: Inbox
    let file: Attachment
    let entry: Entry
    var mine = false
    @State private var expired = false

    var body: some View {
        if file.available && !expired {
            let saved = inbox.exported.contains(file.id ?? "")
            Button {
                if file.available { inbox.download = PreviewSelection(file:file,entry:entry) }
                else { expired = true }
            } label: {
                Image(systemName:saved ? "checkmark" : "arrow.down.to.line")
                    .font(.system(size:16,weight:.medium))
                    .frame(width:34,height:34).background(.foreground.opacity(0.09),in:Circle())
                    .foregroundStyle(mine ? RoomStyle.onTint : Color.accentColor)
                    .frame(width:44,height:44).contentShape(Rectangle())
            }
            .buttonStyle(RoomPress())
            .accessibilityLabel((saved ? "再次下载，" : "下载原件，")+file.name)
            .task(id:file.expires) {
                await file.waitForExpiry()
                if !Task.isCancelled { expired = !file.available }
            }
        }
    }
}

struct TransferStatus: View {
    @EnvironmentObject private var inbox: Inbox
    @ObservedObject var transfer: OriginalTransfer
    let file: Attachment
    let retry: () -> Void

    var body: some View {
        VStack(spacing:13) {
            FileBadge(file:file)
            if transfer.expired {
                let missing = file.missing
                Text(missing ? "找不到原件" : "原件已过期或不可用").font(.headline)
                Text(missing ? "请从来源设备重新发送。" : "已保留文件信息，无法再预览或下载原件。")
                    .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                if let ms = file.expires, !missing {
                    Text("到期 "+Date(timeIntervalSince1970:ms/1000).formatted(date:.numeric,time:.shortened))
                        .font(.caption).foregroundStyle(.secondary)
                }
            } else {
                Text(file.name).font(.headline).lineLimit(2).truncationMode(.middle)
                progress
            }
        }.padding(.horizontal,24)
    }

    @ViewBuilder private var progress: some View {
        if !transfer.failure.isEmpty {
            Text(transfer.failure).font(.subheadline).foregroundStyle(.secondary)
            Button("重新下载",systemImage:"arrow.clockwise",action:retry).buttonStyle(.borderedProminent)
        } else {
            HStack {
                Text("正在下载 · "+file.size)
                Spacer()
                if let traffic = inbox.client?.traffic {
                    RateButton(traffic:traffic)
                }
                // Reserve the full percentage width so progress never displaces the meter.
                Text("100%").hidden().overlay(alignment:.trailing) {
                    Text("\(transfer.percent)%")
                }.monospacedDigit().fixedSize()
            }.font(.subheadline).foregroundStyle(.secondary)
            ProgressView(value:Double(transfer.percent),total:100).accessibilityLabel("下载进度")
        }
    }
}

struct DirectDownload: View {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.dismiss) private var dismiss
    @StateObject private var transfer = OriginalTransfer()
    @State private var attempt = 0
    @State private var exporting: LocalOriginal?
    let file: Attachment

    var body: some View {
        VStack(spacing:4) {
            HStack {
                Text("下载原件").font(.headline)
                Spacer()
                Button { dismiss() } label: { Image(systemName:"xmark").frame(width:44,height:44) }
                    .foregroundStyle(.primary).accessibilityLabel("取消下载")
            }.padding(.horizontal,20)
            TransferStatus(transfer:transfer,file:file) { attempt += 1 }
            Spacer(minLength:8)
        }
        .padding(.top,12)
        .task(id:attempt) {
            await transfer.load(file,inbox:inbox)
            if !Task.isCancelled && file.available { exporting = transfer.original }
        }
        .task { await transfer.observeExpiry(file) }
        .sheet(item:$exporting,onDismiss:{ dismiss() }) { local in
            OriginalExporter(original:local,file:file)
        }
    }
}

// The system handles local folders, iCloud, third-party providers and name collisions.
struct OriginalExporter: UIViewControllerRepresentable {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.dismiss) private var dismiss
    let original: LocalOriginal
    let file: Attachment?
    var onSaved: (() -> Void)? = nil

    // Record only successful user-initiated copies, without retaining the destination URL.
    func makeCoordinator() -> ExportResult {
        let device = inbox.client?.device.device.id
        return ExportResult { saved in
            if saved, let device, device == inbox.client?.device.device.id {
                if let id = file?.id {
                    inbox.exported.insert(id)
                    inbox.roomNotice = "已存储到“文件”"
                }
                onSaved?()
            }
            dismiss()
        }
    }

    // The original remains private and is never moved out of its temporary directory.
    func makeUIViewController(context:Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forExporting:[original.url],asCopy:true)
        picker.delegate = context.coordinator
        return picker
    }

    // Keep the picker stable when the inbox refreshes.
    func updateUIViewController(_ picker:UIDocumentPickerViewController,context:Context) {}

    @MainActor final class ExportResult: NSObject, UIDocumentPickerDelegate {
        let finish: (Bool) -> Void
        init(_ finish:@escaping (Bool) -> Void) { self.finish = finish }

        // An empty result never marks an item as downloaded.
        func documentPicker(_ controller:UIDocumentPickerViewController,didPickDocumentsAt urls:[URL]) {
            finish(!urls.isEmpty)
        }

        // Cancellation leaves the previous reading and download state intact.
        func documentPickerWasCancelled(_ controller:UIDocumentPickerViewController) { finish(false) }
    }
}
