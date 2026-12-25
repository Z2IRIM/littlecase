import Foundation
import CryptoKit

// Compare numeric components, including a rebuilt IPA with the same marketing version.
struct AppVersion: Comparable {
    let version: String
    let build: Int
    private let parts: [Int]

    // Reject ambiguous component strings before they can become filenames.
    init?(_ version: String, build: Int) {
        guard let parts = Self.components(version), parts.count == 3,
              (1...999_999_999).contains(build) else { return nil }
        self.version = version
        self.build = build
        self.parts = parts
    }

    // Preserve an exact canonical spelling for both version and minimum OS.
    static func components(_ value: String) -> [Int]? {
        let fields = value.split(separator:".", omittingEmptySubsequences:false)
        guard (2...3).contains(fields.count) else { return nil }
        var numbers: [Int] = []
        for field in fields {
            guard field.count <= 9, let n = Int(field), n >= 0, String(n) == field else { return nil }
            numbers.append(n)
        }
        return numbers
    }

    // A higher build never turns a lower marketing version into an upgrade.
    static func < (lhs: Self, rhs: Self) -> Bool {
        lhs.parts == rhs.parts ? lhs.build < rhs.build : lhs.parts.lexicographicallyPrecedes(rhs.parts)
    }

    static let installed: AppVersion? = {
        let info = Bundle.main.infoDictionary
        guard let version = info?["CFBundleShortVersionString"] as? String,
              let raw = info?["CFBundleVersion"] as? String, let build = Int(raw) else { return nil }
        return AppVersion(version,build:build)
    }()

    var title: String { "\(version) (\(build))" }
}

// Trust the paired HTTPS operator for release metadata. Never accept a URL from that metadata.
struct UpdateRelease {
    let target: AppVersion
    let notes: String
    let minimumOS: String
    let bytes: Int64
    let sha256: String
    private let requiredOS: OperatingSystemVersion

    private struct Manifest: Decodable {
        let version: String
        let build: Int
        let bundleID: String
        let minimumOS: String
        let bytes: Int64
        let sha256: String
        let notes: String
    }

    // Validate the original package identity independently of a re-signer's local team suffix.
    init(data: Data) throws {
        guard data.count <= 32768, let m = try? JSONDecoder().decode(Manifest.self,from:data),
              m.bundleID == "org.littlecase.mobile", let target = AppVersion(m.version,build:m.build),
              let os = AppVersion.components(m.minimumOS), (1...268_435_456).contains(m.bytes),
              m.sha256.utf8.count == 64, m.sha256.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              m.notes.utf8.count <= 8192, !m.notes.contains("\0") else {
            throw Message("无法验证更新信息，请联系服务管理员")
        }
        self.target = target
        notes = m.notes
        minimumOS = m.minimumOS
        requiredOS = OperatingSystemVersion(majorVersion:os[0],minorVersion:os[1],patchVersion:os.count == 3 ? os[2] : 0)
        bytes = m.bytes
        sha256 = m.sha256
    }

    var supported: Bool { ProcessInfo.processInfo.isOperatingSystemAtLeast(requiredOS) }
    var size: String { ByteCountFormatter.string(fromByteCount:bytes,countStyle:.file) }

    // Read only the authenticated stable manifest, with a hard limit even without Content-Length.
    static func latest(_ api: API) async throws -> UpdateRelease {
        let file = try await api.updateResource("stable",limit:32768) { _ in }
        defer { try? FileManager.default.removeItem(at:file) }
        return try UpdateRelease(data:Data(contentsOf:file))
    }

    // Keep the file inaccessible to ShareLink until the whole IPA has been verified off the main actor.
    func download(_ api: API, progress: @escaping @Sendable (Int64) -> Void) async throws -> LocalOriginal {
        let tmp = try await api.updateResource(sha256 + ".ipa",limit:bytes,progress:progress)
        defer { try? FileManager.default.removeItem(at:tmp) }
        try verify(tmp)
        try Task.checkCancellation()
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let url = dir.appendingPathComponent("LittleCase-\(target.version)-iPhone-resign.ipa")
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false)
        do {
            try FileManager.default.moveItem(at:tmp,to:url)
            return LocalOriginal(url)
        } catch {
            try? FileManager.default.removeItem(at:dir)
            throw error
        }
    }

    // Bound hashing memory and reject error pages, truncated files and modified bytes.
    func verify(_ file: URL) throws {
        let handle = try FileHandle(forReadingFrom:file)
        defer { try? handle.close() }
        var sha = SHA256()
        var count: Int64 = 0
        let mismatch = Message("安装包校验失败，已丢弃该文件。请重新检查更新。")
        while let block = try handle.read(upToCount:256 * 1024), !block.isEmpty {
            try Task.checkCancellation()
            if count == 0 && !block.starts(with:[0x50,0x4b,3,4]) { throw mismatch }
            count += Int64(block.count)
            guard count <= bytes else { throw mismatch }
            sha.update(data:block)
        }
        guard count == bytes, sha.finalize().map({ String(format:"%02x",$0) }).joined() == sha256 else {
            throw mismatch
        }
    }
}
