import { useCallback, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw, XCircle } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatCurrency, formatDateTime, formatNumber } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import { BookingCancelModal } from './BookingCancelModal.jsx';
import './BookingsPage.css';
import './BookingDetailPage.css';

function ReceiptRow({ label, value, total = false }) {
  return (
    <div className={`booking-receipt-row${total ? ' booking-receipt-total' : ''}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function BookingDetailContent({ bookingId }) {
  const { canReadMovies, canReadCinemas, canCreateShowtimes, expireSession } = useAdminStore();
  const { locale, t, tStatus } = useLocale();

  const [booking, setBooking] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [cancelOpen, setCancelOpen] = useState(false);

  const lifecycle = useRef(0);
  const requestController = useRef(null);

  const loadBooking = useCallback(async () => {
    const epoch = lifecycle.current;
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    setStatus('loading');
    setError(null);
    try {
      const data = await adminApi.bookings.get(bookingId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setBooking(data.booking);
      setStatus('ready');
    } catch (err) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setError(err);
      setStatus('error');
      expireSession(err);
    }
  }, [bookingId, expireSession]);

  const bindBookingDetail = useCallback((node) => {
    if (!node) return undefined;
    lifecycle.current += 1;
    loadBooking();
    return () => {
      lifecycle.current += 1;
      requestController.current?.abort();
      requestController.current = null;
    };
  }, [loadBooking]);

  const money = (amount) => formatCurrency(amount, booking?.currencyCode);
  const dateTime = (value) => formatDateTime(value, locale);

  return (
    <div ref={bindBookingDetail}>
      <div className="booking-detail-breadcrumb">
        <Link to="/bookings" className="booking-back-link">
          <ArrowLeft size={15} aria-hidden="true" />
          <span>{t('bookings.backToList')}</span>
        </Link>
      </div>

      {status === 'loading' && !booking ? (
        <div className="surface-card booking-detail-loading" role="status">
          {t('bookings.loadingDetail')}
        </div>
      ) : null}

      {status === 'error' && !booking ? (
        <div className="booking-inline-error" role="alert">
          <span>{error ? apiErrorMessage(error, locale) : t('api.genericError')}</span>
          <Button variant="secondary" size="sm" onClick={loadBooking}>
            <RefreshCw size={14} aria-hidden="true" /> {t('bookings.retryDetails')}
          </Button>
        </div>
      ) : null}

      {booking ? (
        <>
          <PageHeader
            title={t('bookings.modalTitle', { code: booking.code })}
            subtitle={t('bookings.modalSubtitle', { time: dateTime(booking.createdAt) })}
            actions={
              <>
                <Button variant="secondary" size="sm" onClick={loadBooking} disabled={status === 'loading'}>
                  <RefreshCw size={14} aria-hidden="true" /> {t('common.refresh')}
                </Button>
                {booking.canCancel ? (
                  <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>
                    <XCircle size={14} aria-hidden="true" /> {t('bookings.cancelBooking')}
                  </Button>
                ) : null}
              </>
            }
          />

          {error ? (
            <div className="booking-inline-error" role="alert">
              <span>{apiErrorMessage(error, locale)}</span>
              <Button variant="secondary" size="sm" onClick={loadBooking}>{t('bookings.retryDetails')}</Button>
            </div>
          ) : null}

          <div className="booking-detail-badges">
            <StatusBadge status={booking.status} />
            <StatusBadge status={booking.paymentStatus} />
          </div>

          <div className="booking-detail-summary-strip">
            <div className="booking-summary-tile">
              <span className="booking-summary-tile-label">{t('bookings.tileGrandTotal')}</span>
              <span className="booking-summary-tile-value tabular-nums">
                {money(booking.grandTotalAmount)}
              </span>
            </div>
            <div className="booking-summary-tile">
              <span className="booking-summary-tile-label">{t('bookings.tileSeatsTickets')}</span>
              <span className="booking-summary-tile-value tabular-nums">
                {booking.seatCount} / {booking.ticketCount}
              </span>
            </div>
            <div className="booking-summary-tile">
              <span className="booking-summary-tile-label">{t('bookings.tilePaymentStatus')}</span>
              <span className="booking-summary-tile-value">{tStatus(booking.paymentStatus)}</span>
            </div>
            <div className="booking-summary-tile">
              <span className="booking-summary-tile-label">{t('bookings.tileChannel')}</span>
              <span className="booking-summary-tile-value">{booking.channel || '—'}</span>
            </div>
          </div>

          <section className="surface-card booking-info-card">
            <div className="booking-detail-kv-grid">
              <div className="booking-detail-kv">
                <span className="booking-detail-kv-label">{t('bookings.customerLabel')}</span>
                <span className="booking-detail-kv-value">{booking.customerName || '—'}</span>
                <span className="meta-row">{booking.customerEmail || '—'}</span>
                <span className="meta-row">{booking.customerPhone || '—'}</span>
              </div>
              <div className="booking-detail-kv">
                <span className="booking-detail-kv-label">{t('bookings.branchLabel')}</span>
                <span className="booking-detail-kv-value">
                  {canReadCinemas && booking.branchId ? (
                    <Link to={`/cinemas/${booking.branchId}`} className="booking-entity-link">
                      {booking.showtime.branchName}
                    </Link>
                  ) : booking.showtime.branchName}
                </span>
                <span className="meta-row">{booking.showtime.auditoriumName}</span>
              </div>
              <div className="booking-detail-kv">
                <span className="booking-detail-kv-label">{t('bookings.movieLabel')}</span>
                <span className="booking-detail-kv-value">
                  {canReadMovies && booking.movie?.id ? (
                    <Link to={`/movies/${booking.movie.id}`} className="booking-entity-link">
                      {booking.movie.title}
                    </Link>
                  ) : booking.movie.title}
                </span>
                <span className="meta-row">{booking.showtime.formatName}</span>
              </div>
              <div className="booking-detail-kv">
                <span className="booking-detail-kv-label">{t('bookings.showtimeLabel')}</span>
                <span className="booking-detail-kv-value tabular-nums">
                  {canCreateShowtimes && booking.showtimeId ? (
                    <Link to={`/showtimes/${booking.showtimeId}`} className="booking-entity-link">
                      {dateTime(booking.showtime.startAt)}
                    </Link>
                  ) : dateTime(booking.showtime.startAt)}
                </span>
                <span className="meta-row tabular-nums">
                  {t('bookings.toEnd', { time: dateTime(booking.showtime.endAt) })}
                </span>
              </div>
              <div className="booking-detail-kv">
                <span className="booking-detail-kv-label">{t('bookings.channelLabel')}</span>
                <span className="booking-detail-kv-value">{booking.channel || '—'}</span>
              </div>
              <div className="booking-detail-kv">
                <span className="booking-detail-kv-label">{t('bookings.holdConfirmedLabel')}</span>
                <span className="booking-detail-kv-value tabular-nums">{dateTime(booking.expiresAt)}</span>
                <span className="meta-row tabular-nums">{dateTime(booking.confirmedAt)}</span>
              </div>
            </div>
          </section>

          <section className="booking-detail-section">
            <div className="booking-detail-section-header">
              <div>
                <h2>{t('bookings.seatsSection', { seats: booking.seatCount, tickets: booking.ticketCount })}</h2>
              </div>
            </div>
            <DataTable
              columns={[
                { key: 'code', label: t('bookings.colSeat') },
                { key: 'typeName', label: t('bookings.colType') },
                { key: 'finalPrice', label: t('bookings.colSeatTotal'), align: 'right', render: (seat) => money(seat.finalPrice) },
                { key: 'ticketCode', label: t('bookings.colTicket'), render: (seat) => seat.ticketCode || '—' },
                { key: 'ticketStatus', label: t('bookings.colTicketStatus'), render: (seat) => seat.ticketStatus ? <StatusBadge status={seat.ticketStatus} /> : '—' },
                { key: 'releasedAt', label: t('bookings.colReleasedAt'), render: (seat) => dateTime(seat.releasedAt) },
              ]}
              data={booking.seats || []}
              pageSize={15}
            />
          </section>

          {booking.fnbOrder ? (
            <section className="booking-detail-section">
              <div className="booking-detail-section-header">
                <div>
                  <h2>{t('bookings.fnbSection', { code: booking.fnbOrder.code, status: tStatus(booking.fnbOrder.status) })}</h2>
                </div>
              </div>
              <DataTable
                rowKey="lineNumber"
                columns={[
                  { key: 'name', label: t('bookings.colItem') },
                  { key: 'kind', label: t('bookings.colKind') },
                  { key: 'unitPrice', label: t('bookings.colUnitPrice'), align: 'right', render: (item) => money(item.unitPrice) },
                  { key: 'quantity', label: t('bookings.colQuantity'), align: 'right' },
                  { key: 'lineTotal', label: t('bookings.colTotal'), align: 'right', render: (item) => money(item.lineTotal) },
                ]}
                data={booking.fnbOrder.items || []}
              />
            </section>
          ) : null}

          <section className="booking-detail-section">
            <div className="booking-detail-section-header">
              <div>
                <h2>{t('bookings.receiptSectionTitle')}</h2>
                <p>{t('bookings.receiptSectionSubtitle')}</p>
              </div>
            </div>
            <div className="booking-receipt-box">
              <ReceiptRow label={t('bookings.receiptPaymentMethod')} value={booking.paymentMethod || tStatus('NOT_STARTED')} />
              <ReceiptRow label={t('bookings.receiptTicketSubtotal')} value={money(booking.subtotalAmount)} />
              <ReceiptRow label={t('bookings.receiptTicketDiscount')} value={`−${money(booking.discountAmount)}`} />
              <ReceiptRow label={t('bookings.receiptTicketTotal')} value={money(booking.totalAmount)} />
              {booking.fnbOrder ? (
                <>
                  <ReceiptRow label={t('bookings.receiptFoodSubtotal')} value={money(booking.fnbOrder.subtotalAmount)} />
                  <ReceiptRow label={t('bookings.receiptFoodDiscount')} value={`−${money(booking.fnbOrder.discountAmount)}`} />
                </>
              ) : null}
              <ReceiptRow label={t('bookings.receiptFoodTotal')} value={money(booking.fnbTotalAmount)} />
              <ReceiptRow label={t('bookings.receiptOrderTotal')} value={money(booking.grandTotalAmount)} total />
              {booking.pointsRedeemed > 0 ? (
                <ReceiptRow label={t('bookings.receiptPointsRedeemed')} value={formatNumber(booking.pointsRedeemed, locale)} />
              ) : null}
              {booking.payment ? (
                <>
                  <ReceiptRow label={t('bookings.receiptPaymentTx')} value={booking.payment.code} />
                  <ReceiptRow label={t('bookings.receiptTxMethod')} value={booking.payment.method} />
                  <ReceiptRow label={t('bookings.receiptTxStatus')} value={tStatus(booking.payment.status)} />
                  <ReceiptRow label={t('bookings.receiptTxAmount')} value={formatCurrency(booking.payment.amount, booking.payment.currencyCode)} />
                  <ReceiptRow label={t('bookings.receiptPaidAt')} value={dateTime(booking.payment.paidAt)} />
                </>
              ) : null}
            </div>
            {booking.paymentMethod === 'POINTS' && booking.payment && booking.payment.status !== 'SUCCESS' ? (
              <p className="meta-row" style={{ marginTop: 12 }}>{t('bookings.pointsPaymentNote')}</p>
            ) : null}
          </section>

          {booking.cancellations?.length ? (
            <section className="booking-detail-section">
              <div className="booking-detail-section-header">
                <div>
                  <h2>{t('bookings.cancellationHistory')}</h2>
                </div>
              </div>
              <DataTable
                columns={[
                  { key: 'code', label: t('bookings.colReference') },
                  { key: 'reason', label: t('bookings.colReason') },
                  { key: 'status', label: t('common.status'), render: (item) => tStatus(item.status) },
                  { key: 'processedAt', label: t('bookings.colProcessedAt'), render: (item) => dateTime(item.processedAt) },
                  { key: 'processedBy', label: t('bookings.colProcessedBy'), render: (item) => item.processedBy || '—' },
                ]}
                data={booking.cancellations}
              />
            </section>
          ) : null}

          {cancelOpen ? (
            <BookingCancelModal
              key={booking.id}
              booking={booking}
              onClose={() => setCancelOpen(false)}
              onCancelled={(updated) => setBooking(updated)}
              onSynced={(updated) => setBooking(updated)}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export function BookingDetailPage() {
  const { bookingId } = useParams();
  return <BookingDetailContent key={bookingId} bookingId={bookingId} />;
}
