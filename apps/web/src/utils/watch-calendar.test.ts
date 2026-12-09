import assert from 'node:assert/strict';
import { test } from 'vitest';

import type { Event, TrainingEvent } from '@openathlete/shared';

import { readWatchCalendar } from './watch-calendar';

const today = new Date(2026, 9, 3, 12);
const run = {
  type: 'TRAINING',
  athleteId: 7,
  eventId: 41,
  name: 'Long run',
  sport: 'RUNNING',
  startDate: today,
  workout: null,
  goalDistance: 16000,
} as unknown as TrainingEvent;

function calendar(events: Event[], detail = async () => run as Event) {
  return {
    athlete: async () => ({ athleteId: 7, userId: 11, trainingZones: [] }),
    events: async () => events,
    detail,
  };
}
const current = () => {};

test('uses eight local calendar dates and skips completed and other-sport events', async () => {
  const lastDay = new Date(2026, 9, 10, 23, 59);
  const rows = [
    {
      ...run,
      eventId: 42,
      startDate: lastDay,
      sport: 'CYCLING',
      workout: { steps: [] },
    },
    { ...run, eventId: 43, startDate: new Date(2026, 9, 11) },
    { ...run, relatedActivityId: 2 },
    { ...run, sport: 'SWIMMING' },
  ] as unknown as Event[];
  const result = await readWatchCalendar(
    11,
    {
      ...calendar(rows),
      events: async (start, end) => {
        assert.equal(+start, +new Date(2026, 9, 3));
        assert.equal(+end, +new Date(2026, 9, 11) - 1);
        return rows;
      },
    },
    current,
    today,
  );
  assert.deepEqual(
    result.sessions.map((s) => s.event.eventId),
    [42],
  );
});

test('preserves a basic run distance and omits a conflicting prescription', async () => {
  const result = await readWatchCalendar(11, calendar([run]), current, today);
  const step = result.sessions[0].event.workout?.steps[0];
  assert.equal(step?.durationType, 'DISTANCE');
  assert.equal(step?.durationValue, 16000);
  const conflicting = { ...run, goalDuration: 5400 };
  const skipped = await readWatchCalendar(
    11,
    calendar([conflicting], async () => conflicting),
    current,
    today,
  );
  assert.equal(skipped.sessions[0].event.workout, null);
});

test('a failed detail fetch or mismatched owner cannot produce a cancellation snapshot', async () => {
  await assert.rejects(
    readWatchCalendar(
      11,
      calendar([run], async () => {
        throw new Error('offline');
      }),
      current,
      today,
    ),
  );
  await assert.rejects(
    readWatchCalendar(11, calendar([{ ...run, athleteId: 9 }]), current, today),
  );
  await assert.rejects(readWatchCalendar(12, calendar([]), current, today));
});

test('an account switch during a read discards the pending snapshot', async () => {
  let active = true;
  const check = () => {
    if (!active) throw new Error('switched');
  };
  await assert.rejects(
    readWatchCalendar(
      11,
      calendar([run], async () => {
        active = false;
        return run;
      }),
      check,
      today,
    ),
    /switched/,
  );
});

test('rejects a detail response for a session that moved mid-sync', async () => {
  const moved = { ...run, startDate: new Date(2026, 9, 6) };
  await assert.rejects(
    readWatchCalendar(
      11,
      calendar([run], async () => moved),
      current,
      today,
    ),
  );
});
