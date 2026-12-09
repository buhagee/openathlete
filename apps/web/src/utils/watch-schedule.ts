import { AthleteAPI } from '@/api/athlete/athlete.api';
import { EventAPI } from '@/api/event/event.api';
import { registerPlugin } from '@capacitor/core';

import { getApiBaseUrl } from './capacitor';
import { readWatchCalendar } from './watch-calendar';

type Result = { scheduled: number; pending: number; skipped: number[] };
type Report = Omit<Result, 'skipped'> & { skipped: string[] };
type Snapshot = Awaited<ReturnType<typeof readWatchCalendar>>;
interface NativeSchedule {
  requestAuthorization(): Promise<void>;
  setContext(options: {
    context: string;
    scope?: string;
    preserve?: boolean;
  }): Promise<void>;
  apply(options: { context: string; snapshot: Snapshot }): Promise<Result>;
}

const native = registerPlugin<NativeSchedule>('WatchSchedule');
const reader = {
  athlete: AthleteAPI.getMyAthlete,
  events: EventAPI.getOwnScheduleEvents,
  detail: EventAPI.getEvent,
};
type Session = {
  userId: number;
  server: string;
  key: string;
  token: string;
  ready: Promise<void>;
  running?: Promise<void>;
};
let active: Session | undefined;
type State = {
  enabled: boolean;
  busy: boolean;
  error: boolean;
  report?: Report;
};
const initial: State = { enabled: false, busy: false, error: false };
let state = initial;
const listeners = new Set<() => void>();
function publish(next: State) {
  state = next;
  listeners.forEach((listener) => listener());
}
export function subscribeWatch(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const watchState = (userId?: number) =>
  active && active.userId === userId && active.server === getApiBaseUrl()
    ? state
    : initial;

function check(session: Session) {
  if (active !== session || getApiBaseUrl() !== session.server)
    throw new Error('Watch scheduling account changed');
}

// During logout, account changes, and offline startup, invalidate old work
// immediately. The next resolved auth state decides which entries to keep.
export function invalidateWatchAccount() {
  active = undefined;
  publish(initial);
  void native
    .setContext({ context: crypto.randomUUID(), preserve: true })
    .catch(() => {});
}

export function bindWatchAccount(userId?: number) {
  const token = crypto.randomUUID();
  const server = getApiBaseUrl();
  const key = 'watch-schedule:' + JSON.stringify([server, userId]);
  const enabled = userId !== undefined && localStorage.getItem(key) === 'on';
  const ready = native.setContext({
    context: token,
    scope: enabled ? key : undefined,
  });
  const session =
    userId === undefined ? undefined : { userId, key, server, token, ready };
  active = session;
  publish({ ...initial, enabled });
  void ready.catch(() => {
    if (active === session && session) publish({ ...state, error: true });
  });
  return session;
}

export function syncWatch(userId: number): Promise<void> {
  const session = active;
  if (!session || userId !== session.userId || !state.enabled)
    return Promise.resolve();
  if (session.running) return session.running;
  publish({ ...state, busy: true, error: false });
  session.running = (async () => {
    try {
      await session.ready.catch(() => {
        check(session);
        session.ready = native.setContext({
          context: session.token,
          scope: session.key,
        });
        return session.ready;
      });
      check(session);
      const snapshot = await readWatchCalendar(userId, reader, () =>
        check(session),
      );
      check(session);
      const result = await native.apply({ context: session.token, snapshot });
      check(session);
      const skipped = new Set(result.skipped);
      publish({
        enabled: true,
        busy: false,
        error: false,
        report: {
          ...result,
          skipped: snapshot.sessions
            .filter((s) => skipped.has(s.event.eventId))
            .map((s) => s.event.name),
        },
      });
    } catch {
      if (active === session) publish({ ...state, busy: false, error: true });
    } finally {
      session.running = undefined;
    }
  })();
  return session.running;
}

export async function toggleWatch(userId: number, enabled: boolean) {
  const session = active;
  if (!session || session.userId !== userId) return;
  try {
    check(session);
    publish({ ...state, busy: true, error: false });
    if (enabled) {
      await native.requestAuthorization();
      check(session);
      localStorage.setItem(session.key, 'on');
    } else {
      localStorage.removeItem(session.key);
    }
    const next = bindWatchAccount(userId);
    if (next) {
      await next.ready;
      check(next);
      if (enabled) await syncWatch(userId);
    }
  } catch {
    if (active === session) publish({ ...state, busy: false, error: true });
  }
}
