import { useEffect, useState } from 'react';
import { calendar } from '../domain/journal';

// Refresh across midnight and after sleep, even without any shop writes.
export function useShopDay(timezone: string) {
  const [day, setDay] = useState(() => calendar(timezone)(new Date().toISOString()));
  useEffect(() => {
    const date = calendar(timezone);
    const refresh = () => setDay(date(new Date().toISOString()));
    refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [timezone]);
  return day;
}
