import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useAuthContext } from '@/contexts/auth';
import { m } from '@/paraglide/messages';
import {
  subscribeWatch,
  syncWatch,
  toggleWatch,
  watchState,
} from '@/utils/watch-schedule';
import {
  SettingsPanel,
  SettingsRow,
} from '@/views/dashboard/settings-view/settings-section';
import { Watch } from 'lucide-react';
import { useSyncExternalStore } from 'react';

export function WatchScheduleSection() {
  const { user } = useAuthContext();
  const state = useSyncExternalStore(subscribeWatch, () =>
    watchState(user?.userId),
  );
  if (!user) return null;
  const report = state.report;
  return (
    <SettingsPanel>
      <SettingsRow
        leading={<Watch aria-hidden />}
        title={m.watch_schedule_name()}
        description={m.watch_schedule_help()}
      >
        <Switch
          aria-label={m.watch_schedule_name()}
          checked={state.enabled}
          disabled={state.busy}
          onCheckedChange={(enabled) => void toggleWatch(user.userId, enabled)}
        />
      </SettingsRow>
      {(state.enabled || state.error) && (
        <SettingsRow
          stacked
          description={
            <span role="status">
              {state.error
                ? m.watch_schedule_failed()
                : state.busy
                  ? m.apple_health_syncing()
                  : report &&
                    m.watch_schedule_result({
                      scheduled: report.scheduled,
                      pending: report.pending,
                    })}
              {!state.error && !state.busy && !!report?.skipped.length && (
                <>
                  {' '}
                  {m.watch_schedule_skipped({
                    names: report.skipped.join(', '),
                  })}
                </>
              )}
            </span>
          }
        >
          {state.enabled && (
            <Button
              variant="outline"
              size="sm"
              disabled={state.busy}
              onClick={() => void syncWatch(user.userId)}
            >
              {m.apple_health_sync_now()}
            </Button>
          )}
        </SettingsRow>
      )}
    </SettingsPanel>
  );
}
