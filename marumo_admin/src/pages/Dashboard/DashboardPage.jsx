import { useCallback, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Building2,
  DollarSign,
  Gift,
  Sandwich,
  Ticket,
  TrendingUp,
} from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatCompactCurrency, formatCurrency, formatDateTime, formatNumber } from '../../utils/formatters.js';
import { BookingStatusChart } from '../../components/charts/BookingStatusChart.jsx';
import { BookingVolumeChart } from '../../components/charts/BookingVolumeChart.jsx';
import { CinemaRevenueChart } from '../../components/charts/CinemaRevenueChart.jsx';
import { RevenueLineChart } from '../../components/charts/RevenueLineChart.jsx';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import './DashboardPage.css';

const WINDOW_KEYS = ['day', 'week', 'month', 'year'];
const EMPTY_BRANCHES = [];

const STATUS_COLORS = {
  PENDING_PAYMENT: '#F59E0B',
  CONFIRMED: '#2563EB',
  EXPIRED: '#9CA3AF',
  CANCELLED: '#DC2626',
};

export function DashboardPage() {
  const { canReadReports, expireSession } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const [windowKey, setWindowKey] = useState('month');
  const [branchId, setBranchId] = useState('');
  const [branches, setBranches] = useState(EMPTY_BRANCHES);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const generation = useRef(0);
  const summaryRequest = useRef(0);
  const branchesRequest = useRef(0);
  const summaryController = useRef(null);
  const branchesController = useRef(null);
  const windowRef = useRef('month');
  const branchRef = useRef('');

  const refresh = useCallback(async (nextWindow, nextBranchId) => {
    const epoch = generation.current;
    const requestId = ++summaryRequest.current;
    summaryController.current?.abort();
    const controller = new AbortController();
    summaryController.current = controller;
    setLoading(true);
    setListError('');
    try {
      const data = await adminApi.reports.summary(
        { window: nextWindow, branchId: nextBranchId || undefined },
        { signal: controller.signal }
      );
      if (epoch !== generation.current || requestId !== summaryRequest.current) return;
      setSummary(data);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== summaryRequest.current) return;
      setSummary(null);
      setListError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current && requestId === summaryRequest.current) setLoading(false);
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

  const bindDashboardPage = useCallback((node) => {
    if (!node) return undefined;
    generation.current += 1;
    setSummary(null);
    setBranches(EMPTY_BRANCHES);
    setLoading(true);
    setListError('');
    if (canReadReports) {
      refresh(windowRef.current, branchRef.current);
      refreshBranches();
    } else {
      setLoading(false);
    }
    return () => {
      generation.current += 1;
      summaryController.current?.abort();
      branchesController.current?.abort();
    };
  }, [canReadReports, refresh, refreshBranches]);

  const changeWindow = useCallback((key) => {
    setWindowKey(key);
    windowRef.current = key;
    refresh(key, branchRef.current);
  }, [refresh]);

  const changeBranch = useCallback((event) => {
    setBranchId(event.target.value);
    branchRef.current = event.target.value;
    refresh(windowRef.current, event.target.value);
  }, [refresh]);

  const statusDist = useMemo(() => {
    if (!summary) return [];
    return summary.statusDistribution
      .map((row) => ({ name: tStatus(row.status), value: row.count, color: STATUS_COLORS[row.status] || '#9CA3AF' }))
      .filter((row) => row.value > 0);
  }, [summary, tStatus]);

  const branchChartData = useMemo(
    () => (summary ? summary.branchRevenue.slice(0, 6).map((row) => ({ id: row.branch.id, name: row.branch.name, revenue: row.revenue, bookings: row.bookings })) : []),
    [summary]
  );

  const maxBranchRevenue = Math.max(1, ...(summary ? summary.branchRevenue.map((row) => row.revenue) : [1]));

  const kpiCards = summary
    ? [
        { key: 'revenue', title: t('dashboard.kpi.totalRevenue'), value: formatCompactCurrency(summary.kpis.revenue, locale), note: t(`dashboard.windowNote.${summary.window}`), icon: DollarSign, primary: true },
        { key: 'bookings', title: t('dashboard.kpi.confirmedBookings'), value: formatNumber(summary.kpis.bookings, locale), note: t(`dashboard.windowNote.${summary.window}`), icon: Ticket },
        { key: 'tickets', title: t('dashboard.kpi.ticketsSold'), value: formatNumber(summary.kpis.tickets, locale), note: t(`dashboard.windowNote.${summary.window}`), icon: TrendingUp },
        { key: 'fnb', title: t('dashboard.kpi.fnbOrders'), value: formatNumber(summary.kpis.fnbOrders, locale), note: t(`dashboard.windowNote.${summary.window}`), icon: Sandwich },
        { key: 'points', title: t('dashboard.kpi.pointsRedeemed'), value: formatNumber(summary.kpis.pointsRedeemed, locale), note: t(`dashboard.windowNote.${summary.window}`), icon: Gift },
        { key: 'branches', title: t('dashboard.kpi.activeBranches'), value: formatNumber(summary.kpis.activeBranches, locale), note: t('dashboard.activeNote'), icon: Building2 },
      ]
    : [];

  return (
    <div ref={bindDashboardPage}>
      <PageHeader
        title={t('dashboard.title')}
        subtitle={t('dashboard.subtitle')}
        actions={
          canReadReports ? (
            <Link to="/reports">
              <Button variant="secondary">
                <span>{t('dashboard.viewFullReports')}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Button>
            </Link>
          ) : null
        }
      />

      <div className="reports-filter-bar">
        <div className="reports-filter-group">
          <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            {t('dashboard.reportingPeriod')}
          </span>
          <div className="segmented-control" role="group" aria-label={t('dashboard.reportingPeriod')}>
            {WINDOW_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                className={`segmented-btn ${windowKey === key ? 'segmented-btn--active' : ''}`.trim()}
                onClick={() => changeWindow(key)}
              >
                {t(`dashboard.window.${key}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="reports-filter-group">
          <label htmlFor="dashboard-branch-select" style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            {t('dashboard.branchLabel')}
          </label>
          <select
            id="dashboard-branch-select"
            className="data-table-filter-select"
            value={branchId}
            onChange={changeBranch}
          >
            <option value="">{t('dashboard.allBranches')}</option>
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
          <div className="data-table-error-title">{t('dashboard.loadErrorTitle')}</div>
          <p className="data-table-error-text">{listError}</p>
          <Button variant="secondary" size="sm" onClick={() => refresh(windowRef.current, branchRef.current)}>
            <span>{t('common.retry')}</span>
          </Button>
        </div>
      ) : null}

      {!listError && loading ? <div className="dashboard-state-note">{t('dashboard.loadingNote')}</div> : null}

      {!listError && !loading && !summary ? (
        <div className="dashboard-state-note">{t('dashboard.emptyNote')}</div>
      ) : null}

      {summary ? (
        <>
          <section className="kpi-grid" aria-label={t('dashboard.kpiAria')}>
            {kpiCards.map((card) => {
              const Icon = card.icon;
              return (
                <article key={card.key} className="kpi-card">
                  <div className="kpi-card-top">
                    <span className="kpi-title">{card.title}</span>
                    <span className={`kpi-icon-box ${card.primary ? 'kpi-icon-box--primary' : ''}`.trim()}>
                      <Icon size={16} aria-hidden="true" />
                    </span>
                  </div>
                  <div className="kpi-value tabular-nums">{card.value}</div>
                  <div className="kpi-trend-row">
                    <span>{card.note}</span>
                  </div>
                </article>
              );
            })}
          </section>

          <section className="dashboard-grid-main">
            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">{t('dashboard.chart.revenueTitle')}</h2>
                  <p className="chart-card-subtitle tabular-nums">
                    {t('dashboard.chart.periodTotal')} <strong>{formatCurrency(summary.kpis.revenue)}</strong>
                  </p>
                </div>
                <div className="segmented-control" role="group" aria-label={t('dashboard.chart.timeframeAria')}>
                  {WINDOW_KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={`segmented-btn ${windowKey === key ? 'segmented-btn--active' : ''}`.trim()}
                      onClick={() => changeWindow(key)}
                    >
                      {t(`dashboard.window.${key}`)}
                    </button>
                  ))}
                </div>
              </div>
              <RevenueLineChart data={summary.series} height={275} showPrevious={false} />
            </div>

            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">{t('dashboard.chart.statusTitle')}</h2>
                  <p className="chart-card-subtitle">{t('dashboard.chart.statusSubtitle')}</p>
                </div>
              </div>
              <BookingStatusChart data={statusDist} height={215} />
            </div>
          </section>

          <section className="dashboard-grid-secondary">
            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">{t('dashboard.chart.volumeTitle')}</h2>
                  <p className="chart-card-subtitle">
                    {t('dashboard.chart.volumeSubtitle', { window: t(`dashboard.window.${windowKey}`) })}
                  </p>
                </div>
              </div>
              <BookingVolumeChart data={summary.series} height={260} />
            </div>

            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">{t('dashboard.chart.branchRevenueTitle')}</h2>
                  <p className="chart-card-subtitle">{t('dashboard.chart.branchRevenueSubtitle')}</p>
                </div>
                <Link to="/cinemas" style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-primary)' }}>
                  {t('dashboard.chart.allBranchesLink')}
                </Link>
              </div>
              <CinemaRevenueChart data={branchChartData} height={260} />
            </div>
          </section>

          <section className="dashboard-grid-bottom">
            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">{t('dashboard.chart.branchVolumeTitle')}</h2>
                  <p className="chart-card-subtitle">{t('dashboard.chart.branchVolumeSubtitle')}</p>
                </div>
              </div>
              <div className="branch-list">
                {summary.branchRevenue.slice(0, 5).map((row, idx) => {
                  const pct = Math.round((row.revenue / maxBranchRevenue) * 100);
                  return (
                    <div key={row.branch.id} className="branch-item">
                      <div className="branch-item-head">
                        <div>
                          <div className="branch-item-name">
                            {idx === 0
                              ? t('dashboard.topLocation', { rank: 1, name: row.branch.name })
                              : `${idx + 1}. ${row.branch.name}`}
                          </div>
                          <div className="meta-row">
                            <span className="meta-sep">{row.branch.code}</span>
                            <span className="meta-sep">·</span>
                            <span className="tabular-nums">{t('dashboard.bookingsCount', { count: formatNumber(row.bookings, locale) })}</span>
                          </div>
                        </div>
                        <span className="branch-item-rev">{formatCurrency(row.revenue)}</span>
                      </div>
                      <div className="branch-progress-track">
                        <div
                          className={`branch-progress-fill ${idx === 0 ? 'branch-progress-fill--top' : ''}`.trim()}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {summary.branchRevenue.length === 0 ? <div className="page-loading-block">{t('dashboard.noTransactions')}</div> : null}
              </div>
            </div>

            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">{t('dashboard.activityTitle')}</h2>
                  <p className="chart-card-subtitle">{t('dashboard.activitySubtitle')}</p>
                </div>
              </div>
              <div className="activity-list">
                {summary.activities.map((activity, index) => (
                  <div key={activity.id ?? `${activity.actionCode}-${activity.entityType}-${activity.entityId ?? ''}-${activity.createdAt}-${index}`} className="activity-item">
                    <div className="activity-icon activity-icon--booking">
                      <Ticket size={15} aria-hidden="true" />
                    </div>
                    <div>
                      <div className="activity-title">{activity.actionCode}</div>
                      <div className="activity-detail">
                        {activity.entityType}
                        {activity.actorEmail ? ` · ${activity.actorEmail}` : ''}
                      </div>
                      <div className="activity-time">{formatDateTime(activity.createdAt, locale)}</div>
                    </div>
                  </div>
                ))}
                {summary.activities.length === 0 ? <div className="page-loading-block">{t('dashboard.noActivities')}</div> : null}
              </div>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
