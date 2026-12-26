import Foundation

// A stack is a presentation of existing entries, never a replacement for their individual IDs.
struct TimelineMessage: Identifiable {
    let entry: Entry
    let photos: [Entry]
    var id: String { entry.id }
}

// Persist only successful receipt IDs in picker order, scoped to the paired iPhone.
struct PhotoBatches {
    private var owner: String?
    private var batches: [String:[String]] = [:]
    private var membership: [String:String] = [:]

    // Load the local index after authentication, without guessing based on timestamps or filenames.
    mutating func connect(_ device:String) {
        guard owner != device else { return }
        owner = device
        batches = UserDefaults.standard.dictionary(forKey:"lc.photoGroups."+device) as? [String:[String]] ?? [:]
        membership.removeAll()
        for (batch,ids) in batches {
            for id in ids { membership[id] = batch }
        }
    }

    // Save new acknowledgements even if a later photo fails or the app is interrupted.
    mutating func add(_ id:String, to batch:String, device:String, at index:Int? = nil) {
        guard UUID(uuidString:id) != nil else { return }
        connect(device)
        guard membership[id] == nil else { return }
        membership[id] = batch
        let count = batches[batch]?.count ?? 0
        batches[batch,default:[]].insert(id,at:min(index ?? count,count))
        if (batches[batch]?.count ?? 0) > 1 { save(batch) }
    }

    // A single success still renders as an ordinary message and needs no permanent group.
    mutating func save(_ batch:String) {
        guard let owner, let ids = batches[batch] else { return }
        if ids.count < 2 {
            batches[batch] = nil
            for id in ids { membership[id] = nil }
            return
        }
        UserDefaults.standard.set(batches,forKey:"lc.photoGroups."+owner)
    }

    // Discard the local index when this pairing is removed.
    mutating func clear(device:String?) {
        if let device { UserDefaults.standard.removeObject(forKey:"lc.photoGroups."+device) }
        self = PhotoBatches()
    }

    // Inspect newest-first pages, including unrelated messages interleaved at a page boundary.
    func continues(_ entries:[Entry]) -> Bool {
        // Publication order can differ from the picker order when two uploads overlap.
        var counts: [String:Int] = [:]
        for entry in entries {
            if let key = membership[entry.id] { counts[key,default:0] += 1 }
        }
        return counts.contains { key,count in count < (batches[key]?.count ?? 0) }
    }

    // Only group matching, available originals in the current result. Expired items retain their own rows.
    func messages(_ entries:[Entry]) -> [TimelineMessage] {
        var grouped: [String:[String:Entry]] = [:]
        for entry in entries {
            guard let key = membership[entry.id], let owner, entry.deviceId == owner,
                  entry.category == "file", let file = entry.file, file.isPicture, file.available else { continue }
            grouped[key,default:[:]][entry.id] = entry
        }
        // Use the same anchor in both directions, even when another device posted between two uploads.
        var stacks: [String:[Entry]] = [:]
        for (key,members) in grouped where members.count > 1 {
            stacks[key] = batches[key]?.compactMap { members[$0] }
        }
        return entries.compactMap { entry in
            guard let key = membership[entry.id], let photos = stacks[key], grouped[key]?[entry.id] != nil else {
                return TimelineMessage(entry:entry,photos:[])
            }
            guard photos.first?.id == entry.id else { return nil }
            return TimelineMessage(entry:entry,photos:photos)
        }
    }
}
