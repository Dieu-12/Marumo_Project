import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Edit2, RefreshCw, XCircle } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatCurrency, formatDateTime, formatNumber } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import { ShowtimeFormModal, vietnamDateTime } from './ShowtimeFormModal.jsx';
import './ShowtimeDetailPage.css';

const SEAT_STATUS_FILTERS = ['AVAILABLE', 'HELD', 'BOOKED', 'SOLD', 'BLOCKED', 'UNAVAILABLE'];

function ShowtimeDetailContent({ showtimeId }) {
  const {
    canReadMovies,
    canReadCinemas,
    canCreateShowtimes,
    refreshShowtimes,
    pushToast,
    expireSession,
  } = useAdminStore();
  const { locale, t, tStatus } = useLocale();

  const [showtime, setShowtime] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState('');
  const [seatSearch, setSeatSearch] = useState('');
  const [seatStatusFilter, setSeatStatusFilter] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const lifecycle = useRef(0);
  const requestController = useRef(null);

  const loadShowtime = useCallback(async () => {
    const epoch = lifecycle.current;
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    setStatus('loading');
    setError(null);
    try {
      const data = await adminApi.showtimes.get(showtimeId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setShowtime(data.showtime);
      setStatus('ready');
    } catch (err) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setError(err);
      setStatus('error');
      expireSession(err);
    }
  }, [showtimeId, expireSession]);

  const bindShowtimeDetail = useCallback((node) => {
    if (!node) return undefined;
    lifecycle.current += 1;
    loadShowtime();
    return () => {
      lifecycle.current += 1;
      requestController.current?.abort();
      requestController.current = null;
    };
  }, [loadShowtime]);

  const seats = useMemo(() => showtime?.seats ?? [], [showtime]);
  const scheduleChanges = useMemo(() => showtime?.scheduleChanges ?? [], [showtime]);

  const seatCounts = useMemo(() => {
    let available = 0;
    let occupied = 0;
    seats.forEach((seat) => {
      if (seat.status === 'AVAILABLE') available += 1;
      else if (seat.status === 'HELD' || seat.status === 'BOOKED' || seat.status === 'SOLD') occupied += 1;
    });
    return { available, occupied };
  }, [seats]);

  const filteredSeats = useMemo(() => {
    const query = seatSearch.trim().toLowerCase();
    return seats.filter((seat) => {
      if (seatStatusFilter && seat.status !== seatStatusFilter) return false;
      if (!query) return true;
      return [seat.code, seat.rowLabel, seat.typeName, seat.typeCode]
        .some((value) => String(value ?? '').toLowerCase().includes(query));
    });
  }, [seats, seatSearch, seatStatusFilter]);

  const handleConfirmCancel = async () => {
    if (!showtime || cancelling) return;
    setCancelling(true);
    setActionError('');
    try {
      const result = await adminApi.showtimes.update(showtime.id, { status: 'CANCELLED' });
      await refreshShowtimes();
      await loadShowtime();
      pushToast(t('showtimes.toastCancelled', { code: result.showtime.showtimeCode }));
      setCancelOpen(false);
    } catch (err) {
      setActionError(apiErrorMessage(err, locale));
      expireSession(err);
      setCancelOpen(false);
    } finally {
      setCancelling(false);
    }
  };

  const seatColumns = [
    {
      key: 'code',
      label: t('showtimes.colSeatCode'),
      sortable: true,
      sortKey: 'code',
      render: (seat) => <span className="mono-code" style={{ fontWeight: 600 }}>{seat.code}</span>,
    },
    { key: 'rowLabel', label: t('showtimes.colSeatRow'), sortable: true, sortKey: 'rowLabel' },
    { key: 'typeName', label: t('showtimes.colSeatType'), sortable: true, sortKey: 'typeName' },
    {
      key: 'basePrice',
      label: t('showtimes.colBaseSeatPrice'),
      align: 'right',
      sortable: true,
      sortKey: 'basePrice',
      render: (seat) => <span className="tabular-nums">{formatCurrency(seat.basePrice, 'VND')}</span>,
    },
    {
      key: 'finalPrice',
      label: t('showtimes.colFinalSeatPrice'),
      align: 'right',
      sortable: true,
      sortKey: 'finalPrice',
      render: (seat) => <strong className="tabular-nums">{formatCurrency(seat.finalPrice, 'VND')}</strong>,
    },
    {
      key: 'status',
      label: t('common.status'),
      sortable: true,
      sortKey: 'status',
      render: (seat) => <StatusBadge status={seat.status} />,
    },
  ];

  const changeColumns = [
    {
      key: 'changeType',
      label: t('showtimes.colChangeType'),
      render: (change) => <StatusBadge status={change.changeType} />,
    },
    {
      key: 'oldStartAt',
      label: t('showtimes.colOldTime'),
      render: (change) => (
        <div className="tabular-nums">
          {change.oldStartAt ? vietnamDateTime(change.oldStartAt).replace('T', ' ') : '—'}
          {change.oldStatusCode ? <div className="meta-row">{tStatus(change.oldStatusCode)}</div> : null}
        </div>
      ),
    },
    {
      key: 'newStartAt',
      label: t('showtimes.colNewTime'),
      render: (change) => (
        <div className="tabular-nums">
          {change.newStartAt ? vietnamDateTime(change.newStartAt).replace('T', ' ') : '—'}
          {change.newStatusCode ? <div className="meta-row">{tStatus(change.newStatusCode)}</div> : null}
        </div>
      ),
    },
    { key: 'changedByName', label: t('showtimes.colChangedBy'), render: (change) => change.changedByName || '—' },
    { key: 'changedAt', label: t('showtimes.colChangedAt'), render: (change) => formatDateTime(change.changedAt, locale) },
    { key: 'reason', label: t('showtimes.colChangeReason'), render: (change) => change.reason || '—' },
  ];

  const showtimeStatus = showtime ? (showtime.statusCode || showtime.status) : '';
  const canModify = canCreateShowtimes && showtime && showtimeStatus !== 'COMPLETED';
  const salesWindowText = showtime
    ? (showtime.salesOpenAt || showtime.salesCloseAt)
      ? `${showtime.salesOpenAt ? vietnamDateTime(showtime.salesOpenAt).replace('T', ' ') : '—'} → ${showtime.salesCloseAt ? vietnamDateTime(showtime.salesCloseAt).replace('T', ' ') : '—'}`
      : '—'
    : '—';

  return (
    <div ref={bindShowtimeDetail}>
      <div className="showtime-detail-breadcrumb">
        <Link to="/showtimes" className="showtime-back-link">
          <ArrowLeft size={15} aria-hidden="true" />
          <span>{t('showtimes.backToList')}</span>
        </Link>
      </div>

      {status === 'loading' && !showtime ? (
        <div className="surface-card showtime-detail-loading" role="status">
          {t('showtimes.loadingDetails')}
        </div>
      ) : null}

      {status === 'error' && !showtime ? (
        <div className="showtime-inline-error" role="alert">
          <span>{error ? apiErrorMessage(error, locale) : t('api.genericError')}</span>
          <Button variant="secondary" size="sm" onClick={loadShowtime}>
            <RefreshCw size={14} aria-hidden="true" /> {t('common.refresh')}
          </Button>
        </div>
      ) : null}

      {showtime ? (
        <>
          <PageHeader
            title={`${showtime.movieTitle} (${showtime.showtimeCode})`}
            subtitle={`${showtime.branchName} · ${showtime.auditoriumName} · ${showtime.versionName}`}
            actions={
              <>
                <Button variant="secondary" size="sm" onClick={loadShowtime} disabled={status === 'loading'}>
                  <RefreshCw size={14} aria-hidden="true" /> {t('common.refresh')}
                </Button>
                {canModify ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setActionError('');
                      setFormOpen(true);
                    }}
                  >
                    <Edit2 size={14} aria-hidden="true" /> {t('showtimes.editBtn')}
                  </Button>
                ) : null}
                {canModify && showtimeStatus !== 'CANCELLED' ? (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setActionError('');
                      setCancelOpen(true);
                    }}
                  >
                    <XCircle size={14} aria-hidden="true" /> {t('showtimes.cancelBtn')}
                  </Button>
                ) : null}
              </>
            }
          />

          {error ? (
            <div className="showtime-inline-error" role="alert">
              <span>{apiErrorMessage(error, locale)}</span>
              <Button variant="secondary" size="sm" onClick={loadShowtime}>{t('common.refresh')}</Button>
            </div>
          ) : null}

          {actionError ? (
            <div className="showtime-inline-error" role="alert">
              <span>{actionError}</span>
              <Button variant="ghost" size="sm" onClick={() => setActionError('')}>{t('common.close')}</Button>
            </div>
          ) : null}

          <div className="showtime-detail-summary-strip">
            <div className="showtime-summary-tile">
              <span className="showtime-summary-tile-label">{t('showtimes.tileSeatsInventory')}</span>
              <span className="showtime-summary-tile-value tabular-nums">
                {formatNumber(showtime.seatCount ?? seats.length, locale)}
              </span>
            </div>
            <div className="showtime-summary-tile">
              <span className="showtime-summary-tile-label">{t('showtimes.tileAvailableSeats')}</span>
              <span className="showtime-summary-tile-value tabular-nums">
                {formatNumber(seatCounts.available, locale)}
              </span>
            </div>
            <div className="showtime-summary-tile">
              <span className="showtime-summary-tile-label">{t('showtimes.tileOccupiedSeats')}</span>
              <span className="showtime-summary-tile-value tabular-nums">
                {formatNumber(seatCounts.occupied, locale)}
              </span>
            </div>
            <div className="showtime-summary-tile">
              <span className="showtime-summary-tile-label">{t('showtimes.tileBasePrice')}</span>
              <span className="showtime-summary-tile-value tabular-nums">
                {formatCurrency(showtime.baseTicketPrice, 'VND')}
              </span>
            </div>
          </div>

          <section className="surface-card showtime-info-card">
            <div className="showtime-detail-kv-grid">
              <div className="showtime-detail-kv">
                <span className="showtime-detail-kv-label">{t('showtimes.colCode')}</span>
                <span className="showtime-detail-kv-value mono-code">{showtime.showtimeCode}</span>
              </div>
              <div className="showtime-detail-kv">
                <span className="showtime-detail-kv-label">{t('common.status')}</span>
                <div><StatusBadge status={showtimeStatus} /></div>
              </div>
              <div className="showtime-detail-kv">
                <span className="showtime-detail-kv-label">{t('showtimes.movieVersionLabel')}</span>
                <span className="showtime-detail-kv-value">
                  {canReadMovies && showtime.movieId ? (
                    <Link to={`/movies/${showtime.movieId}`} className="showtime-entity-link">
                      {showtime.movieTitle}
                    </Link>
                  ) : showtime.movieTitle}
                </span>
                <span className="meta-row">{showtime.versionName} · {showtime.formatName}</span>
              </div>
              <div className="showtime-detail-kv">
                <span className="showtime-detail-kv-label">{t('showtimes.cinemaRoomLabel')}</span>
                <span className="showtime-detail-kv-value">
                  {canReadCinemas && showtime.branchId ? (
                    <Link to={`/cinemas/${showtime.branchId}`} className="showtime-entity-link">
                      {showtime.branchName}
                    </Link>
                  ) : showtime.branchName}
                </span>
                <span className="meta-row">{showtime.auditoriumName}</span>
              </div>
              <div className="showtime-detail-kv">
                <span className="showtime-detail-kv-label">{t('showtimes.scheduleWindowLabel')}</span>
                <span className="showtime-detail-kv-value tabular-nums">
                  {vietnamDateTime(showtime.startAt).replace('T', ' ')}
                </span>
                <span className="meta-row tabular-nums">
                  {t('showtimes.toTime', { time: vietnamDateTime(showtime.endAt).replace('T', ' ') })}
                </span>
              </div>
              <div className="showtime-detail-kv">
                <span className="showtime-detail-kv-label">{t('showtimes.buffersLabel')}</span>
                <span className="showtime-detail-kv-value">
                  {t('showtimes.buffersValue', {
                    prep: showtime.preparationMinutes,
                    cleanup: showtime.cleanupMinutes,
                  })}
                </span>
              </div>
              <div className="showtime-detail-kv">
                <span className="showtime-detail-kv-label">{t('showtimes.salesWindowLabel')}</span>
                <span className="showtime-detail-kv-value tabular-nums">{salesWindowText}</span>
              </div>
              <div className="showtime-detail-kv">
                <span className="showtime-detail-kv-label">{t('showtimes.updatedAtLabel')}</span>
                <span className="showtime-detail-kv-value">{formatDateTime(showtime.updatedAt, locale)}</span>
              </div>
            </div>
          </section>

          <section className="showtime-detail-section">
            <div className="showtime-detail-section-header">
              <div>
                <h2>{t('showtimes.seatsSectionTitle')}</h2>
                <p>{t('showtimes.seatsSectionSubtitle', { shown: filteredSeats.length, total: seats.length })}</p>
              </div>
            </div>
            <DataTable
              columns={seatColumns}
              data={filteredSeats}
              pageSize={15}
              searchQuery={seatSearch}
              onSearchChange={setSeatSearch}
              searchPlaceholder={t('showtimes.searchSeatsPlaceholder')}
              isLoading={status === 'loading'}
              emptyTitle={t('showtimes.emptySeatsTitle')}
              emptyDescription={t('showtimes.emptySeatsDesc')}
              filters={
                <select
                  className="data-table-filter-select"
                  aria-label={t('showtimes.filterSeatStatusAria')}
                  value={seatStatusFilter}
                  onChange={(event) => setSeatStatusFilter(event.target.value)}
                >
                  <option value="">{t('showtimes.allSeatStatusesFilter')}</option>
                  {SEAT_STATUS_FILTERS.map((code) => (
                    <option key={code} value={code}>{tStatus(code)}</option>
                  ))}
                </select>
              }
            />
          </section>

          <section className="showtime-detail-section">
            <div className="showtime-detail-section-header">
              <div>
                <h2>{t('showtimes.changesSectionTitle')}</h2>
                <p>{t('showtimes.changesSectionSubtitle')}</p>
              </div>
            </div>
            <DataTable
              columns={changeColumns}
              data={scheduleChanges}
              pageSize={10}
              isLoading={status === 'loading'}
              emptyTitle={t('showtimes.emptyChangesTitle')}
              emptyDescription={t('showtimes.emptyChangesDesc')}
            />
          </section>

          <ShowtimeFormModal
            isOpen={formOpen}
            onClose={() => setFormOpen(false)}
            initialShowtime={showtime}
            onSaved={async () => {
              await loadShowtime();
            }}
          />

          <ConfirmDialog
            isOpen={cancelOpen}
            onClose={() => { if (!cancelling) setCancelOpen(false); }}
            onConfirm={handleConfirmCancel}
            title={t('showtimes.cancelConfirmTitle', { code: showtime.showtimeCode })}
            message={t('showtimes.cancelConfirmMessage', {
              movie: showtime.movieTitle,
              time: vietnamDateTime(showtime.startAt).replace('T', ' '),
              room: showtime.auditoriumName,
            })}
            confirmLabel={cancelling ? t('showtimes.cancelling') : t('showtimes.confirmCancelBtn')}
            variant="danger"
          />
        </>
      ) : null}
    </div>
  );
}

export function ShowtimeDetailPage() {
  const { showtimeId } = useParams();
  return <ShowtimeDetailContent key={showtimeId} showtimeId={showtimeId} />;
}
