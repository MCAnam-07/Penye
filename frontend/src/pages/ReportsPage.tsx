import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
} from 'lucide-react';
import type { Costume, ReportFilter, ReportResult, ReportType } from '@/types/models';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateTimeId } from '@/utils/formatters';
import { getAllCostumesWithStock } from '@/services/costumeService';
import {
  exportReportToCsv,
  exportReportToPdf,
  exportReportToXlsx,
  formatCellForDisplay,
  generateLocalReport,
  REPORT_CATALOG,
} from '@/services/reportService';
import { StatusBadge } from '@/components/StatusBadge';

export const ReportsPage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const [costumes, setCostumes] = useState<Costume[]>([]);
  const [reportType, setReportType] = useState<ReportType>('INVENTARIS_LENGKAP');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [kategori, setKategori] = useState('');
  const [kostumId, setKostumId] = useState('');
  const [status, setStatus] = useState('');
  const [peminjam, setPeminjam] = useState('');

  const [report, setReport] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    void getAllCostumesWithStock(true).then(setCostumes);
  }, [app.dataVersion]);

  const categories = useMemo(
    () => Array.from(new Set(costumes.map((c) => c.kategori).filter(Boolean))).sort(),
    [costumes]
  );

  const activeFilter: ReportFilter = useMemo(
    () => ({
      reportType,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      kategori: kategori || undefined,
      kostumId: kostumId || undefined,
      status: status || undefined,
      peminjam: peminjam.trim() || undefined,
    }),
    [reportType, startDate, endDate, kategori, kostumId, status, peminjam]
  );

  useEffect(() => {
    let mounted = true;
    const run = async () => {
      setLoading(true);
      try {
        const res = await generateLocalReport(activeFilter);
        if (mounted) setReport(res);
      } finally {
        if (mounted) setLoading(false);
      }
    };
    void run();
    return () => {
      mounted = false;
    };
  }, [activeFilter, app.dataVersion]);

  const handleExport = (format: 'pdf' | 'csv' | 'xlsx') => {
    if (!report) return;
    try {
      if (format === 'pdf') exportReportToPdf(report);
      else if (format === 'csv') exportReportToCsv(report);
      else exportReportToXlsx(report);

      app.pushToast(
        'success',
        `Laporan diekspor (${format.toUpperCase()})`,
        `${report.title} (${report.rows.length} baris) berhasil diunduh.`
      );
    } catch (err) {
      app.pushToast('danger', 'Gagal mengekspor laporan', err instanceof Error ? err.message : String(err));
    }
  };

  const resetFilters = () => {
    setStartDate('');
    setEndDate('');
    setKategori('');
    setKostumId('');
    setStatus('');
    setPeminjam('');
  };

  const selectedMeta = REPORT_CATALOG.find((c) => c.type === reportType);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Report selector + Filter controls */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Pusat Pelaporan & Ekspor Data Kostum</h2>
            <p className="panel-subtitle">
              12 jenis laporan operasional & keuangan — mendukung pembuatan dan ekspor PDF, CSV,
              dan XLSX secara offline maupun online
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-navy btn-sm"
              disabled={!report}
              onClick={() => handleExport('pdf')}
            >
              <FileText size={14} /> Ekspor PDF
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!report}
              onClick={() => handleExport('xlsx')}
            >
              <FileSpreadsheet size={14} /> Ekspor XLSX
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!report}
              onClick={() => handleExport('csv')}
            >
              <Download size={14} /> Ekspor CSV
            </button>
          </div>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="form-grid-3">
            <div className="form-field">
              <label className="form-label" htmlFor="rep-type">
                Jenis Laporan (12 Modul)
              </label>
              <select
                id="rep-type"
                className="select"
                value={reportType}
                onChange={(e) => setReportType(e.target.value as ReportType)}
              >
                {(['Inventaris', 'Transaksi', 'Pemeliharaan'] as const).map((group) => (
                  <optgroup key={group} label={group}>
                    {REPORT_CATALOG.filter((r) => r.group === group).map((r) => (
                      <option key={r.type} value={r.type}>
                        {r.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {selectedMeta && <span className="form-hint">{selectedMeta.description}</span>}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rep-start">
                Periode Mulai
              </label>
              <input
                id="rep-start"
                type="date"
                className="input"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rep-end">
                Periode Akhir
              </label>
              <input
                id="rep-end"
                type="date"
                className="input"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rep-kat">
                Filter Kategori
              </label>
              <select
                id="rep-kat"
                className="select"
                value={kategori}
                onChange={(e) => setKategori(e.target.value)}
              >
                <option value="">Semua Kategori</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rep-kostum">
                Filter Kostum
              </label>
              <select
                id="rep-kostum"
                className="select"
                value={kostumId}
                onChange={(e) => setKostumId(e.target.value)}
              >
                <option value="">Semua Kostum</option>
                {costumes.map((c) => (
                  <option key={c.kostum_id} value={c.kostum_id}>
                    {c.kode_kostum} — {c.nama_kostum}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rep-peminjam">
                Filter Peminjam / Status
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  id="rep-peminjam"
                  className="input"
                  style={{ flex: 1 }}
                  value={peminjam}
                  onChange={(e) => setPeminjam(e.target.value)}
                  placeholder="Nama peminjam..."
                />
                <input
                  className="input"
                  style={{ width: 130 }}
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  placeholder="Status/Kondisi"
                  aria-label="Filter status"
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-icon"
                  title="Reset filter"
                  onClick={resetFilters}
                >
                  <Filter size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Report Preview */}
      {report && (
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                {report.app_name} — {report.title}
              </h2>
              <p className="panel-subtitle tabular-nums">
                {report.institution_name} · Dibuat: {formatDateTimeId(report.generated_at)} ·{' '}
                {report.rows.length} baris
              </p>
            </div>
            <StatusBadge
              tone={report.source_mode === 'SERVER_SYNCED' ? 'success' : 'warning'}
            >
              {report.source_mode === 'SERVER_SYNCED' ? (
                <>
                  <CheckCircle2 size={12} /> Data Tersinkronisasi
                </>
              ) : (
                <>
                  <AlertTriangle size={12} /> Data Lokal ({report.pending_sync_count} pending sync)
                </>
              )}
            </StatusBadge>
          </div>

          {report.source_mode === 'LOCAL_OFFLINE_UNSYNCED' && (
            <div style={{ padding: '14px 20px 0' }}>
              <div className="alert-banner warning">
                <div className="alert-banner-content">
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <strong>Penanda Data Lokal:</strong> Laporan ini dihasilkan dari cache
                    IndexedDB perangkat dengan {report.pending_sync_count} perubahan yang belum
                    tersinkronisasi ke Google Spreadsheet. Penanda ini juga tercantum otomatis pada
                    berkas PDF, CSV, dan XLSX hasil ekspor.
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Summary Strip */}
          <div className="panel-body" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
            <div
              className="kpi-secondary-row"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, Object.keys(report.summary).length)}, minmax(0, 1fr))`,
              }}
            >
              {Object.entries(report.summary).map(([label, val]) => (
                <div key={label} className="kpi-mini-tile">
                  <span className="kpi-mini-label">{label}</span>
                  <span className="kpi-mini-value">{String(val)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="table-container">
            {loading ? (
              <div className="empty-state">Menyusun laporan...</div>
            ) : report.rows.length === 0 ? (
              <div className="empty-state">
                <p className="empty-state-title">Tidak ada data yang cocok dengan filter</p>
                <span>Ubah periode, kategori, atau jenis laporan di atas.</span>
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    {report.columns.map((col) => (
                      <th
                        key={col.key}
                        className={
                          col.format === 'currency' || col.format === 'number'
                            ? 'text-right'
                            : undefined
                        }
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {report.columns.map((col) => (
                        <td
                          key={col.key}
                          className={
                            col.format === 'currency' || col.format === 'number'
                              ? 'text-right tabular-nums'
                              : col.format === 'date'
                              ? 'tabular-nums'
                              : undefined
                          }
                        >
                          {formatCellForDisplay(row[col.key], col.format)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
