import Foundation
import Combine
import CryptoKit

// This object belongs to one paired Home. No update file or release notes survive disconnect.
@MainActor final class AppUpdates: ObservableObject {
    @Published private(set) var offer: UpdateRelease?
    @Published private(set) var verified: LocalOriginal?
    @Published private(set) var checking = false
    @Published private(set) var percent: Int?
    @Published private(set) var status = ""
    @Published private(set) var failure = ""
    @Published private(set) var badge = false
    private var operation: Task<Void,Never>?
    private var generation = 0
    private var storageKey = ""

    // Persist only a time and a badge, scoped to this connection and installed build.
    func foreground(_ inbox: Inbox, automatic: Bool, now: Date = Date()) {
        guard let device = inbox.client?.device.device.id, inbox.session?.id == device,
              let installed = AppVersion.installed else { return }
        let scope = SHA256.hash(data:Data((device + "/" + installed.title).utf8))
        storageKey = "lc.update." + Data(scope).base64EncodedString()
        let defaults = UserDefaults.standard
        badge = defaults.bool(forKey:storageKey + ".badge")
        let age = now.timeIntervalSince1970 - defaults.double(forKey:storageKey)
        guard automatic, (age < 0 || age >= 86400), !checking, percent == nil, verified == nil else { return }
        defaults.set(now.timeIntervalSince1970,forKey:storageKey)
        check(inbox)
    }

    // Manual checks bypass the daily limit. Errors stay in Settings and never replace chat feedback.
    func check(_ inbox: Inbox) {
        guard let api = inbox.client, !checking, percent == nil else { return }
        guard let installed = AppVersion.installed else { failure = "无法读取当前版本"; return }
        reset()
        checking = true
        let ticket = generation
        operation = Task { [weak self, weak inbox] in
            defer {
                if let self, self.generation == ticket { self.checking = false; self.operation = nil }
            }
            do {
                let item = try await UpdateRelease.latest(api)
                guard let self, self.generation == ticket, inbox?.client?.device.device.id == api.device.device.id else { return }
                let available = item.target > installed
                offer = available ? item : nil
                status = available ? "" : "已是最新版本"
                record(available)
            } catch {
                guard let self, self.generation == ticket, let inbox else { return }
                failed(error,inbox:inbox,api:api)
            }
        }
    }

    // Only an explicit action can start the IPA request. Ignore late progress after cancellation.
    func download(_ inbox: Inbox) {
        guard let api = inbox.client, let offer, offer.supported, percent == nil,
              !checking, verified == nil else { return }
        generation += 1
        let ticket = generation
        percent = 0
        failure = ""
        operation = Task { [weak self, weak inbox] in
            defer {
                if let self, self.generation == ticket { self.percent = nil; self.operation = nil }
            }
            do {
                let local = try await offer.download(api) { [weak self] count in
                    let value = Int(min(99,100 * count / offer.bytes))
                    Task { @MainActor in
                        guard let self, self.generation == ticket, let old = self.percent, value > old else { return }
                        self.percent = value
                    }
                }
                guard let self, self.generation == ticket, inbox?.client?.device.device.id == api.device.device.id else { return }
                verified = local
            } catch {
                guard let self, self.generation == ticket, let inbox else { return }
                failed(error,inbox:inbox,api:api)
            }
        }
    }

    // A cancelled download keeps the offer, so it can be requested again without another check.
    func cancelDownload() {
        guard percent != nil else { return }
        generation += 1
        operation?.cancel()
        operation = nil
        percent = nil
    }

    // The saved copy, if any, belongs to Files. Release the temporary IPA when leaving the panel.
    func closePanel() {
        cancelDownload()
        verified = nil
    }

    // Suppress the reminder until a later daily check. Manual inspection always remains available.
    func later() {
        reset()
        record(false)
    }

    // Invalidate all pending callbacks before another request or loss of this connection.
    func reset() {
        generation += 1
        operation?.cancel()
        operation = nil
        checking = false
        percent = nil
        verified = nil
        offer = nil
        failure = ""
        status = ""
    }

    // Never infer a successful installation from a share or file export.
    private func record(_ available: Bool) {
        badge = available
        guard !storageKey.isEmpty else { return }
        UserDefaults.standard.set(available,forKey:storageKey + ".badge")
        UserDefaults.standard.set(Date().timeIntervalSince1970,forKey:storageKey)
    }

    // Use the existing revocation path only if the current credential actually disappeared.
    private func failed(_ error: Error, inbox: Inbox, api: API) {
        guard !Task.isCancelled, inbox.client?.device.device.id == api.device.device.id else { return }
        if (try? Connection.current()) == nil { inbox.report(error); return }
        failure = (error as? Message)?.errorDescription ?? "无法获取更新，请检查网络后重试"
    }
}
