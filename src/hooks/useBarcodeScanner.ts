import { useEffect, useRef } from 'react';

/**
 * Listens for rapid USB HID keyboard-wedge barcode scanner bursts ending in Enter.
 * Ignores regular human typing inside form inputs so cashiers can search/type freely.
 */
export function useBarcodeScanner(onScan: (barcode: string) => void, enabled = true) {
  const bufferRef = useRef('');
  const lastTimeRef = useRef(0);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable;

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const now = performance.now();
      const delta = now - lastTimeRef.current;

      if (e.key === 'Enter') {
        const code = bufferRef.current.trim();
        bufferRef.current = '';
        if (code.length >= 6 && delta < 120) {
          e.preventDefault();
          onScanRef.current(code);
        }
        return;
      }

      if (e.key.length === 1) {
        if (isEditable && delta > 45) {
          bufferRef.current = '';
          return;
        }
        if (delta > 65) {
          bufferRef.current = e.key;
        } else {
          bufferRef.current += e.key;
        }
        lastTimeRef.current = now;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled]);
}
