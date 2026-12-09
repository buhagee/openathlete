import { useAuthContext, useUserRoles } from '@/contexts/auth';
import { getApiBaseUrl, isIOS } from '@/utils/capacitor';
import {
  bindWatchAccount,
  invalidateWatchAccount,
  syncWatch,
} from '@/utils/watch-schedule';
import { App } from '@capacitor/app';
import { useEffect } from 'react';

export function WatchScheduleSync() {
  const { user, loading, offline } = useAuthContext();
  const roles = useUserRoles();
  const userId = roles?.includes('ATHLETE') ? user?.userId : undefined;
  const server = getApiBaseUrl();

  useEffect(() => {
    if (!isIOS() || loading || offline) return;
    bindWatchAccount(userId);
    const run = () => {
      if (userId !== undefined) void syncWatch(userId);
    };
    run();
    const listener = App.addListener('resume', run);
    return () => {
      invalidateWatchAccount();
      void listener.then((handle) => handle.remove());
    };
  }, [userId, server, loading, offline]);
  return null;
}
