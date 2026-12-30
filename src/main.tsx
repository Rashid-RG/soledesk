import { createRoot } from 'react-dom/client';
import App from './App';
import { startLoader } from './updates/runtime';
import './index.css';

const root = createRoot(document.getElementById('root')!);

async function launch() {
  if (import.meta.env.PROD) {
    const timeout = new Promise<never>((_, reject) => setTimeout(() =>
      reject(new Error('Offline setup took too long. Check the connection and available space.')), 45000));
    root.render(<p className="p-6 text-center" role="status">Opening SoleDesk and checking offline files…</p>);
    await Promise.race([startLoader(), timeout]);
  }
  root.render(<App />);
}

void launch().catch(error => {
  if (new URL(location.href).searchParams.has('sole-try')) {
    location.replace('/?update=interrupted');
    return;
  }
  root.render(<main className="mx-auto max-w-lg p-8 space-y-4" role="alert">
    <h1 className="text-xl font-bold">Could not open SoleDesk</h1>
    <p>{error instanceof Error ? error.message : 'Check your connection and browser storage.'}</p>
    <p>Keep your site data. Clearing it can remove this shop’s local records.</p>
    <button className="bg-teal-700 text-white px-4 py-2 rounded-lg" onClick={() => location.reload()}>Try again</button>
  </main>);
});
