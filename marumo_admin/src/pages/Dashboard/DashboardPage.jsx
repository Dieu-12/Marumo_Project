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
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatCompactCurrency, formatCurrency, formatNumber } from '../../utils/formatters.js';
import { BookingStatusChart } from '../../components/charts/BookingStatusChart.jsx';
import { BookingVolumeChart } from '../../components/charts/BookingVolumeChart.jsx';
import { CinemaRevenueChart } from '../../components/charts/CinemaRevenueChart.jsx';
import { RevenueLineChart } from '../../components/charts/RevenueLineChart.jsx';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import './DashboardPage.css';

const WINDOW_OPTIONS = [
  { key: 'day', label: 'Day' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'year', label: 'Year' },
];

const EMPTY_BRANCHES = [];

const STATUS_META = {
  PENDING_PAYMENT: { label: 'Chờ thanh toán', color: '#F59E0B' },
  CONFIRMED: { label: 'Đã xác nhận', color: '#2563EB' },
  EXPIRED: { label: 'Đã hết hạn', color: '#9CA3AF' },
  CANCELLED: { label: 'Đã hủy', color: '#DC2626' },
};

const WINDOW_LABELS = { day: 'hôm nay', week: '7 ngày qua', month: 'tháng này', year: 'năm nay' };

export function DashboardPage() {
  const { canReadReports, expireSession } = useAdminStore();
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
      .map((row) => ({ name: STATUS_META[row.status].label, value: row.count, color: STATUS_META[row.status].color }))
      .filter((row) => row.value > 0);
  }, [summary]);

  const branchChartData = useMemo(
    () => (summary ? summary.branchRevenue.slice(0, 6).map((row) => ({ name: row.branch.name, revenue: row.revenue })) : []),
    [summary]
  );

  const maxBranchRevenue = Math.max(1, ...(summary ? summary.branchRevenue.map((row) => row.revenue) : [1]));

  const kpiCards = summary
    ? [
        { title: 'Total Revenue', value: formatCompactCurrency(summary.kpis.revenue), note: WINDOW_LABELS[summary.window], icon: DollarSign, primary: true },
        { title: 'Confirmed Bookings', value: formatNumber(summary.kpis.bookings), note: WINDOW_LABELS[summary.window], icon: Ticket },
        { title: 'Tickets Sold', value: formatNumber(summary.kpis.tickets), note: WINDOW_LABELS[summary.window], icon: TrendingUp },
        { title: 'F&B Orders', value: formatNumber(summary.kpis.fnbOrders), note: WINDOW_LABELS[summary.window], icon: Sandwich },
        { title: 'Points Redeemed', value: formatNumber(summary.kpis.pointsRedeemed), note: WINDOW_LABELS[summary.window], icon: Gift },
        { title: 'Active Branches', value: formatNumber(summary.kpis.activeBranches), note: 'đang hoạt động', icon: Building2 },
      ]
    : [];

  return (
    <div ref={bindDashboardPage}>
      <PageHeader
        title="Operations Overview"
        subtitle="Box office, ticket volume, F&B and loyalty performance read from SQL."
        actions={
          canReadReports ? (
            <Link to="/reports">
              <Button variant="secondary">
                <span>View Full Reports</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Button>
            </Link>
          ) : null
        }
      />

      <div className="reports-filter-bar">
        <div className="reports-filter-group">
          <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            Kỳ báo cáo:
          </span>
          <div className="segmented-control" role="group" aria-label="Kỳ báo cáo">
            {WINDOW_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                className={`segmented-btn ${windowKey === option.key ? 'segmented-btn--active' : ''}`.trim()}
                onClick={() => changeWindow(option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="reports-filter-group">
          <label htmlFor="dashboard-branch-select" style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            Chi nhánh:
          </label>
          <select
            id="dashboard-branch-select"
            className="data-table-filter-select"
            value={branchId}
            onChange={changeBranch}
          >
            <option value="">Tất cả chi nhánh</option>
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
          <div className="data-table-error-title">Không tải được số liệu báo cáo</div>
          <p className="data-table-error-text">{listError}</p>
          <Button variant="secondary" size="sm" onClick={() => refresh(windowRef.current, branchRef.current)}>
            <span>Thử lại</span>
          </Button>
        </div>
      ) : null}

      {!listError && loading ? <div className="dashboard-state-note">Đang tải số liệu báo cáo…</div> : null}

      {!listError && !loading && !summary ? (
        <div className="dashboard-state-note">Không có dữ liệu báo cáo.</div>
      ) : null}

      {summary ? (
        <>
          <section className="kpi-grid" aria-label="Key performance indicators">
            {kpiCards.map((card) => {
              const Icon = card.icon;
              return (
                <article key={card.title} className="kpi-card">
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
                  <h2 className="chart-card-title">Revenue Analytics</h2>
                  <p className="chart-card-subtitle tabular-nums">
                    Tổng kỳ: <strong>{formatCurrency(summary.kpis.revenue)}</strong>
                  </p>
                </div>
                <div className="segmented-control" role="group" aria-label="Revenue timeframe">
                  {WINDOW_OPTIONS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      className={`segmented-btn ${windowKey === option.key ? 'segmented-btn--active' : ''}`.trim()}
                      onClick={() => changeWindow(option.key)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
              <RevenueLineChart data={summary.series} height={275} showPrevious={false} />
            </div>

            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">Booking Status Distribution</h2>
                  <p className="chart-card-subtitle">Đơn tạo trong kỳ theo trạng thái hiện tại</p>
                </div>
              </div>
              <BookingStatusChart data={statusDist} height={215} />
            </div>
          </section>

          <section className="dashboard-grid-secondary">
            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">Booking Volume &amp; Ticket Sales</h2>
                  <p className="chart-card-subtitle">
                    Đơn xác nhận so với vé bán theo kỳ ({windowKey})
                  </p>
                </div>
              </div>
              <BookingVolumeChart data={summary.series} height={260} />
            </div>

            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">Cinema Branch Revenue</h2>
                  <p className="chart-card-subtitle">Doanh thu giao dịch thành công theo chi nhánh</p>
                </div>
                <Link to="/cinemas" style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-primary)' }}>
                  All Branches
                </Link>
              </div>
              <CinemaRevenueChart data={branchChartData} height={260} />
            </div>
          </section>

          <section className="dashboard-grid-bottom">
            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">Branch Revenue &amp; Volume</h2>
                  <p className="chart-card-subtitle">Doanh thu và đơn xác nhận theo chi nhánh trong kỳ</p>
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
                            {idx === 0 ? `1. ${row.branch.name} (Top Location)` : `${idx + 1}. ${row.branch.name}`}
                          </div>
                          <div className="meta-row">
                            <span className="meta-sep">{row.branch.code}</span>
                            <span className="meta-sep">·</span>
                            <span className="tabular-nums">{formatNumber(row.bookings)} bookings</span>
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
                {summary.branchRevenue.length === 0 ? <div className="page-loading-block">Không có giao dịch trong kỳ.</div> : null}
              </div>
            </div>

            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2 className="chart-card-title">Recent Operations Activity</h2>
                  <p className="chart-card-subtitle">Ghi audit mới nhất trong phạm vi của bạn</p>
                </div>
              </div>
              <div className="activity-list">
                {summary.activities.map((activity) => (
                  <div key={`${activity.actionCode}-${activity.entityId ?? ''}-${activity.createdAt}`} className="activity-item">
                    <div className="activity-icon activity-icon--booking">
                      <Ticket size={15} aria-hidden="true" />
                    </div>
                    <div>
                      <div className="activity-title">{activity.actionCode}</div>
                      <div className="activity-detail">
                        {activity.entityType}
                        {activity.actorEmail ? ` · ${activity.actorEmail}` : ''}
                      </div>
                      <div className="activity-time">{new Date(activity.createdAt).toLocaleString('vi-VN')}</div>
                    </div>
                  </div>
                ))}
                {summary.activities.length === 0 ? <div className="page-loading-block">Chưa có ghi audit nào.</div> : null}
              </div>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
