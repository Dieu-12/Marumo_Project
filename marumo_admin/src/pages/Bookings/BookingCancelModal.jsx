import { useCallback, useRef, useState } from 'react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';

export function BookingCancelModal({
  booking,
  onClose,
  onCancelled,
  onSynced,
}) {
  const { expireSession, pushToast } = useAdminStore();
  const { t } = useLocale();
  const [target, setTarget] = useState(booking);
  const [reason, setReason] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [pendingCancel, setPendingCancel] = useState(false);

  const lifecycle = useRef(0);
  const bindCancelModal = useCallback((node) => {
    if (!node) return undefined;
    lifecycle.current += 1;
    return () => {
      lifecycle.current += 1;
    };
  }, []);

  async function submitCancel(event) {
    event.preventDefault();
    if (cancelling || pendingCancel || !target?.canCancel) return;
    const trimmedReason = reason.trim();
    if (!trimmedReason || trimmedReason.length > 1000) {
      setCancelError(t('bookings.cancelReasonInvalid'));
      return;
    }
    const epoch = lifecycle.current;
    const bookingId = target.id;
    setCancelling(true);
    setCancelError('');
    try {
      const data = await adminApi.bookings.cancel(bookingId, trimmedReason);
      if (epoch !== lifecycle.current) return;
      onCancelled?.(data.booking);
      pushToast(t('bookings.toastCancelled', { code: data.booking.code }));
      onClose();
    } catch (error) {
      if (epoch !== lifecycle.current) return;
      setCancelError(apiErrorMessage(error));
      if (error.outcomeUnknown) setPendingCancel(true);
      expireSession(error);
    } finally {
      if (epoch === lifecycle.current) setCancelling(false);
    }
  }

  async function checkCancellation() {
    if (cancelling || !target) return;
    const epoch = lifecycle.current;
    const bookingId = target.id;
    setCancelling(true);
    try {
      const { booking: current } = await adminApi.bookings.get(bookingId);
      if (epoch !== lifecycle.current) return;
      onSynced?.(current);
      setPendingCancel(false);
      if (current.status === 'CANCELLED') {
        pushToast(t('bookings.toastCancelledOnServer', { code: current.code }));
        onClose();
      } else {
        setTarget(current);
        setCancelError(t(current.canCancel ? 'bookings.checkStillCancellable' : 'bookings.checkNotCancellable'));
      }
    } catch (error) {
      if (epoch !== lifecycle.current) return;
      setCancelError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === lifecycle.current) setCancelling(false);
    }
  }

  return (
    <Modal
      isOpen={Boolean(target)}
      onClose={() => { if (!cancelling) onClose(); }}
      title={t('bookings.cancelBooking')}
      subtitle={target?.code}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={cancelling}>
            {t('bookings.keepBooking')}
          </Button>
          {pendingCancel ? (
            <Button variant="secondary" onClick={checkCancellation} disabled={cancelling}>
              {t('common.checkResult')}
            </Button>
          ) : (
            <Button
              variant="danger"
              type="submit"
              form="cancel-booking-form"
              disabled={cancelling || !target?.canCancel}
            >
              {cancelling ? t('bookings.cancelling') : cancelError ? t('bookings.retryCancel') : t('bookings.cancelBooking')}
            </Button>
          )}
        </>
      }
    >
      <form id="cancel-booking-form" ref={bindCancelModal} onSubmit={submitCancel}>
        <p>{t('bookings.cancelInfo')}</p>
        <div className="form-field" style={{ marginTop: 16 }}>
          <label className="form-label" htmlFor="booking-cancel-reason">
            {t('bookings.cancelReasonLabel')}
          </label>
          <textarea
            id="booking-cancel-reason"
            className="form-textarea"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={1000}
            disabled={cancelling || pendingCancel}
            required
          />
        </div>
        {cancelError ? <p className="form-error" role="alert">{cancelError}</p> : null}
      </form>
    </Modal>
  );
}
