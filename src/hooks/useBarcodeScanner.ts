import { useEffect, useRef } from 'react';

/** A keyboard-wedge scanner behaves like rapid typing followed by Enter.
 * A focused search field uses its normal form submission instead of this listener.
 */
export function useBarcodeScanner(onScan: (barcode: string) => void, enabled = true, onInterrupted?: () => void) {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const interruptedRef = useRef(onInterrupted);
  interruptedRef.current = onInterrupted;

  useEffect(() => {
    if (!enabled) return;
    let buffer = '';
    let last = 0;
    let started = 0;
    let interrupted = false;
    const reset = () => { buffer = ''; last = started = 0; interrupted = false; };
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
          target?.isContentEditable || target?.closest?.('input, textarea, select, [role="textbox"]')) {
        reset();
        return;
      }
      // Use the time keys arrived, so a busy render cannot split a label.
      const now = e.timeStamp;
      const gap = now - last;
      if (e.key === 'Enter') {
        const code = buffer.trim();
        // Allow a short stall within a rapid scan. Never sell just the
        // suffix of an interrupted burst, even if it is another valid SKU.
        const rapid = !interrupted && gap < 250 && now - started <= 65 * buffer.length;
        reset();
        if (code.length >= 6 && gap < 1000) {
          e.preventDefault();
          if (rapid) onScanRef.current(code);
          else interruptedRef.current?.();
        }
      } else if (e.key.length === 1) {
        if (gap >= 1000) reset();
        if (!buffer) started = now;
        else if (gap >= 250) interrupted = true;
        if (buffer.length < 256) buffer += e.key;
        else interrupted = true;
        last = now;
      } else if (e.key !== 'Shift') reset();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    document.addEventListener('freeze', reset);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', reset);
      document.removeEventListener('freeze', reset);
    };
  }, [enabled]);
}
