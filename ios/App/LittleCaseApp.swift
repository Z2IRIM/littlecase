import SwiftUI
import UserNotifications

@MainActor final class Delegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate, ObservableObject {
    @Published var destination: String?
    @Published var pushToken: Data?
    @Published var failed = false

    // Delegate registration happens before cold-start notification delivery.
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    // Keep token bytes local; the owner channel submits them to the paired instance.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        pushToken = token
    }

    // Surface a real registration failure separately from the inbox connection.
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        failed = true
    }

    // Foreground banners and Lock Screen previews use the same generic notification.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner,.list]
    }

    // The opaque identifier is a navigation hint only; access is checked again over HTTPS.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        if let id = response.notification.request.content.userInfo["item"] as? String, UUID(uuidString:id) != nil {
            await MainActor.run { destination = id }
        }
    }
}

@main struct LittleCaseApp: App {
    @UIApplicationDelegateAdaptor(Delegate.self) private var delegate
    @StateObject private var inbox = Inbox()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Group {
                if inbox.client != nil { Home() } else { PairDevice() }
            }
            .environmentObject(inbox)
            .onReceive(NotificationCenter.default.publisher(for:UIApplication.didReceiveMemoryWarningNotification)) { _ in
                inbox.cache.releaseMemory()
            }
            .task(id:phase) {
                guard phase == .active else { return }
                if inbox.pushEnabled { UIApplication.shared.registerForRemoteNotifications() }
                while !Task.isCancelled {
                    await inbox.refresh()
                    try? await Task.sleep(for:.seconds(5))
                }
            }
            .onOpenURL { url in
                if url.scheme == "littlecase", url.host == "item", UUID(uuidString:url.lastPathComponent) != nil {
                    delegate.destination = url.lastPathComponent
                }
            }
            .onChange(of:delegate.destination, initial:true) { _,id in
                if let id, inbox.client != nil { inbox.path = [id]; delegate.destination = nil }
            }
            .onChange(of:delegate.pushToken) { _,token in
                if let token { delegate.pushToken = nil; Task { await inbox.configurePush(token) } }
            }
            .onChange(of:delegate.failed) { _,failed in
                if failed { inbox.error = "未能注册 Apple 推送"; delegate.failed = false }
            }
        }
    }
}
