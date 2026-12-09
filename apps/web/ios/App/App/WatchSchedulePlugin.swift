import Capacitor
import Foundation
import WorkoutKit
import WatchScheduleCore

private struct WatchSession: Decodable {
    let start: Double // Unix seconds, preserving the athlete's scheduled instant.
    let event: TrainingEventInput
}

private struct WatchSnapshot: Decodable {
    let athleteId: Int
    let sessions: [WatchSession]
    let zones: [ZoneInput]
}

private struct Owner: Codable, Hashable {
    let scope: String
    let eventId: Int
}

private enum ScheduleError: Error {
    case unavailable, stale, invalidSnapshot, pendingRemoval
}

@objc(WatchSchedulePlugin)
public class WatchSchedulePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WatchSchedulePlugin"
    public let jsName = "WatchSchedule"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "requestAuthorization", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setContext", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "apply", returnType: CAPPluginReturnPromise),
    ]

    @MainActor private var context = ""
    @MainActor private var scope: String?
    @MainActor private var tail: Task<Void, Never>?

    @objc func requestAuthorization(_ call: CAPPluginCall) {
        Task {
            guard #available(iOS 17, *), WorkoutScheduler.isSupported,
                  await WorkoutScheduler.shared.requestAuthorization() == .authorized else {
                call.reject("Workout scheduling is unavailable or permission was denied", "UNAVAILABLE")
                return
            }
            call.resolve()
        }
    }

    /// A new context immediately invalidates prior work. Queue native writes
    /// so that a disconnect can clean up even a submission already in flight.
    @objc func setContext(_ call: CAPPluginCall) {
        guard let token = call.getString("context") else { call.reject("Missing context"); return }
        Task { @MainActor in
            self.context = token
            self.scope = call.getString("scope")
            if call.getBool("preserve") == true {
                call.resolve()
            } else {
                self.enqueue(call, token: token, snapshot: nil)
            }
        }
    }

    @objc func apply(_ call: CAPPluginCall) {
        guard let token = call.getString("context"), let object = call.getObject("snapshot") else {
            call.reject("Missing snapshot"); return
        }
        do {
            let data = try JSONSerialization.data(withJSONObject: object)
            let snapshot = try JSONDecoder().decode(WatchSnapshot.self, from: data)
            Task { @MainActor in self.enqueue(call, token: token, snapshot: snapshot) }
        } catch { call.reject("Invalid schedule snapshot") }
    }

    @MainActor private func enqueue(_ call: CAPPluginCall, token: String, snapshot: WatchSnapshot?) {
        let previous = tail
        tail = Task { @MainActor in
            await previous?.value
            do {
                try self.check(token)
                if #available(iOS 17, *) {
                    let result = try await self.reconcile(token, snapshot)
                    call.resolve(result)
                } else if snapshot == nil {
                    call.resolve()
                } else { throw ScheduleError.unavailable }
            } catch { call.reject("Could not synchronize the workout schedule") }
        }
    }

    @MainActor private func check(_ token: String) throws {
        guard token == context else { throw ScheduleError.stale }
    }

    @available(iOS 17, *)
    @MainActor private func reconcile(_ token: String, _ snapshot: WatchSnapshot?) async throws -> [String: Any] {
        let directory = try FileManager.default.url(for: .applicationSupportDirectory,
            in: .userDomainMask, appropriateFor: nil, create: true)
        let file = directory.appendingPathComponent("watch-schedule-owners.json")
        var owners: [UUID: Owner]
        do {
            owners = try JSONDecoder().decode([UUID: Owner].self, from: Data(contentsOf: file))
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            owners = [:]
        }
        let original = owners
        // Opening the app with Watch scheduling off must not prompt for access.
        if snapshot == nil && !owners.values.contains(where: { $0.scope != scope }) { return [:] }
        let scheduler = WorkoutScheduler.shared
        guard WorkoutScheduler.isSupported, await scheduler.authorizationState == .authorized
        else { throw ScheduleError.unavailable }
        try check(token)

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        var desired: [UUID: ScheduledWorkoutPlan] = [:]
        var order: [UUID] = []
        var skipped: [Int] = []
        if let snapshot {
            guard let scope, snapshot.athleteId > 0 else { throw ScheduleError.invalidSnapshot }
            var ids = Set<Int>()
            let existing = Dictionary(grouping: owners.keys, by: { owners[$0]! })
            for session in snapshot.sessions {
                let event = session.event
                guard event.athleteId == snapshot.athleteId, event.eventId > 0,
                      ids.insert(event.eventId).inserted, session.start.isFinite
                else { throw ScheduleError.invalidSnapshot }
                let owner = Owner(scope: scope, eventId: event.eventId)
                let id = existing[owner]?.first ?? UUID()
                guard case .plan(let input) = mapPrescription(event, zones: snapshot.zones),
                      let plan = try? makeWorkoutPlan(input, id: id) else {
                    skipped.append(event.eventId)
                    continue
                }
                let start = Date(timeIntervalSince1970: floor(session.start))
                var date = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: start)
                date.timeZone = calendar.timeZone
                guard calendar.date(from: date) == start else {
                    skipped.append(event.eventId)
                    continue
                }
                owners[id] = owner
                order.append(id)
                desired[id] = ScheduledWorkoutPlan(plan, date: date)
            }
        }

        // Record ownership before the first submission, including across app termination.
        if owners != original { try JSONEncoder().encode(owners).write(to: file, options: .atomic) }
        func observed(_ items: [ScheduledWorkoutPlan]) -> [ObservedWorkout] {
            items.map { item in
                let id = item.plan.id
                let wanted = desired[id]
                let inScope = owners[id].map { snapshot != nil || $0.scope != scope } ?? false
                let matches = wanted.map {
                    $0.plan.workout == item.plan.workout &&
                    calendar.date(from: $0.date) == calendar.date(from: item.date)
                } ?? false
                return ObservedWorkout(id: id, owned: inScope, complete: item.complete, matches: matches)
            }
        }
        func readSchedule() async throws -> [ScheduledWorkoutPlan] {
            let items = await scheduler.scheduledWorkouts
            guard await scheduler.authorizationState == .authorized else { throw ScheduleError.unavailable }
            try check(token)
            return items
        }
        let before = try await readSchedule()
        let removals = ScheduleChanges(desired: order, observed: observed(before)).remove
        for index in removals {
            try check(token)
            let item = before[index]
            await scheduler.remove(item.plan, at: item.date)
        }
        let current = removals.isEmpty ? before : try await readSchedule()
        let remaining = ScheduleChanges(desired: order, observed: observed(current))
        // A removal that has not appeared yet must not create two copies on an edit.
        guard remaining.remove.isEmpty else { throw ScheduleError.pendingRemoval }
        let freeSlots = max(0, WorkoutScheduler.maxAllowedScheduledWorkoutCount - current.count)
        for id in remaining.schedule.prefix(freeSlots) {
            try check(token)
            guard let item = desired[id] else { continue }
            await scheduler.schedule(item.plan, at: item.date)
        }
        let after = try await readSchedule()
        try check(token)
        let missing = ScheduleChanges(desired: order, observed: observed(after)).schedule
        let visible = Set(after.map { $0.plan.id })
        let retained = owners.filter { id, owner in
            visible.contains(id) || desired[id] != nil || (snapshot == nil && owner.scope == scope)
        }
        if retained != owners { try JSONEncoder().encode(retained).write(to: file, options: .atomic) }
        return ["scheduled": order.count - missing.count, "pending": missing.count, "skipped": skipped]
    }
}
