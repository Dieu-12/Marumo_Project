import { useCallback, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { downloadCsvFile } from '../../services/adminService.js';
import { formatCurrency, formatNumber } from '../../utils/formatters.js';
import { CinemaRevenueChart } from '../../components/charts/CinemaRevenueChart.jsx';
import { RevenueLineChart } from '../../components/charts/RevenueLineChart.jsx';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import './ReportsPage.css';

const PERIODS = [
  { key: 'day', label: 'Daily' },
  { key: 'week', label: 'Weekly' },
  { key: 'month', label: 'Monthly' },
  { key: 'year', label: 'Annual' },
];

const EMPTY_BRANCHES = [];

const PERIOD_LABELS = { day: 'hôm nay', week: '7 ngày qua', month: 'tháng này', year: 'năm nay' };

function percentChange(current, previous) {
  if (previous <= 0) return null;
  const delta = Math.round(((current - previous) / previous) * 1000) / 10;
  return Number.isFinite(delta) ? delta : null;
}

export function ReportsPage() {
  const { canReadReports, expireSession } = useAdminStore();
  const [periodKey, setPeriodKey] = useState('month');
  const [branchId, setBranchId] = useState('');
  const [branches, setBranches] = useState(EMPTY_BRANCHES);
  const [sales, setSales] = useState(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [search, setSearch] = useState('');
  const generation = useRef(0);
  const salesRequest = useRef(0);
  const branchesRequest = useRef(0);
  const salesController = useRef(null);
  const branchesController = useRef(null);
  const periodRef = useRef('month');
  const branchRef = useRef('');

  const refresh = useCallback(async (nextPeriod, nextBranchId) => {
    const epoch = generation.current;
    const requestId = ++salesRequest.current;
    salesController.current?.abort();
    const controller = new AbortController();
    salesController.current = controller;
    setLoading(true);
    setListError('');
    try {
      const data = await adminApi.reports.sales(
        { period: nextPeriod, branchId: nextBranchId || undefined },
        { signal: controller.signal }
      );
      if (epoch !== generation.current || requestId !== salesRequest.current) return;
      setSales(data);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== salesRequest.current) return;
      setSales(null);
      setListError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current && requestId === salesRequest.current) setLoading(false);
    }
  }, [expireSession]);

  const refreshBranches = useCallback(async () => {
    const epoch = generation.current;
    const requestId = ++branchesRequest.current;
    branchesController.current?.abort();
    const controller = new AbortController();
    branchesController.current = controller;
    try {
      const rows = await adminApi.reports.options({ signal: controller.signal });
      if (epoch !== generation.current || requestId !== branchesRequest.current) return;
      setBranches(rows);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== branchesRequest.current) return;
      setBranches(EMPTY_BRANCHES);
    }
  }, []);

  const bindReportsPage = useCallback((node) => {
    if (!node) return undefined;
    generation.current += 1;
    setSales(null);
    setBranches(EMPTY_BRANCHES);
    setLoading(true);
    setListError('');
    if (canReadReports) {
      refresh(periodRef.current, branchRef.current);
      refreshBranches();
    } else {
      setLoading(false);
    }
    return () => {
      generation.current += 1;
      salesController.current?.abort();
      branchesController.current?.abort();
    };
  }, [canReadReports, refresh, refreshBranches]);

  const changePeriod = useCallback((key) => {
    setPeriodKey(key);
    periodRef.current = key;
    refresh(key, branchRef.current);
  }, [refresh]);

  const changeBranch = useCallback((event) => {
    setBranchId(event.target.value);
    branchRef.current = event.target.value;
    refresh(periodRef.current, event.target.value);
  }, [refresh]);

  const handleExportFullReport = useCallback(() => {
    if (!sales) return;
    downloadCsvFile(
      `marumo-revenue-report-${sales.period}.csv`,
      ['Period Segment', 'Revenue (VND)', 'Bookings', 'Tickets Sold'],
      sales.series.map((point) => [point.label, point.revenue, point.bookings, point.tickets])
        .concat([['Total', sales.totals.revenue, sales.totals.bookings, sales.totals.tickets]])
    );
  }, [sales]);

  const handleExportBranchReport = useCallback(() => {
    if (!sales) return;
    downloadCsvFile(
      'marumo-branch-performance.csv',
      ['Cinema Branch', 'Branch Code', 'Revenue (VND)', 'Confirmed Bookings'],
      sales.branchRevenue.map((row) => [row.branch.name, row.branch.code, row.revenue, row.bookings])
    );
  }, [sales]);

  const handleExportMoviesReport = useCallback(() => {
    if (!sales) return;
    downloadCsvFile(
      'marumo-movie-sales.csv',
      ['Film Title', 'Genre', 'Tickets Sold', 'Gross Box Office (VND)'],
      sales.movies.map((row) => [row.title, row.genre ?? '', row.tickets, row.gross])
    );
  }, [sales]);

  const revenueDelta = sales ? percentChange(sales.totals.revenue, sales.previousTotals.revenue) : null;

  const branchChartData = useMemo(
    () => (sales ? sales.branchRevenue.map((row) => ({ name: row.branch.name, revenue: row.revenue })) : []),
    [sales]
  );

  const movieColumns = [
    {
      key: 'title',
      label: 'Film Title',
      render: (row) => (
        <div>
          <div style={{ fontWeight: 600 }}>{row.title}</div>
          <div className="meta-row">{row.genre ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'tickets',
      label: 'Tickets Sold',
      align: 'right',
      render: (row) => <span className="tabular-nums">{formatNumber(row.tickets)}</span>,
    },
    {
      key: 'avgPrice',
      label: 'Avg Ticket',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums">{formatCurrency(row.tickets > 0 ? Math.round(row.gross / row.tickets) : 0)}</span>
      ),
    },
    {
      key: 'gross',
      label: 'Gross Box Office',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums" style={{ fontWeight: 600 }}>
          {formatCurrency(row.gross)}
        </span>
      ),
    },
  ];

  const movieRows = useMemo(() => {
    if (!sales) return [];
    const q = search.trim().toLowerCase();
    if (!q) return sales.movies;
    return sales.movies.filter((row) => row.title.toLowerCase().includes(q) || (row.genre ?? '').toLowerCase().includes(q));
  }, [sales, search]);

  return (
    <div ref={bindReportsPage}>
      <PageHeader
        title="Revenue & Reports"
        subtitle="Doanh thu, vé bán, chi nhánh và bán phim đọc trực tiếp từ SQL, xuất CSV khớp màn hình."
        actions={
          <>
            <Button variant="secondary" onClick={handleExportBranchReport} disabled={!sales}>
              <FileSpreadsheet size={15} aria-hidden="true" />
              <span>Export Branch CSV</span>
            </Button>
            <Button variant="secondary" onClick={handleExportMoviesReport} disabled={!sales}>
              <FileSpreadsheet size={15} aria-hidden="true" />
              <span>Export Film CSV</span>
            </Button>
            <Button variant="primary" onClick={handleExportFullReport} disabled={!sales}>
              <Download size={15} aria-hidden="true" />
              <span>Export Period Report</span>
            </Button>
          </>
        }
      />

      <div className="reports-filter-bar">
        <div className="reports-filter-group">
          <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            Reporting Window:
          </span>
          <div className="segmented-control" role="group" aria-label="Report period">
            {PERIODS.map((period) => (
              <button
                key={period.key}
                type="button"
                className={`segmented-btn ${periodKey === period.key ? 'segmented-btn--active' : ''}`.trim()}
                onClick={() => changePeriod(period.key)}
              >
                {period.label}
              </button>
            ))}
          </div>
        </div>

        <div className="reports-filter-group">
          <label htmlFor="report-branch-select" style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            Cinema Branch:
          </label>
          <select
            id="report-branch-select"
            className="data-table-filter-select"
            value={branchId}
            onChange={changeBranch}
          >
            <option value="">All Cinema Branches</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {listError ? (
        <div className="data-table-error" role="alert">
          <div className="data-table-error-title">Không tải được báo cáo</div>
          <p className="data-table-error-text">{listError}</p>
          <Button variant="secondary" size="sm" onClick={() => refresh(periodRef.current, branchRef.current)}>
            <span>Thử lại</span>
          </Button>
        </div>
      ) : null}

      {!listError && loading ? <div className="dashboard-state-note">Đang tải báo cáo…</div> : null}

      {sales ? (
        <>
          <div className="reports-kpi-grid">
            <div className="summary-tile">
              <span className="summary-tile-label">Period Revenue ({PERIOD_LABELS[sales.period]})</span>
              <span className="summary-tile-value tabular-nums">{formatCurrency(sales.totals.revenue)}</span>
              <span className="summary-tile-subline tabular-nums">
                {revenueDelta === null
                  ? `Kỳ trước: ${formatCurrency(sales.previousTotals.revenue)}`
                  : `${revenueDelta >= 0 ? '+' : ''}${revenueDelta}% so với kỳ trước (${formatCurrency(sales.previousTotals.revenue)})`}
              </span>
            </div>
            <div className="summary-tile">
              <span className="summary-tile-label">Confirmed Bookings</span>
              <span className="summary-tile-value tabular-nums">{formatNumber(sales.totals.bookings)}</span>
              <span className="summary-tile-subline tabular-nums">
                Kỳ trước: {formatNumber(sales.previousTotals.bookings)}
              </span>
            </div>
            <div className="summary-tile">
              <span className="summary-tile-label">Tickets Issued</span>
              <span className="summary-tile-value tabular-nums">{formatNumber(sales.totals.tickets)}</span>
              <span className="summary-tile-subline tabular-nums">
                Kỳ trước: {formatNumber(sales.previousTotals.tickets)}
              </span>
            </div>
            <div className="summary-tile">
              <span className="summary-tile-label">Avg Revenue / Booking</span>
              <span className="summary-tile-value tabular-nums">{formatCurrency(sales.totals.avgBooking)}</span>
            </div>
          </div>

          <div className="reports-charts-grid">
            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">
                    Revenue by Period ({PERIODS.find((period) => period.key === periodKey)?.label || periodKey})
                  </h2>
                  <p className="chart-card-subtitle">Doanh thu giao dịch thành công theo bucket kỳ</p>
                </div>
              </div>
              <RevenueLineChart data={sales.series} height={280} showPrevious={false} />
            </div>

            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">Revenue by Cinema Branch</h2>
                  <p className="chart-card-subtitle">Booking và F&B gộp theo chi nhánh</p>
                </div>
              </div>
              <CinemaRevenueChart data={branchChartData} height={280} />
            </div>
          </div>

          <DataTable
            columns={movieColumns}
            data={movieRows}
            searchQuery={search}
            onSearchChange={setSearch}
            searchPlaceholder="Filter ticket sales report by film..."
            pageSize={6}
          />
        </>
      ) : null}
    </div>
  );
}
