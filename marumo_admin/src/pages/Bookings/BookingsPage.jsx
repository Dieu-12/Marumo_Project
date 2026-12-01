import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, Eye, RefreshCw, XCircle } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatCurrency, formatDateTime } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import { BookingCancelModal } from './BookingCancelModal.jsx';
import './BookingsPage.css';

const EMPTY_OPTIONS = { branches: [], bookingStatuses: [], paymentStatuses: [] };

function csvText(value) {
  const text = String(value ?? '');
  return /^[\s\u0000-\u001f]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
}

function downloadBookingCsv(headers, rows) {
  const csv = [headers, ...rows].map((row) => row.map((value) => `"${csvText(value).replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'marumo-bookings-export.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function BookingsPage() {
  const navigate = useNavigate();
  const { session, canReadBookings, expireSession, pushToast } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const [bookings, setBookings] = useState([]);
  const [options, setOptions] = useState(EMPTY_OPTIONS);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [cancelTarget, setCancelTarget] = useState(null);
  const generation = useRef(0);
  const listRequest = useRef(0);
  const listController = useRef(null);

  const refresh = useCallback(async () => {
    const epoch = generation.current;
    const requestId = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setLoading(true);
    setListError('');
    try {
      const [rows, lookup] = await Promise.all([
        adminApi.bookings.listAll({ signal: controller.signal }),
        adminApi.bookings.options({ signal: controller.signal }),
      ]);
      if (epoch !== generation.current || requestId !== listRequest.current) return;
      setBookings(rows);
      setOptions(lookup);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== listRequest.current) return;
      setBookings([]);
      setOptions(EMPTY_OPTIONS);
      setListError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current && requestId === listRequest.current) setLoading(false);
    }
  }, [expireSession]);

  const bindBookingsPage = useCallback((node) => {
    if (!node) return undefined;
    generation.current += 1;
    setBookings([]);
    setOptions(EMPTY_OPTIONS);
    setSearch('');
    setStatusFilter('');
    setPaymentFilter('');
    setBranchFilter('');
    setCancelTarget(null);
    if (canReadBookings) refresh();
    return () => {
      generation.current += 1;
      listController.current?.abort();
    };
  }, [session, canReadBookings, refresh]);

  const syncBookingRow = useCallback((updated) => {
    listRequest.current += 1;
    listController.current?.abort();
    setLoading(false);
    setBookings((previous) => previous.map((item) => item.id === updated.id ? updated : item));
  }, []);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return bookings.filter((booking) => (!statusFilter || booking.status === statusFilter) && (!paymentFilter || booking.paymentStatus === paymentFilter) && (!branchFilter || booking.branchId === branchFilter) && [booking.code, booking.customerName, booking.customerEmail, booking.customerPhone, booking.movie.title].some((value) => String(value ?? '').toLowerCase().includes(query)));
  }, [bookings, search, statusFilter, paymentFilter, branchFilter]);
  const money = (booking, amount) => formatCurrency(amount, booking.currencyCode);
  const dateTime = (value) => formatDateTime(value, locale);

  function exportBookings() {
    downloadBookingCsv(
      [
        t('bookings.csv.code'),
        t('bookings.csv.customer'),
        t('common.email'),
        t('bookings.csv.phone'),
        t('bookings.csv.branch'),
        t('bookings.csv.auditorium'),
        t('bookings.csv.movie'),
        t('bookings.csv.startAtUtc'),
        t('bookings.csv.seats'),
        t('bookings.csv.issuedTickets'),
        t('bookings.csv.ticketTotal'),
        t('bookings.csv.foodTotal'),
        t('bookings.csv.grandTotal'),
        t('bookings.csv.currency'),
        t('bookings.csv.bookingStatus'),
        t('bookings.csv.paymentStatus'),
        t('bookings.csv.paymentMethod'),
        t('bookings.csv.pointsRedeemed'),
        t('bookings.csv.createdAtUtc'),
      ],
      filtered.map((booking) => [booking.code, booking.customerName, booking.customerEmail, booking.customerPhone, booking.showtime.branchName, booking.showtime.auditoriumName, booking.movie.title, booking.showtime.startAt, booking.seatCount, booking.ticketCount, booking.totalAmount, booking.fnbTotalAmount, booking.grandTotalAmount, booking.currencyCode, booking.status, booking.paymentStatus, booking.paymentMethod, booking.pointsRedeemed, booking.createdAt])
    );
    pushToast(t('bookings.toastExported', { count: filtered.length }));
  }

  const columns = [
    {
      key: 'code',
      label: t('bookings.colReference'),
      sortable: true,
      sortKey: 'code',
      render: (booking) => (
        <div>
          <Link to={`/bookings/${booking.id}`} className="mono-code booking-code-link">
            {booking.code}
          </Link>
          <div className="meta-row">{dateTime(booking.createdAt)}</div>
        </div>
      ),
    },
    { key: 'customerName', label: t('bookings.colCustomer'), sortable: true, sortKey: 'customerName', render: (booking) => <div>{booking.customerName || '—'}<div className="meta-row">{booking.customerEmail || '—'}</div></div> },
    { key: 'movieTitle', label: t('bookings.colMovieBranch'), render: (booking) => <div>{booking.movie.title}<div className="meta-row">{booking.showtime.branchName} · {booking.showtime.auditoriumName}</div><div className="meta-row">{dateTime(booking.showtime.startAt)}</div></div> },
    { key: 'seatCount', label: t('bookings.colSeatsTickets'), align: 'right', sortable: true, sortKey: 'seatCount', render: (booking) => <div className="tabular-nums">{t('bookings.seatsCount', { count: booking.seatCount })}<div className="meta-row">{t('bookings.ticketsIssuedCount', { count: booking.ticketCount })}</div></div> },
    { key: 'grandTotalAmount', label: t('bookings.colTotal'), align: 'right', sortable: true, sortKey: 'grandTotalAmount', render: (booking) => <strong className="tabular-nums">{money(booking, booking.grandTotalAmount)}</strong> },
    { key: 'status', label: t('bookings.colBooking'), sortable: true, sortKey: 'status', render: (booking) => <StatusBadge status={booking.status} /> },
    { key: 'paymentStatus', label: t('bookings.colPayment'), sortable: true, sortKey: 'paymentStatus', render: (booking) => <StatusBadge status={booking.paymentStatus} /> },
  ];

  if (!canReadBookings) return <p role="alert">{t('bookings.noPermission')}</p>;

  return <div ref={bindBookingsPage}>
    <PageHeader title={t('bookings.title')} subtitle={t('bookings.subtitle')} actions={<><Button variant="secondary" onClick={refresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> {t('common.refresh')}</Button><Button variant="secondary" onClick={exportBookings} disabled={loading || Boolean(listError) || !filtered.length}><Download size={15} aria-hidden="true" /> {t('bookings.exportCsv')}</Button></>} />
    <DataTable columns={columns} data={filtered} searchQuery={search} onSearchChange={setSearch} searchPlaceholder={t('bookings.searchPlaceholder')} isLoading={loading} errorMessage={listError} onRetry={refresh} filters={<>
      <select className="data-table-filter-select" aria-label={t('bookings.filterBranchAria')} value={branchFilter} onChange={(event) => setBranchFilter(event.target.value)}><option value="">{t('bookings.allPermittedBranches')}</option>{options.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select>
      <select className="data-table-filter-select" aria-label={t('bookings.filterStatusAria')} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">{t('bookings.allBookingStatuses')}</option>{options.bookingStatuses.map((status) => <option key={status.code} value={status.code}>{tStatus(status.code)}</option>)}</select>
      <select className="data-table-filter-select" aria-label={t('bookings.filterPaymentAria')} value={paymentFilter} onChange={(event) => setPaymentFilter(event.target.value)}><option value="">{t('bookings.allPaymentStatuses')}</option>{options.paymentStatuses.map((status) => <option key={status} value={status}>{tStatus(status)}</option>)}</select>
    </>} emptyAction={<Button variant="secondary" size="sm" onClick={() => { setSearch(''); setStatusFilter(''); setPaymentFilter(''); setBranchFilter(''); }}>{t('common.resetFilters')}</Button>} renderActions={(row) => [
      { key: 'details', label: t('bookings.viewDetails'), icon: Eye, onClick: () => navigate(`/bookings/${row.id}`) },
      ...(row.canCancel ? [{ key: 'cancel', label: t('bookings.cancelBooking'), icon: XCircle, danger: true, onClick: () => setCancelTarget(row) }] : []),
    ]} />
    {cancelTarget ? (
      <BookingCancelModal
        key={cancelTarget.id}
        booking={cancelTarget}
        onClose={() => setCancelTarget(null)}
        onCancelled={syncBookingRow}
        onSynced={syncBookingRow}
      />
    ) : null}
  </div>;
}
