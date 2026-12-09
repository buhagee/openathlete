import { beforeEach, expect, it, vi } from 'vitest';

import {
  bindWatchAccount,
  syncWatch,
  toggleWatch,
  watchState,
} from './watch-schedule';

const mock = vi.hoisted(() => ({
  requestAuthorization: vi.fn(),
  setContext: vi.fn(),
  apply: vi.fn(),
  athlete: vi.fn(),
  events: vi.fn(),
  detail: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => mock }));
vi.mock('./capacitor', () => ({
  getApiBaseUrl: () => 'https://instance.example',
}));
vi.mock('@/api/athlete/athlete.api', () => ({
  AthleteAPI: { getMyAthlete: mock.athlete },
}));
vi.mock('@/api/event/event.api', () => ({
  EventAPI: { getOwnScheduleEvents: mock.events, getEvent: mock.detail },
}));

const key = 'watch-schedule:["https://instance.example",11]';

beforeEach(() => {
  vi.resetAllMocks();
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, value: string) => values.set(k, value),
    removeItem: (k: string) => values.delete(k),
  });
  mock.setContext.mockResolvedValue(undefined);
  mock.requestAuthorization.mockResolvedValue(undefined);
  mock.apply.mockResolvedValue({ scheduled: 0, pending: 0, skipped: [] });
  mock.athlete.mockResolvedValue({
    userId: 11,
    athleteId: 7,
    trainingZones: [],
  });
  mock.events.mockResolvedValue([]);
});

it('requires the Watch opt-in and coalesces automatic and manual sync', async () => {
  bindWatchAccount(11);
  await syncWatch(11);
  expect(mock.events).not.toHaveBeenCalled();
  await toggleWatch(11, true);
  expect(mock.requestAuthorization).toHaveBeenCalledTimes(1);
  mock.apply.mockClear();
  const first = syncWatch(11);
  expect(syncWatch(11)).toBe(first);
  await first;
  expect(mock.apply).toHaveBeenCalledTimes(1);
  await toggleWatch(11, false);
  expect(localStorage.getItem(key)).toBeNull();
  expect(mock.setContext).toHaveBeenLastCalledWith({
    context: expect.any(String),
    scope: undefined,
  });
});

it('keeps the existing Watch schedule when the calendar fails', async () => {
  localStorage.setItem(key, 'on');
  bindWatchAccount(11);
  mock.events.mockRejectedValueOnce(new Error('offline'));
  await syncWatch(11);
  expect(mock.apply).not.toHaveBeenCalled();
  expect(watchState(11).error).toBe(true);
  await syncWatch(11);
  expect(mock.apply).toHaveBeenCalledTimes(1);
});

it('discards the previous account’s pending fetch and status after a switch', async () => {
  localStorage.setItem(key, 'on');
  bindWatchAccount(11);
  mock.events.mockImplementationOnce(async () => {
    bindWatchAccount(12);
    return [];
  });
  await syncWatch(11);
  expect(mock.apply).not.toHaveBeenCalled();
  expect(watchState(12).enabled).toBe(false);
  expect(watchState(11).report).toBeUndefined();
});
