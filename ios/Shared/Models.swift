import Foundation

struct Device: Codable, Identifiable {
    let id: String
    let name: String
}

struct Policy: Decodable {
    let hours: Int
    let mb: Int
}

struct Snapshot: Decodable {
    let now: Double?
    let id: String
    let policy: Policy
    let devices: [Device]
    let revision: Int
}

struct Page: Decodable {
    let revision: Int?
    let now: Double?
    let items: [Entry]
    let sources: [String]
    let next: Int?
    let anchor: Int
    let total: Int
}

struct Attachment: Decodable, Hashable {
    let id: String?
    let name: String
    let bytes: Int64?
    let expires: Double?
    let mime: String?
    let state: String
    var thumbnail: Bool? = nil

    var size: String {
        ByteCountFormatter.string(fromByteCount: bytes ?? 0, countStyle: .decimal)
    }
}

struct Graph: Decodable {
    struct Series: Decodable {
        let name: String
        let values: [Double?]
    }
    let title: String
    let labels: [String]
    let series: [Series]
    let unit: String
    let range: String
    let style: String
}

enum Answer: Codable {
    case single(String)
    case many([String])

    // The service uses plain strings and arrays without a type wrapper.
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let s = try? c.decode(String.self) { self = .single(s) }
        else { self = .many(try c.decode([String].self)) }
    }

    // Preserve the caller's exact option labels on submission.
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .single(let s): try c.encode(s)
        case .many(let v): try c.encode(v)
        }
    }

    var string: String {
        switch self {
        case .single(let s): return s
        case .many(let v): return v.joined(separator: "、")
        }
    }
    var values: [String] {
        if case .many(let v) = self { return v }
        return []
    }
}

struct Field: Decodable, Identifiable {
    let id: String
    let label: String
    let type: String
    let required: Bool
    let options: [String]?
    let initial: Answer?
}

struct Entry: Decodable, Identifiable {
    let id: String
    let title: String
    let source: String
    let deviceId: String?
    let summary: String?
    let category: String
    let type: String
    let task: String?
    let project: String?
    let created: Double
    let text: String?
    let status: String?
    let file: Attachment?
    let attachments: [Attachment]?
    let chart: Graph?
    let verified: [String]?
    let unverified: [String]?
    let fields: [Field]?
    let result: [String: Answer]?

    static let types = ["file":"文件", "text":"剪贴板", "message":"消息", "notification":"通知",
                        "form":"交互表单", "question":"问答", "progress":"进度", "report":"报告", "chart":"图表"]
    var kind: String { Self.types[type] ?? "消息" }
    var date: Date { Date(timeIntervalSince1970: created / 1000) }
    var symbol: String {
        switch type {
        case "question": return "questionmark.bubble"
        case "file": return "doc"
        case "form": return "rectangle.split.1x2"
        case "report": return "doc.text"
        case "text": return "clipboard"
        case "chart": return "chart.xyaxis.line"
        default: return "megaphone"
        }
    }
}

struct Receipt: Decodable {
    let id: String
    let file: Attachment?
}

struct Message: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}
