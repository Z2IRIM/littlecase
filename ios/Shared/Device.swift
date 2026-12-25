import Foundation
import Security

struct Connection: Codable {
    let origin: URL
    let device: Device
    let token: String

    // The app, widget and share extension use the same protected device binding.
    private static func lookup() throws -> [String: Any] {
#if LITTLECASE_RESIGN
        let group = try signingGroup()
#else
        guard let group = Bundle.main.object(forInfoDictionaryKey: "LittleCaseKeychainGroup") as? String,
              !group.isEmpty else { throw Message("共享钥匙串未配置") }
#endif
        return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "LittleCase",
                kSecAttrAccount as String: "device", kSecAttrAccessGroup as String: group,
                kSecAttrSynchronizable as String: false]
    }

#if LITTLECASE_RESIGN
    private static let groups = NSCache<NSString, NSString>()

    // A re-signer can change both the App ID prefix and bundle ID after compilation.
    private static func signingGroup() throws -> String {
        let here = Bundle.main.bundleURL
        let root = here.pathExtension == "appex" ? here.deletingLastPathComponent().deletingLastPathComponent() : here
        guard root.pathExtension == "app", let appID = Bundle(url:root)?.bundleIdentifier else {
            throw Message("无法确定主应用标识")
        }
        if let cached = groups.object(forKey:appID as NSString) { return cached as String }

        // Ask iOS for the signed default group using a disposable, non-secret item.
        let marker: [String:Any] = [kSecClass as String:kSecClassGenericPassword,
                                    kSecAttrService as String:"LittleCase.SigningCheck",
                                    kSecAttrAccount as String:UUID().uuidString,
                                    kSecAttrSynchronizable as String:false]
        var add = marker
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        add[kSecValueData as String] = Data([0])
        add[kSecReturnAttributes as String] = true
        var result: CFTypeRef?
        guard SecItemAdd(add as CFDictionary, &result) == errSecSuccess else {
            throw Message("无法读取签名后的钥匙串访问组")
        }
        defer { SecItemDelete(marker as CFDictionary) }
        guard let attrs = result as? [String:Any],
              let signed = attrs[kSecAttrAccessGroup as String] as? String,
              let separator = signed.firstIndex(of:"."), separator != signed.startIndex else {
            throw Message("签名未配置共享钥匙串")
        }
        // Restrict all real operations to the containing app's group, including in extensions.
        let unprefixed = signed == appID || signed == Bundle.main.bundleIdentifier
        let group = unprefixed ? appID : String(signed[...separator]) + appID
        groups.setObject(group as NSString, forKey:appID as NSString)
        return group
    }
#endif

    // A locked or inaccessible keychain never falls back to plaintext preferences.
    static func current() throws -> Connection {
        var query = try lookup()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { throw Message("请先在 LittleCase 中配对本机") }
        return try JSONDecoder().decode(Self.self, from: data)
    }

    // Restrict credentials to this device and exclude them from sync and backups.
    func persist() throws {
        var query = try Self.lookup()
        let value = try JSONEncoder().encode(self)
        let attrs = [kSecValueData as String: value, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly] as [String: Any]
        let result = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
        if result == errSecSuccess { return }
        guard result == errSecItemNotFound else { throw Message("无法更新设备凭据") }
        query.merge(attrs) { _, new in new }
        guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else { throw Message("无法保存设备凭据") }
    }

    // A late response from a previous pairing must not clear a replacement.
    func clear() {
        guard (try? Self.current().device.id) == device.id, let query = try? Self.lookup() else { return }
        SecItemDelete(query as CFDictionary)
    }
}
