import XCTest
@testable import WatchScheduleCore

final class ScheduleChangesTests: XCTestCase {
    let run = UUID(), ride = UUID()

    func testNewRepeatedAndRevisedSchedules() {
        let desired = [run, ride]
        XCTAssertEqual(ScheduleChanges(desired: desired, observed: []).schedule, desired)
        let current = ObservedWorkout(id: run, owned: true, complete: false, matches: true)
        let movedOrEdited = ObservedWorkout(id: ride, owned: true, complete: false, matches: false)
        let changes = ScheduleChanges(desired: desired, observed: [current, movedOrEdited])
        XCTAssertEqual(changes.remove, [1])
        XCTAssertEqual(changes.schedule, [ride])
        let repeated = ScheduleChanges(desired: [run], observed: [current])
        XCTAssertTrue(repeated.remove.isEmpty && repeated.schedule.isEmpty)
    }

    func testCancellationLeavesUnrelatedAndCompletedWorkoutsAlone() {
        let changes = ScheduleChanges(desired: [], observed: [
            ObservedWorkout(id: run, owned: true, complete: false, matches: false),
            ObservedWorkout(id: ride, owned: true, complete: true, matches: false),
            ObservedWorkout(id: UUID(), owned: false, complete: false, matches: false),
        ])
        XCTAssertEqual(changes.remove, [0])
        XCTAssertTrue(changes.schedule.isEmpty)
    }

    func testCompletedSessionIsNeverScheduledAgain() {
        let completed = ObservedWorkout(id: run, owned: true, complete: true, matches: false)
        XCTAssertTrue(ScheduleChanges(desired: [run], observed: [completed]).schedule.isEmpty)
    }
}
