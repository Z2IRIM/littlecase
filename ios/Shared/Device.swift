import Foundation
import Security

struct Connection: Codable {
    let origin: URL
    let device: Device
    let token: String

    // The app, widget and share extension use the same protected device binding.
    private static func lookup() throws -> [String: Any] {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "LittleCaseKeychainGroup") as? String,
              !group.isEmpty else { throw Message("共享钥匙串未配置") }
        return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "LittleCase",
                kSecAttrAccount as String: "device", kSecAttrAccessGroup as String: group,
                kSecAttrSynchronizable as String: false]
    }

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
