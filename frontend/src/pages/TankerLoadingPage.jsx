import { useState } from 'react';
import TruckLoadsTab from './sales/TruckLoadsTab';
import TruckCartonsTab from './sales/TruckCartonsTab';

// Warehouse and Data Entry staff work with tanker loading here without needing the Sales & Distribution console:
// the Storekeeper opens a Route Session (Load Tanker) and the Data Entry Operator closes it (Reconcile / Complete).
// What each person can do is decided inside TruckLoadsTab by role, and enforced again by the API.
// The second tab is the bottled water on the trucks: loading cartons, and receiving back what is left. The third is the same for ice.
const TABS = [['tanker', 'Tanker (liters)'], ['cartons', 'Truck cartons (bottled water)'], ['ice', 'Ice']];

export default function TankerLoadingPage() {
  const [tab, setTab] = useState('tanker');
  return (
    <div>
      <div className="page-header"><h1>Tanker Loading</h1></div>
      <div className="tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>))}
      </div>
      {tab === 'tanker' ? (
        <>
          <p className="muted" style={{ marginBottom: 14 }}>
            Storekeepers load a tanker from the Finished Water Warehouse; Data Entry closes the route session by reconciling the water left on the truck.
            The person who loaded a truck cannot close that session.
          </p>
          <TruckLoadsTab />
        </>
      ) : tab === 'ice' ? <TruckCartonsTab kind="ice" /> : <TruckCartonsTab />}
    </div>
  );
}
