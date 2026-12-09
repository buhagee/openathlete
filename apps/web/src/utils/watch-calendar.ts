import type { Event, TrainingEvent } from '@openathlete/shared';

type OwnAthlete = {
  athleteId: number;
  userId: number;
  trainingZones: unknown[];
};

type CalendarReader = {
  athlete: () => Promise<OwnAthlete>;
  events: (start: Date, end: Date) => Promise<Event[]>;
  detail: (id: number) => Promise<Event>;
};

function prescription(event: TrainingEvent) {
  if (event.workout) return event.workout;
  // A simple run or ride can have one goal without structured steps.
  const { goalDuration, goalDistance, goalElevationGain, goalRpe } = event;
  if (goalElevationGain || goalRpe || (goalDuration && goalDistance)) {
    return null;
  }
  return {
    steps: [
      {
        orderIndex: 0,
        stepType: 'STEADY',
        durationType: goalDuration
          ? 'TIME'
          : goalDistance
            ? 'DISTANCE'
            : 'OPEN',
        durationValue: goalDuration || goalDistance || null,
      },
    ],
  };
}

/** A snapshot is authoritative only when every read for this account succeeds. */
export async function readWatchCalendar(
  userId: number,
  reader: CalendarReader,
  checkAccount: () => void,
  now = new Date(),
) {
  const athlete = await reader.athlete();
  checkAccount();
  if (athlete.userId !== userId || !Number.isSafeInteger(athlete.athleteId)) {
    throw new Error('Unexpected athlete');
  }
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 8);
  const rows = await reader.events(start, new Date(end.getTime() - 1));
  checkAccount();
  const sessions = [];
  for (const row of rows) {
    if (row.type !== 'TRAINING') continue;
    if (row.athleteId !== athlete.athleteId || !Number.isFinite(+row.startDate))
      throw new Error('Invalid calendar row');
    if (
      row.startDate < start ||
      row.startDate >= end ||
      row.relatedActivityId ||
      row.relatedActivity ||
      (row.sport !== 'RUNNING' && row.sport !== 'CYCLING')
    )
      continue;
    const event = row.workout ? row : await reader.detail(row.eventId);
    checkAccount();
    if (
      event.type !== 'TRAINING' ||
      event.eventId !== row.eventId ||
      event.athleteId !== athlete.athleteId ||
      event.sport !== row.sport ||
      +event.startDate !== +row.startDate
    )
      throw new Error('Calendar changed during sync');
    if (event.relatedActivityId || event.relatedActivity) continue;
    sessions.push({
      start: +event.startDate / 1000,
      event: {
        eventId: event.eventId,
        athleteId: event.athleteId,
        sport: event.sport,
        name: event.name,
        workout: prescription(event),
      },
    });
  }
  sessions.sort(
    (a, b) => a.start - b.start || a.event.eventId - b.event.eventId,
  );
  return {
    athleteId: athlete.athleteId,
    sessions,
    zones: athlete.trainingZones,
  };
}
