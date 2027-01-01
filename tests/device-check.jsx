import React from 'react';
import {createRoot} from 'react-dom/client';
import {DeviceTrial} from '../src/components/DeviceTrial';

createRoot(document.getElementById('root')).render(<>
  <header className="trial-heading">
    <div className="mx-auto max-w-3xl px-4">
      <p className="font-semibold text-sm">SoleDesk · RS Nextward · {__SOLE_VERSION__}</p>
      <h1 className="font-bold text-2xl mt-2">Check your counter</h1>
      <p className="mt-2">Offline TEST · No installation or shop sign-in needed. Use sample paper and practice cash only.</p>
      <details className="mt-3">
        <summary className="font-semibold cursor-pointer">Before testing on the Dell</summary>
        <p className="mt-2">Wait until business applications are safely closed before putting Windows to sleep. Never interrupt a live shift. Leave network and power settings unchanged.</p>
        <p className="mt-2">This file checks equipment without opening a shop database. For the separate practice sale and backup comparison, use Settings → Shop trial on an isolated SoleDesk TEST profile.</p>
      </details>
    </div>
  </header>
  <div className="p-4 mx-auto max-w-3xl"><DeviceTrial/></div>
</>);
