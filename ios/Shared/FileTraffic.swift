import Foundation
import Combine

// Keep only per-second payload counts and active filenames for this API instance.
final class FileTraffic: ObservableObject, @unchecked Sendable {
    enum Direction: CaseIterable { case up, down }
    struct Sample {
        var up: Int64 = 0
        var down: Int64 = 0

        // Select the same direction for the header and the chart.
        subscript(_ direction:Direction) -> Int64 {
            get { direction == .up ? up : down }
            set { if direction == .up { up = newValue } else { down = newValue } }
        }
    }
    struct Job: Identifiable {
        let id = UUID()
        let name: String
        let direction: Direction
        var total: Int64
        var bytes: Int64 = 0
        fileprivate var seconds: [Int:Int64] = [:]
        var speed: Int64 = 0
    }
    struct Snapshot {
        let samples: [Sample]
        let jobs: [Job]
        let latest: Sample
    }
    let objectWillChange = ObservableObjectPublisher()
    private let lock = NSLock()
    private var jobs: [Job] = []
    private var history: [Int:Sample] = [:]
    private var refreshPending = false
    private var second: Int { Int(ProcessInfo.processInfo.systemUptime) }

    // Called under lock. Collapse adjacent delegate callbacks into one main-thread refresh.
    private func scheduleRefresh() {
        guard !refreshPending else { return }
        refreshPending = true
        DispatchQueue.main.asyncAfter(deadline:.now() + .milliseconds(60)) { [weak self] in
            guard let self else { return }
            self.lock.withLock { self.refreshPending = false }
            self.objectWillChange.send()
        }
    }

    // Start before dispatch so a stalled connection is distinguishable from an idle one.
    func start(_ direction:Direction, name:String, total:Int64?) -> UUID {
        let job = Job(name:name,direction:direction,total:total ?? 0)
        lock.withLock {
            jobs.append(job)
            scheduleRefresh()
        }
        return job.id
    }

    // Cumulative delegate values can repeat. Only count the increase for this task.
    func update(_ id:UUID, bytes:Int64, total:Int64 = 0) {
        lock.withLock {
            guard let index = jobs.firstIndex(where:{ $0.id == id }), bytes > jobs[index].bytes else { return }
            let now = second
            let delta = bytes - jobs[index].bytes
            let direction = jobs[index].direction
            if jobs[index].bytes == 0 { scheduleRefresh() }
            if total > 0 { jobs[index].total = total }
            jobs[index].bytes = bytes
            if jobs[index].seconds[now] == nil {
                jobs[index].seconds = jobs[index].seconds.filter { $0.key >= now-1 }
            }
            jobs[index].seconds[now,default:0] += delta
            if history[now] == nil { history = history.filter { $0.key >= now-31 } }
            history[now,default:Sample()][direction] += delta
        }
    }

    // Late delegate messages after completion cannot resurrect a transfer.
    func finish(_ id:UUID) {
        lock.withLock {
            jobs.removeAll { $0.id == id }
            scheduleRefresh()
        }
    }

    // Show the bytes already transferred in a first partial second without extrapolating.
    // The chart and ETA still use only completed seconds, counting each byte once.
    func snapshot() -> Snapshot {
        lock.withLock {
            let now = second
            let end = now - 1
            let samples = (end-30...end).map { history[$0] ?? Sample() }
            var latest = history[end] ?? Sample()
            if let current = history[now] {
                for direction in Direction.allCases where latest[direction] == 0 {
                    latest[direction] = current[direction]
                }
            }
            let active = jobs.map { job in
                var copy = job
                copy.speed = job.seconds[end] ?? 0
                return copy
            }
            return Snapshot(samples:samples,jobs:active,latest:latest)
        }
    }
}
