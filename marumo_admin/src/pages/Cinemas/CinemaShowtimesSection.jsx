import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, Edit2, RefreshCw, XCircle } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatCurrency } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import { ShowtimeFormModal, vietnamDateTime } from '../Showtimes/ShowtimeFormModal.jsx';

const SHOWTIME_STATUS_FILTER_OPTIONS = [
  'DRAFT',
  'SCHEDULED',
  'OPEN_FOR_BOOKING',
  'DELAYED',
  'SOLD_OUT',
  'CANCELLED',
  'COMPLETED',
];

export function CinemaShowtimesSection({
  branch,
  auditoriums,
  showtimes,
  showtimesStatus,
  showtimesError,
  onRetry,
  onShowtimeSaved,
}) {
  const { hasPermission, loading, refreshShowtimes, pushToast, expireSession } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const canManageShowtimes = hasPermission('showtime.create');

  const [search, setSearch] = useState('');
  const [roomFilter, setRoomFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingShowtime, setEditingShowtime] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [actionError, setActionError] = useState('');

  const hasBookableRooms = useMemo(
    () => auditoriums.some((room) => room.isActive && Number(room.capacity || 0) > 0),
    [auditoriums]
  );

  const orderedShowtimes = useMemo(
    () => [...showtimes].sort((left, right) => right.startAt.localeCompare(left.startAt) || Number(right.id) - Number(left.id)),
    [showtimes]
  );

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return orderedShowtimes.filter((showtime) => {
      if (roomFilter && showtime.auditoriumId !== roomFilter) return false;
      const statusCode = showtime.statusCode || showtime.status;
      if (statusFilter && statusCode !== statusFilter) return false;
      if (dateFilter && vietnamDateTime(showtime.startAt).slice(0, 10) !== dateFilter) return false;
      return !query || [
        showtime.movieTitle,
        showtime.versionName,
        showtime.auditoriumName,
        showtime.formatName,
        showtime.showtimeCode,
      ].some((value) => (value || '').toLowerCase().includes(query));
    });
  }, [orderedShowtimes, roomFilter, statusFilter, dateFilter, search]);

  const openCreateModal = () => {
    setActionError('');
    setEditingShowtime(null);
    setFormOpen(true);
  };

  const openEditModal = (showtime) => {
    setActionError('');
    setEditingShowtime(showtime);
    setFormOpen(true);
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    setActionError('');
    try {
      const result = await adminApi.showtimes.update(cancelTarget.id, { status: 'CANCELLED' });
      await refreshShowtimes();
      await onShowtimeSaved?.(result.showtime, 'edit');
      pushToast(t('showtimes.toastCancelled', { code: result.showtime.showtimeCode }));
      setCancelTarget(null);
    } catch (error) {
      setActionError(apiErrorMessage(error, locale));
      expireSession(error);
      setCancelTarget(null);
    } finally {
      setCancelling(false);
    }
  };

  const columns = [
    {
      key: 'movieTitle',
      label: t('showtimes.colMovieVersion'),
      sortable: true,
      sortKey: 'movieTitle',
      render: (showtime) => (
        <div>
          {canManageShowtimes ? (
            <Link to={`/showtimes/${showtime.id}`} className="movie-title cinema-branch-link">
              {showtime.movieTitle}
            </Link>
          ) : (
            <div className="movie-title">{showtime.movieTitle}</div>
          )}
          <div className="meta-row">{showtime.versionName} · {showtime.formatName}</div>
        </div>
      ),
    },
    {
      key: 'auditoriumName',
      label: t('showtimes.colRoom'),
      sortable: true,
      sortKey: 'auditoriumName',
      render: (showtime) => (
        <div>
          <div>{showtime.auditoriumName}</div>
          <div className="meta-row mono-code">{showtime.showtimeCode}</div>
        </div>
      ),
    },
    {
      key: 'startAt',
      label: t('showtimes.colSchedule'),
      sortable: true,
      sortKey: 'startAt',
      render: (showtime) => (
        <div className="tabular-nums">
          {vietnamDateTime(showtime.startAt).replace('T', ' ')}
          <div className="meta-row">{t('showtimes.toTime', { time: vietnamDateTime(showtime.endAt).replace('T', ' ') })}</div>
        </div>
      ),
    },
    {
      key: 'seatCount',
      label: t('showtimes.colInventorySeats'),
      align: 'right',
      sortable: true,
      sortKey: 'seatCount',
    },
    {
      key: 'baseTicketPrice',
      label: t('showtimes.colBasePrice'),
      align: 'right',
      sortable: true,
      sortKey: 'baseTicketPrice',
      render: (showtime) => formatCurrency(showtime.baseTicketPrice, 'VND'),
    },
    {
      key: 'statusCode',
      label: t('common.status'),
      render: (showtime) => <StatusBadge status={showtime.statusCode || showtime.status} />,
    },
  ];

  const renderShowtimeActions = canManageShowtimes
    ? (showtime) => {
        const statusCode = showtime.statusCode || showtime.status;
        if (statusCode === 'COMPLETED') return [];
        const actions = [
          {
            key: 'edit',
            label: t('showtimes.editBtn'),
            icon: Edit2,
            onClick: (row) => openEditModal(row),
          },
        ];
        if (statusCode !== 'CANCELLED') {
          actions.push({
            key: 'cancel',
            label: t('showtimes.cancelBtn'),
            icon: XCircle,
            danger: true,
            onClick: (row) => {
              setActionError('');
              setCancelTarget(row);
            },
          });
        }
        return actions;
      }
    : undefined;

  const errorMessage = showtimesStatus === 'error'
    ? (showtimesError ? apiErrorMessage(showtimesError, locale) : t('api.genericError'))
    : '';

  return (
    <section id="cinema-showtimes" className="cinema-detail-section">
      <div className="cinema-detail-section-header">
        <div>
          <h2>{t('showtimes.branchSectionTitle')}</h2>
          <p>
            {showtimesStatus === 'ready'
              ? t('showtimes.branchSectionCount', { shown: filtered.length, total: showtimes.length })
              : t('showtimes.subtitle')}
          </p>
        </div>
        <div className="cinema-rooms-controls">
          <Button
            variant="secondary"
            size="sm"
            onClick={onRetry}
            disabled={showtimesStatus === 'loading'}
          >
            <RefreshCw size={14} aria-hidden="true" /> {t('common.refresh')}
          </Button>
          {canManageShowtimes ? (
            <Button
              variant="primary"
              size="sm"
              onClick={openCreateModal}
              disabled={!hasBookableRooms || loading.movies || loading.options}
            >
              <CalendarPlus size={14} aria-hidden="true" /> {t('showtimes.scheduleBtn')}
            </Button>
          ) : null}
        </div>
      </div>

      {!canManageShowtimes ? (
        <div className="cinema-showtime-notice" role="status">{t('showtimes.readOnlyNote')}</div>
      ) : !hasBookableRooms ? (
        <div className="cinema-showtime-notice" role="status">{t('showtimes.noActiveRoomsWarning')}</div>
      ) : null}

      {actionError ? (
        <div className="cinema-inline-error" role="alert">
          <span>{actionError}</span>
          <Button variant="ghost" size="sm" onClick={() => setActionError('')}>{t('common.close')}</Button>
        </div>
      ) : null}

      <DataTable
        columns={columns}
        data={filtered}
        pageSize={8}
        searchQuery={search}
        onSearchChange={setSearch}
        searchPlaceholder={t('showtimes.searchPlaceholder')}
        isLoading={showtimesStatus === 'loading'}
        errorMessage={errorMessage}
        onRetry={onRetry}
        renderActions={renderShowtimeActions}
        emptyTitle={t('showtimes.branchSectionEmpty')}
        emptyDescription={t('showtimes.branchEmptyDescription')}
        emptyAction={
          canManageShowtimes && hasBookableRooms && !showtimes.length ? (
            <Button variant="primary" onClick={openCreateModal}>
              <CalendarPlus size={15} aria-hidden="true" /> {t('showtimes.scheduleBtn')}
            </Button>
          ) : null
        }
        filters={
          <div className="cinema-showtime-filters">
            <select
              className="data-table-filter-select"
              aria-label={t('showtimes.filterRoomAria')}
              value={roomFilter}
              onChange={(event) => setRoomFilter(event.target.value)}
            >
              <option value="">{t('showtimes.allRoomsFilter')}</option>
              {auditoriums.map((room) => (
                <option key={room.id} value={room.id}>{room.name}</option>
              ))}
            </select>
            <select
              className="data-table-filter-select"
              aria-label={t('showtimes.filterStatusAria')}
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="">{t('showtimes.allStatusesFilter')}</option>
              {SHOWTIME_STATUS_FILTER_OPTIONS.map((code) => (
                <option key={code} value={code}>{tStatus(code)}</option>
              ))}
            </select>
            <input
              className="data-table-filter-select"
              type="date"
              aria-label={t('showtimes.filterDateAria')}
              value={dateFilter}
              onChange={(event) => setDateFilter(event.target.value)}
            />
            {dateFilter ? (
              <Button variant="ghost" size="sm" onClick={() => setDateFilter('')}>
                {t('showtimes.clearDateFilter')}
              </Button>
            ) : null}
          </div>
        }
      />

      <ShowtimeFormModal
        isOpen={formOpen}
        onClose={() => setFormOpen(false)}
        initialShowtime={editingShowtime}
        fixedBranch={branch}
        branchAuditoriums={auditoriums}
        onSaved={onShowtimeSaved}
      />

      <ConfirmDialog
        isOpen={Boolean(cancelTarget)}
        onClose={() => { if (!cancelling) setCancelTarget(null); }}
        onConfirm={handleConfirmCancel}
        title={cancelTarget ? t('showtimes.cancelConfirmTitle', { code: cancelTarget.showtimeCode }) : ''}
        message={
          cancelTarget
            ? t('showtimes.cancelConfirmMessage', {
                movie: cancelTarget.movieTitle,
                time: vietnamDateTime(cancelTarget.startAt).replace('T', ' '),
                room: cancelTarget.auditoriumName,
              })
            : ''
        }
        confirmLabel={cancelling ? t('showtimes.cancelling') : t('showtimes.confirmCancelBtn')}
        variant="danger"
      />
    </section>
  );
}
