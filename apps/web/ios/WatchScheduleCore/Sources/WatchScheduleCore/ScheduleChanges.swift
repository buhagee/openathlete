import Foundation

/// Indexes refer to one read of WorkoutScheduler.scheduledWorkouts. Entries
/// belonging to another app and completed workouts never enter the removal list.
public struct ObservedWorkout {
    public let id: UUID
    public let owned: Bool
    public let complete: Bool
    public let matches: Bool

    public init(id: UUID, owned: Bool, complete: Bool, matches: Bool) {
        self.id = id
        self.owned = owned
        self.complete = complete
        self.matches = matches
    }
}

public struct ScheduleChanges {
    public let remove: [Int]
    public let schedule: [UUID]

    public init(desired: [UUID], observed: [ObservedWorkout]) {
        let completed = Set(observed.filter(\.complete).map(\.id))
        var present = completed
        var obsolete: [Int] = []
        for (index, entry) in observed.enumerated() where entry.owned && !entry.complete {
            if !entry.matches || !present.insert(entry.id).inserted {
                obsolete.append(index)
            }
        }
        remove = obsolete
        schedule = desired.filter { !present.contains($0) }
    }
}
