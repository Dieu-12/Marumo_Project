import { useCallback, useMemo, useRef, useState } from 'react';
import { Download, Eye, RefreshCw, XCircle } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatCurrency, formatDateTime, formatNumber } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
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

function ReceiptRow({ label, value, total = false }) {
  return <div className={`booking-receipt-row${total ? ' booking-receipt-total' : ''}`}><span>{label}</span><span className="tabular-nums">{value}</span></div>;
}

export function BookingsPage() {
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
  const [detail, setDetail] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [reason, setReason] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [pendingCancel, setPendingCancel] = useState(false);
  const generation = useRef(0);
  const listRequest = useRef(0);
  const detailRequest = useRef(0);
  const listController = useRef(null);
  const detailController = useRef(null);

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
    setDetail(null);
    setCancelTarget(null);
    setReason('');
    setCancelError('');
    setCancelling(false);
    setPendingCancel(false);
    if (canReadBookings) refresh();
    return () => {
      generation.current += 1;
      listController.current?.abort();
      detailController.current?.abort();
    };
  }, [session, canReadBookings, refresh]);

  async function openDetail(bookingId) {
    const epoch = generation.current;
    const requestId = ++detailRequest.current;
    detailController.current?.abort();
    const controller = new AbortController();
    detailController.current = controller;
    setDetail({ id: bookingId, loading: true, error: '', booking: null });
    try {
      const data = await adminApi.bookings.get(bookingId, { signal: controller.signal });
      if (epoch !== generation.current || requestId !== detailRequest.current) return;
      setDetail({ id: bookingId, loading: false, error: '', booking: data.booking });
      setBookings((previous) => previous.map((booking) => booking.id === bookingId ? data.booking : booking));
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== detailRequest.current) return;
      setDetail({ id: bookingId, loading: false, error: apiErrorMessage(error), booking: null });
      expireSession(error);
    }
  }

  function closeDetail() {
    detailRequest.current += 1;
    detailController.current?.abort();
    setDetail(null);
  }

  function openCancel(booking) {
    closeDetail();
    setCancelTarget(booking);
    setReason('');
    setCancelError('');
    setPendingCancel(false);
  }

  async function cancel(event) {
    event.preventDefault();
    if (cancelling || pendingCancel || !cancelTarget?.canCancel) return;
    const trimmedReason = reason.trim();
    if (!trimmedReason || trimmedReason.length > 1000) {
      setCancelError(t('bookings.cancelReasonInvalid'));
      return;
    }
    const epoch = generation.current;
    const bookingId = cancelTarget.id;
    setCancelling(true);
    setCancelError('');
    try {
      const data = await adminApi.bookings.cancel(bookingId, trimmedReason);
      if (epoch !== generation.current) return;
      listRequest.current += 1;
      detailRequest.current += 1;
      listController.current?.abort();
      detailController.current?.abort();
      setLoading(false);
      setBookings((previous) => previous.map((booking) => booking.id === bookingId ? data.booking : booking));
      setDetail((previous) => previous?.id === bookingId ? { id: bookingId, loading: false, error: '', booking: data.booking } : previous);
      setCancelTarget(null);
      setReason('');
      pushToast(t('bookings.toastCancelled', { code: data.booking.code }));
    } catch (error) {
      if (epoch !== generation.current) return;
      setCancelError(apiErrorMessage(error));
      if (error.outcomeUnknown) setPendingCancel(true);
      expireSession(error);
    } finally {
      if (epoch === generation.current) setCancelling(false);
    }
  }

  async function checkCancellation() {
    if (cancelling) return;
    const epoch = generation.current;
    const bookingId = cancelTarget.id;
    setCancelling(true);
    try {
      const { booking: current } = await adminApi.bookings.get(bookingId);
      if (epoch !== generation.current) return;
      listRequest.current += 1;
      detailRequest.current += 1;
      listController.current?.abort();
      detailController.current?.abort();
      setLoading(false);
      setBookings((previous) => previous.map((item) => item.id === bookingId ? current : item));
      setPendingCancel(false);
      if (current.status === 'CANCELLED') {
        setCancelTarget(null);
        setReason('');
        pushToast(t('bookings.toastCancelledOnServer', { code: current.code }));
      } else {
        setCancelTarget(current);
        setCancelError(t(current.canCancel ? 'bookings.checkStillCancellable' : 'bookings.checkNotCancellable'));
      }
    } catch (error) {
      if (epoch !== generation.current) return;
      setCancelError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current) setCancelling(false);
    }
  }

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
    { key: 'code', label: t('bookings.colReference'), sortable: true, sortKey: 'code', render: (booking) => <div><div className="mono-code" style={{ fontWeight: 600 }}>{booking.code}</div><div className="meta-row">{dateTime(booking.createdAt)}</div></div> },
    { key: 'customerName', label: t('bookings.colCustomer'), sortable: true, sortKey: 'customerName', render: (booking) => <div>{booking.customerName || '—'}<div className="meta-row">{booking.customerEmail || '—'}</div></div> },
    { key: 'movieTitle', label: t('bookings.colMovieBranch'), render: (booking) => <div>{booking.movie.title}<div className="meta-row">{booking.showtime.branchName} · {booking.showtime.auditoriumName}</div><div className="meta-row">{dateTime(booking.showtime.startAt)}</div></div> },
    { key: 'seatCount', label: t('bookings.colSeatsTickets'), align: 'right', sortable: true, sortKey: 'seatCount', render: (booking) => <div className="tabular-nums">{t('bookings.seatsCount', { count: booking.seatCount })}<div className="meta-row">{t('bookings.ticketsIssuedCount', { count: booking.ticketCount })}</div></div> },
    { key: 'grandTotalAmount', label: t('bookings.colTotal'), align: 'right', sortable: true, sortKey: 'grandTotalAmount', render: (booking) => <strong className="tabular-nums">{money(booking, booking.grandTotalAmount)}</strong> },
    { key: 'status', label: t('bookings.colBooking'), sortable: true, sortKey: 'status', render: (booking) => <StatusBadge status={booking.status} /> },
    { key: 'paymentStatus', label: t('bookings.colPayment'), sortable: true, sortKey: 'paymentStatus', render: (booking) => <StatusBadge status={booking.paymentStatus} /> },
  ];
  const booking = detail?.booking;

  if (!canReadBookings) return <p role="alert">{t('bookings.noPermission')}</p>;

  return <div ref={bindBookingsPage}>
    <PageHeader title={t('bookings.title')} subtitle={t('bookings.subtitle')} actions={<><Button variant="secondary" onClick={refresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> {t('common.refresh')}</Button><Button variant="secondary" onClick={exportBookings} disabled={loading || Boolean(listError) || !filtered.length}><Download size={15} aria-hidden="true" /> {t('bookings.exportCsv')}</Button></>} />
    <DataTable columns={columns} data={filtered} searchQuery={search} onSearchChange={setSearch} searchPlaceholder={t('bookings.searchPlaceholder')} isLoading={loading} errorMessage={listError} onRetry={refresh} filters={<>
      <select className="data-table-filter-select" aria-label={t('bookings.filterBranchAria')} value={branchFilter} onChange={(event) => setBranchFilter(event.target.value)}><option value="">{t('bookings.allPermittedBranches')}</option>{options.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select>
      <select className="data-table-filter-select" aria-label={t('bookings.filterStatusAria')} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">{t('bookings.allBookingStatuses')}</option>{options.bookingStatuses.map((status) => <option key={status.code} value={status.code}>{tStatus(status.code)}</option>)}</select>
      <select className="data-table-filter-select" aria-label={t('bookings.filterPaymentAria')} value={paymentFilter} onChange={(event) => setPaymentFilter(event.target.value)}><option value="">{t('bookings.allPaymentStatuses')}</option>{options.paymentStatuses.map((status) => <option key={status} value={status}>{tStatus(status)}</option>)}</select>
    </>} emptyAction={<Button variant="secondary" size="sm" onClick={() => { setSearch(''); setStatusFilter(''); setPaymentFilter(''); setBranchFilter(''); }}>{t('common.resetFilters')}</Button>} renderActions={(row) => [
      { key: 'details', label: t('bookings.viewDetails'), icon: Eye, onClick: () => openDetail(row.id) },
      ...(row.canCancel ? [{ key: 'cancel', label: t('bookings.cancelBooking'), icon: XCircle, danger: true, onClick: () => openCancel(row) }] : []),
    ]} />
    <Modal isOpen={Boolean(detail)} onClose={closeDetail} title={booking ? t('bookings.modalTitle', { code: booking.code }) : t('bookings.viewDetails')} subtitle={booking ? t('bookings.modalSubtitle', { time: dateTime(booking.createdAt) }) : ''} size="lg" footer={<><Button variant="secondary" onClick={closeDetail}>{t('common.close')}</Button>{booking?.canCancel ? <Button variant="danger" onClick={() => openCancel(booking)}>{t('bookings.cancelBooking')}</Button> : null}</>}>
      {detail?.loading ? <p role="status">{t('bookings.loadingDetail')}</p> : null}
      {detail?.error ? <div role="alert"><p className="form-error">{detail.error}</p><Button variant="secondary" onClick={() => openDetail(detail.id)}>{t('bookings.retryDetails')}</Button></div> : null}
      {booking ? <>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}><StatusBadge status={booking.status} /><StatusBadge status={booking.paymentStatus} /></div>
        <div className="detail-kv-grid">
          <div className="detail-kv"><span className="detail-kv-label">{t('bookings.customerLabel')}</span><span className="detail-kv-value">{booking.customerName || '—'}</span><span className="meta-row">{booking.customerEmail || '—'}</span><span className="meta-row">{booking.customerPhone || '—'}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('bookings.branchLabel')}</span><span className="detail-kv-value">{booking.showtime.branchName}</span><span className="meta-row">{booking.showtime.auditoriumName}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('bookings.movieLabel')}</span><span className="detail-kv-value">{booking.movie.title}</span><span className="meta-row">{booking.showtime.formatName}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('bookings.showtimeLabel')}</span><span className="detail-kv-value">{dateTime(booking.showtime.startAt)}</span><span className="meta-row">{t('bookings.toEnd', { time: dateTime(booking.showtime.endAt) })}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('bookings.channelLabel')}</span><span className="detail-kv-value">{booking.channel}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('bookings.holdConfirmedLabel')}</span><span className="detail-kv-value">{dateTime(booking.expiresAt)}</span><span className="meta-row">{dateTime(booking.confirmedAt)}</span></div>
        </div>
        <section className="form-section"><h3 className="form-section-title">{t('bookings.seatsSection', { seats: booking.seatCount, tickets: booking.ticketCount })}</h3><DataTable columns={[
          { key: 'code', label: t('bookings.colSeat') },
          { key: 'typeName', label: t('bookings.colType') },
          { key: 'finalPrice', label: t('bookings.colSeatTotal'), render: (seat) => money(booking, seat.finalPrice) },
          { key: 'ticketCode', label: t('bookings.colTicket'), render: (seat) => seat.ticketCode || '—' },
          { key: 'ticketStatus', label: t('bookings.colTicketStatus'), render: (seat) => seat.ticketStatus ? tStatus(seat.ticketStatus) : '—' },
          { key: 'releasedAt', label: t('bookings.colReleasedAt'), render: (seat) => dateTime(seat.releasedAt) },
        ]} data={booking.seats} /></section>
        {booking.fnbOrder ? <section className="form-section" style={{ marginTop: 18 }}><h3 className="form-section-title">{t('bookings.fnbSection', { code: booking.fnbOrder.code, status: tStatus(booking.fnbOrder.status) })}</h3><DataTable rowKey="lineNumber" columns={[
          { key: 'name', label: t('bookings.colItem') },
          { key: 'kind', label: t('bookings.colKind') },
          { key: 'unitPrice', label: t('bookings.colUnitPrice'), render: (item) => money(booking, item.unitPrice) },
          { key: 'quantity', label: t('bookings.colQuantity') },
          { key: 'lineTotal', label: t('bookings.colTotal'), render: (item) => money(booking, item.lineTotal) },
        ]} data={booking.fnbOrder.items} /></section> : null}
        <div className="booking-receipt-box" style={{ marginTop: 18 }}>
          <ReceiptRow label={t('bookings.receiptPaymentMethod')} value={booking.paymentMethod || tStatus('NOT_STARTED')} />
          <ReceiptRow label={t('bookings.receiptTicketSubtotal')} value={money(booking, booking.subtotalAmount)} />
          <ReceiptRow label={t('bookings.receiptTicketDiscount')} value={`−${money(booking, booking.discountAmount)}`} />
          <ReceiptRow label={t('bookings.receiptTicketTotal')} value={money(booking, booking.totalAmount)} />
          {booking.fnbOrder ? <><ReceiptRow label={t('bookings.receiptFoodSubtotal')} value={money(booking, booking.fnbOrder.subtotalAmount)} /><ReceiptRow label={t('bookings.receiptFoodDiscount')} value={`−${money(booking, booking.fnbOrder.discountAmount)}`} /></> : null}
          <ReceiptRow label={t('bookings.receiptFoodTotal')} value={money(booking, booking.fnbTotalAmount)} />
          <ReceiptRow label={t('bookings.receiptOrderTotal')} value={money(booking, booking.grandTotalAmount)} total />
          {booking.pointsRedeemed > 0 ? <ReceiptRow label={t('bookings.receiptPointsRedeemed')} value={formatNumber(booking.pointsRedeemed, locale)} /> : null}
          {booking.payment ? <><ReceiptRow label={t('bookings.receiptPaymentTx')} value={booking.payment.code} /><ReceiptRow label={t('bookings.receiptTxMethod')} value={booking.payment.method} /><ReceiptRow label={t('bookings.receiptTxStatus')} value={tStatus(booking.payment.status)} /><ReceiptRow label={t('bookings.receiptTxAmount')} value={formatCurrency(booking.payment.amount, booking.payment.currencyCode)} /><ReceiptRow label={t('bookings.receiptPaidAt')} value={dateTime(booking.payment.paidAt)} /></> : null}
        </div>
        {booking.paymentMethod === 'POINTS' && booking.payment && booking.payment.status !== 'SUCCESS' ? <p className="meta-row" style={{ marginTop: 12 }}>{t('bookings.pointsPaymentNote')}</p> : null}
        {booking.cancellations.length ? <section className="form-section" style={{ marginTop: 18 }}><h3 className="form-section-title">{t('bookings.cancellationHistory')}</h3><DataTable columns={[
          { key: 'code', label: t('bookings.colReference') },
          { key: 'reason', label: t('bookings.colReason') },
          { key: 'status', label: t('common.status'), render: (item) => tStatus(item.status) },
          { key: 'processedAt', label: t('bookings.colProcessedAt'), render: (item) => dateTime(item.processedAt) },
          { key: 'processedBy', label: t('bookings.colProcessedBy'), render: (item) => item.processedBy || '—' },
        ]} data={booking.cancellations} /></section> : null}
      </> : null}
    </Modal>
    <Modal isOpen={Boolean(cancelTarget)} onClose={() => { if (!cancelling) setCancelTarget(null); }} title={t('bookings.cancelBooking')} subtitle={cancelTarget?.code} size="sm" footer={<><Button variant="secondary" onClick={() => setCancelTarget(null)} disabled={cancelling}>{t('bookings.keepBooking')}</Button>{pendingCancel ? <Button variant="secondary" onClick={checkCancellation} disabled={cancelling}>{t('common.checkResult')}</Button> : <Button variant="danger" type="submit" form="cancel-booking-form" disabled={cancelling || !cancelTarget?.canCancel}>{cancelling ? t('bookings.cancelling') : cancelError ? t('bookings.retryCancel') : t('bookings.cancelBooking')}</Button>}</>}>
      <form id="cancel-booking-form" onSubmit={cancel}>
        <p>{t('bookings.cancelInfo')}</p>
        <div className="form-field" style={{ marginTop: 16 }}><label className="form-label" htmlFor="booking-cancel-reason">{t('bookings.cancelReasonLabel')}</label><textarea id="booking-cancel-reason" className="form-textarea" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} disabled={cancelling || pendingCancel} required /></div>
        {cancelError ? <p className="form-error" role="alert">{cancelError}</p> : null}
      </form>
    </Modal>
  </div>;
}
