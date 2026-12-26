import UIKit

// Two automatic previews may run at once. Explicit readers never queue behind them.
@MainActor final class SampleQueue {
    private final class Job {
        var readers: [UUID:CheckedContinuation<UIImage?,Error>] = [:]
        var task: Task<Void,Never>?
        var work: (@MainActor () async throws -> UIImage?)?
        var preview: UIImage?
        var downloading = false
    }
    private var jobs: [Attachment:Job] = [:]
    private var waiting: [Attachment] = []
    private var active = 0

    // Include requests waiting for a slot when the inbox learns of an expiry.
    func contains(_ id:String) -> Bool { jobs.keys.contains { $0.id == id } }

    // Provide a provisional display while the server validates cached data.
    func preview(_ file:Attachment) -> UIImage? { jobs[file]?.preview }

    // Only a request for actual preview bytes shows activity.
    func downloading(_ file:Attachment) -> Bool { jobs[file]?.downloading == true }

    // Changes are scoped to the current task, and a cancelled task cannot replace a newer preview.
    func display(_ file:Attachment, image:UIImage?, downloading:Bool) {
        guard let job = jobs[file], !Task.isCancelled else { return }
        job.preview = image
        job.downloading = downloading
    }

    // Joining another view's request does not consume a second slot.
    func load(_ file:Attachment, work:@escaping @MainActor () async throws -> UIImage?) async throws -> UIImage? {
        try Task.checkCancellation()
        let reader = UUID()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { result in
                let job = jobs[file] ?? Job()
                job.readers[reader] = result
                guard jobs[file] == nil else { return }
                jobs[file] = job
                job.work = work
                waiting.append(file)
                pump()
            }
        } onCancel: {
            Task { @MainActor in self.cancel(file,reader:reader) }
        }
    }

    // Jobs leave the queue only when the previous network and decode work has stopped.
    private func pump() {
        while active < 2, !waiting.isEmpty {
            let file = waiting.removeFirst()
            guard let job = jobs[file], let work = job.work else { continue }
            active += 1
            job.work = nil
            job.task = Task {
                defer {
                    if jobs[file] === job { jobs[file] = nil }
                    job.task = nil
                    active -= 1
                    pump()
                }
                do {
                    try Task.checkCancellation()
                    let image = try await work()
                    for value in job.readers.values { value.resume(returning:image) }
                } catch {
                    for value in job.readers.values { value.resume(throwing:error) }
                }
            }
        }
    }

    // Cancel just one view, or the entire entry on expiry or disconnect.
    func cancel(_ file:Attachment, reader:UUID? = nil) {
        guard let job = jobs[file] else { return }
        if let reader {
            job.readers.removeValue(forKey:reader)?.resume(throwing:CancellationError())
            guard job.readers.isEmpty else { return }
        }
        jobs[file] = nil
        waiting.removeAll { $0 == file }
        job.task?.cancel()
        for value in job.readers.values { value.resume(throwing:CancellationError()) }
        job.readers.removeAll()
    }

    // Clear all work for the old session, including jobs that have not started.
    func clear(id:String? = nil) {
        for file in jobs.keys.filter({ id == nil || $0.id == id }) { cancel(file) }
    }
}

extension Inbox {
    // Two workers bound both PhotosPicker temporary copies and URLSession uploads.
    func sendBatch(count:Int, api:API, work:@escaping @MainActor (Int) async -> Void) async {
        await withTaskGroup(of:Void.self) { group in
            for index in 0..<count {
                if index >= 2 { _ = await group.next() }
                guard !Task.isCancelled, client?.traffic === api.traffic else {
                    group.cancelAll()
                    break
                }
                group.addTask { @MainActor in
                    guard !Task.isCancelled, self.client?.traffic === api.traffic else { return }
                    await work(index)
                }
            }
        }
    }
}
