import Foundation
import Security

// The command accepts only the two LittleCase slots. Private values travel on stdin/stdout.
let args = CommandLine.arguments
guard args.count == 3, ["owner", "tool"].contains(args[2]) else { exit(2) }
var query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "org.littlecase.desktop",
    kSecAttrAccount as String: args[2],
    kSecAttrSynchronizable as String: false
]
if args[1] == "save" {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard !data.isEmpty else { exit(2) }
    let attrs = [kSecValueData as String: data]
    let status = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
    if status == errSecItemNotFound {
        query[kSecValueData as String] = data
        query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else { exit(1) }
    } else if status != errSecSuccess { exit(1) }
} else if args[1] == "read" {
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { exit(0) }
    guard status == errSecSuccess, let bytes = result as? Data else { exit(1) }
    FileHandle.standardOutput.write(bytes)
} else { exit(2) }
