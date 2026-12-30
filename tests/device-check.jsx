import React from 'react';
import {createRoot} from 'react-dom/client';
import {DeviceTrial} from '../src/components/DeviceTrial';

createRoot(document.getElementById('root')).render(<>
  <header className="p-6 bg-teal-950 text-white">
    <p className="text-sm font-semibold">SOLEDESK · {__SOLE_VERSION__} · OFFLINE TEST</p>
    <h1 className="font-bold text-2xl mt-2">Check your counter</h1>
    <p className="mt-2">Sample data only. This page runs without opening a shop or connecting to the internet.</p>
  </header>
  <div className="p-4 mx-auto max-w-3xl"><DeviceTrial/></div>
</>);
