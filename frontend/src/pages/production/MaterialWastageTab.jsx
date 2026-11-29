import { useState } from 'react';
import { useApi } from '../../components/useApi';
import Table from '../../components/Table';
import DateFilterBar, { defaultDateRange } from '../../components/DateFilterBar';
import { WASTAGE_STAGES } from './BatchPanels';

// Raw material lost per material over the chosen period (recorded per material when a batch is completed):
// what the output needed, what was lost on top, and the loss %. Plus where it was lost and which batches.
const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });
const stageName = (s) => (WASTAGE_STAGES.find(([k]) => k === s) || [null, s === 'unspecified' ? 'Not given' : s])[1];

export default function MaterialWastageTab() {
  const [dateRange, setDateRange] = useState(defaultDateRange());
  const { rows: data, error, loading } = useApi(`/production/material-wastage?from=${dateRange.from}&to=${dateRange.to}`, [dateRange.from, dateRange.to]);
  const materials = data?.materials || [];

  const columns = [
    { key: 'product_name', header: 'Material' },
    { key: 'batches', header: 'Batches' },
    { key: 'standard_qty', header: 'Needed for output', render: (r) => `${fmt(r.standard_qty)} ${r.unit || ''}` },
    { key: 'wasted_qty', header: 'Lost / damaged', render: (r) => `${fmt(r.wasted_qty)} ${r.unit || ''}` },
    { key: 'used_qty', header: 'Total used', render: (r) => `${fmt(r.used_qty)} ${r.unit || ''}` },
    { key: 'wasted_pct', header: 'Loss %', render: (r) => (r.wasted_pct == null ? '—' : `${Number(r.wasted_pct).toFixed(2)}%`) }
  ];
  const stageColumns = [
    { key: 'stage', header: 'Stage', render: (r) => stageName(r.stage) },
    { key: 'product_name', header: 'Material' },
    { key: 'wasted_qty', header: 'Lost', render: (r) => `${fmt(r.wasted_qty)} ${r.unit || ''}` }
  ];
  const batchColumns = [
    { key: 'batch_number', header: 'Batch' },
    { key: 'end_time', header: 'Completed', render: (r) => (r.end_time ? new Date(r.end_time).toLocaleDateString() : '—') },
    { key: 'product_name', header: 'Material' },
    { key: 'wasted_qty', header: 'Lost', render: (r) => `${fmt(r.wasted_qty)} ${r.unit || ''} of ${fmt(Number(r.standard_qty) + Number(r.wasted_qty))}` },
    { key: 'wastage_stage', header: 'Stage', render: (r) => (r.wastage_stage ? stageName(r.wastage_stage) : '—') },
    { key: 'wastage_reason', header: 'Reason', render: (r) => r.wastage_reason || '—' }
  ];

  return (
    <div>
      <div className="toolbar"><DateFilterBar value={dateRange} onChange={setDateRange} columns={columns} rows={materials} title="Material Wastage" /></div>
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="card">
        <h3>Material loss by material — {dateRange.label}</h3>
        <p className="muted" style={{ fontSize: 12 }}>Counts batches completed with per-material recording. Loss % = lost ÷ total used.</p>
        <Table columns={columns} rows={materials} emptyText={loading ? 'Loading…' : 'No material use recorded in this period.'} sortable />
      </div>
      <div className="card">
        <h3>Where it was lost</h3>
        <Table columns={stageColumns} rows={data?.stages || []} emptyText={loading ? 'Loading…' : 'No material lost in this period.'} />
      </div>
      <div className="card">
        <h3>Batches with material lost</h3>
        <Table columns={batchColumns} rows={data?.batches || []} emptyText={loading ? 'Loading…' : 'No material lost in this period.'} searchable pageSize={15} />
      </div>
    </div>
  );
}
