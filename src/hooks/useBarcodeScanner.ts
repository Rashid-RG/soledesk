import { useEffect, useRef } from 'react';

/** A keyboard-wedge scanner behaves like rapid typing followed by Enter.
 * A focused search field uses its normal form submission instead of this listener.
 */
export function useBarcodeScanner(onScan: (barcode: string) => void, enabled = true) {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    let buffer = '';
    let last = 0;
    const reset = () => { buffer = ''; last = 0; };
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
          target?.isContentEditable || target?.closest?.('input, textarea, select, [role="textbox"]')) {
        reset();
        return;
      }
      const now = performance.now();
      const gap = now - last;
      if (e.key === 'Enter') {
        const code = buffer.trim();
        reset();
        if (code.length >= 6 && gap < 120) {
          e.preventDefault();
          onScanRef.current(code);
        }
      } else if (e.key.length === 1) {
        buffer = gap > 65 ? e.key : buffer + e.key;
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
