import { useCallback, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { downloadCsvFile } from '../../services/adminService.js';
import { formatCurrency, formatNumber } from '../../utils/formatters.js';
import { CinemaRevenueChart } from '../../components/charts/CinemaRevenueChart.jsx';
import { RevenueLineChart } from '../../components/charts/RevenueLineChart.jsx';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import './ReportsPage.css';

const PERIOD_KEYS = ['day', 'week', 'month', 'year'];
const EMPTY_BRANCHES = [];

function percentChange(current, previous) {
  if (previous <= 0) return null;
  const delta = Math.round(((current - previous) / previous) * 1000) / 10;
  return Number.isFinite(delta) ? delta : null;
}

export function ReportsPage() {
  const { canReadReports, expireSession } = useAdminStore();
  const { locale, t } = useLocale();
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
      [t('reports.csv.periodSegment'), t('reports.csv.revenueVnd'), t('reports.csv.bookings'), t('reports.csv.ticketsSold')],
      sales.series.map((point) => [point.label, point.revenue, point.bookings, point.tickets])
        .concat([[t('reports.csv.total'), sales.totals.revenue, sales.totals.bookings, sales.totals.tickets]])
    );
  }, [sales, t]);

  const handleExportBranchReport = useCallback(() => {
    if (!sales) return;
    downloadCsvFile(
      'marumo-branch-performance.csv',
      [t('reports.csv.cinemaBranch'), t('reports.csv.branchCode'), t('reports.csv.revenueVnd'), t('reports.csv.confirmedBookings')],
      sales.branchRevenue.map((row) => [row.branch.name, row.branch.code, row.revenue, row.bookings])
    );
  }, [sales, t]);

  const handleExportMoviesReport = useCallback(() => {
    if (!sales) return;
    downloadCsvFile(
      'marumo-movie-sales.csv',
      [t('reports.csv.filmTitle'), t('reports.csv.genre'), t('reports.csv.ticketsSold'), t('reports.csv.grossBoxOfficeVnd')],
      sales.movies.map((row) => [row.title, row.genre ?? '', row.tickets, row.gross])
    );
  }, [sales, t]);

  const revenueDelta = sales ? percentChange(sales.totals.revenue, sales.previousTotals.revenue) : null;

  const branchChartData = useMemo(
    () => (sales ? sales.branchRevenue.map((row) => ({ id: row.branch.id, name: row.branch.name, revenue: row.revenue, bookings: row.bookings })) : []),
    [sales]
  );

  const movieColumns = [
    {
      key: 'title',
      label: t('reports.filmTitle'),
      render: (row) => (
        <div>
          <div style={{ fontWeight: 600 }}>{row.title}</div>
          <div className="meta-row">{row.genre ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'tickets',
      label: t('reports.ticketsSold'),
      align: 'right',
      render: (row) => <span className="tabular-nums">{formatNumber(row.tickets, locale)}</span>,
    },
    {
      key: 'avgPrice',
      label: t('reports.avgTicket'),
      align: 'right',
      render: (row) => (
        <span className="tabular-nums">{formatCurrency(row.tickets > 0 ? Math.round(row.gross / row.tickets) : 0)}</span>
      ),
    },
    {
      key: 'gross',
      label: t('reports.grossBoxOffice'),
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
        title={t('reports.title')}
        subtitle={t('reports.subtitle')}
        actions={
          <>
            <Button variant="secondary" onClick={handleExportBranchReport} disabled={!sales}>
              <FileSpreadsheet size={15} aria-hidden="true" />
              <span>{t('reports.exportBranchCsv')}</span>
            </Button>
            <Button variant="secondary" onClick={handleExportMoviesReport} disabled={!sales}>
              <FileSpreadsheet size={15} aria-hidden="true" />
              <span>{t('reports.exportFilmCsv')}</span>
            </Button>
            <Button variant="primary" onClick={handleExportFullReport} disabled={!sales}>
              <Download size={15} aria-hidden="true" />
              <span>{t('reports.exportPeriodReport')}</span>
            </Button>
          </>
        }
      />

      <div className="reports-filter-bar">
        <div className="reports-filter-group">
          <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            {t('reports.reportingWindow')}
          </span>
          <div className="segmented-control" role="group" aria-label={t('reports.windowAria')}>
            {PERIOD_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                className={`segmented-btn ${periodKey === key ? 'segmented-btn--active' : ''}`.trim()}
                onClick={() => changePeriod(key)}
              >
                {t(`reports.period.${key}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="reports-filter-group">
          <label htmlFor="report-branch-select" style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            {t('reports.cinemaBranch')}
          </label>
          <select
            id="report-branch-select"
            className="data-table-filter-select"
            value={branchId}
            onChange={changeBranch}
          >
            <option value="">{t('reports.allCinemaBranches')}</option>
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
          <div className="data-table-error-title">{t('reports.loadErrorTitle')}</div>
          <p className="data-table-error-text">{listError}</p>
          <Button variant="secondary" size="sm" onClick={() => refresh(periodRef.current, branchRef.current)}>
            <span>{t('common.retry')}</span>
          </Button>
        </div>
      ) : null}

      {!listError && loading ? <div className="dashboard-state-note">{t('reports.loadingNote')}</div> : null}

      {sales ? (
        <>
          <div className="reports-kpi-grid">
            <div className="summary-tile">
              <span className="summary-tile-label">{t('reports.periodRevenue', { period: t(`reports.periodNote.${sales.period}`) })}</span>
              <span className="summary-tile-value tabular-nums">{formatCurrency(sales.totals.revenue)}</span>
              <span className="summary-tile-subline tabular-nums">
                {revenueDelta === null
                  ? t('reports.previousPeriod', { value: formatCurrency(sales.previousTotals.revenue) })
                  : t('reports.deltaVsPrevious', {
                      sign: revenueDelta >= 0 ? '+' : '',
                      delta: revenueDelta,
                      previous: formatCurrency(sales.previousTotals.revenue),
                    })}
              </span>
            </div>
            <div className="summary-tile">
              <span className="summary-tile-label">{t('reports.confirmedBookings')}</span>
              <span className="summary-tile-value tabular-nums">{formatNumber(sales.totals.bookings, locale)}</span>
              <span className="summary-tile-subline tabular-nums">
                {t('reports.previousPeriod', { value: formatNumber(sales.previousTotals.bookings, locale) })}
              </span>
            </div>
            <div className="summary-tile">
              <span className="summary-tile-label">{t('reports.ticketsIssued')}</span>
              <span className="summary-tile-value tabular-nums">{formatNumber(sales.totals.tickets, locale)}</span>
              <span className="summary-tile-subline tabular-nums">
                {t('reports.previousPeriod', { value: formatNumber(sales.previousTotals.tickets, locale) })}
              </span>
            </div>
            <div className="summary-tile">
              <span className="summary-tile-label">{t('reports.avgRevenueBooking')}</span>
              <span className="summary-tile-value tabular-nums">{formatCurrency(sales.totals.avgBooking)}</span>
            </div>
          </div>

          <div className="reports-charts-grid">
            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">
                    {t('reports.revenueByPeriod', { period: t(`reports.period.${periodKey}`) })}
                  </h2>
                  <p className="chart-card-subtitle">{t('reports.revenueByPeriodSub')}</p>
                </div>
              </div>
              <RevenueLineChart data={sales.series} height={280} showPrevious={false} />
            </div>

            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">{t('reports.revenueByBranch')}</h2>
                  <p className="chart-card-subtitle">{t('reports.revenueByBranchSub')}</p>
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
            searchPlaceholder={t('reports.filterPlaceholder')}
            pageSize={6}
          />
        </>
      ) : null}
    </div>
  );
}
