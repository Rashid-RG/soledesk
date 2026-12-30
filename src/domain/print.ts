type Format = '58mm' | '80mm' | 'a4' | '50x30' | '60x40' | 'a4_grid';

// Keep paper content out of fixed dialogs and scroll containers. Thermal paper
// length and roll width come from the printer driver, with the content width set in CSS.
export function printDocument(source: HTMLElement, format: Format) {
  if (document.getElementById('sole-paper')) return;
  const style = document.createElement('style');
  const page = {
    '58mm': 'size:auto; margin:2mm', '80mm': 'size:auto; margin:2mm',
    a4: 'size:A4 portrait; margin:10mm', a4_grid: 'size:A4 portrait; margin:8mm',
    '50x30': 'size:50mm 30mm; margin:0', '60x40': 'size:60mm 40mm; margin:0',
  }[format];
  style.textContent = '@page {' + page + '}';
  const copy = source.cloneNode(true) as HTMLElement;
  copy.id = 'sole-paper';
  copy.dataset.format = format;
  document.head.appendChild(style);
  document.body.appendChild(copy);
  document.body.classList.add('printing-paper');
  const cleanup = () => {
    if (!copy.isConnected) return;
    document.body.classList.remove('printing-paper');
    copy.remove();
    style.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  try {
    window.print();
  } catch (error) {
    cleanup();
    throw error;
  }
  // A blocked dialog may never dispatch afterprint.
  setTimeout(cleanup, 60000);
}
