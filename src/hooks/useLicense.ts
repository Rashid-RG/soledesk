import { useCallback, useEffect, useRef, useState } from 'react';
import { checkLicense, issuer, unavailable, evaluation, type LicenseStatus } from '../storage/licensing';

export function useLicense(shop: string | undefined, starting: boolean) {
  const [status, setStatus] = useState<LicenseStatus>(issuer ? unavailable : evaluation);
  const order = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++order.current;
    const latest = await checkLicense(shop).catch(() => unavailable);
    if (request === order.current) setStatus(latest);
    return latest;
  }, [shop]);

  useEffect(() => {
    if (starting) return;
    const check = () => { if (document.visibilityState !== 'hidden') void refresh(); };
    void refresh();
    const timer = window.setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    document.addEventListener('resume', check);
    return () => {
      order.current++;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      document.removeEventListener('resume', check);
    };
  }, [refresh, starting]);
  return { status, refresh };
}
