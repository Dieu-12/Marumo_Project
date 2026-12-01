import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Ticket, X } from 'lucide-react';
import { formatLabels } from '../data/cinemaData.js';
import {
  formatCurrency,
  validateBookingForm,
  validateSeatSelection,
} from '../utils/bookingLogic.js';
import { buildDateStrip, listCinemas } from '../utils/catalogModel.js';
import { catalogStore } from '../utils/catalogStore.js';
import { seatEntryFor, seatStore, toSeatRows } from '../utils/seatStore.js';
import {
  bookingErrorMessage,
  bookingHoldRemainingSeconds,
  bookingPayTotal,
  bookingShowtimeLabels,
  createBooking,
  bookingQuoteSelectionKey,
  fetchBookingQuote,
  isBookingOutcomeUnknown,
  payBooking,
  PAYMENT_METHOD_LABELS,
} from '../utils/bookingApi.js';
import { bookingStore } from '../utils/bookingStore.js';
import { httpJson } from '../utils/httpClient.js';
import { clearCheckoutAttempt, readCheckoutAttempt, recoverCheckoutAttempt, saveCheckoutAttempt } from '../utils/checkoutRecovery.js';
import { loyaltyStore } from '../utils/loyaltyStore.js';
import { useApp } from '../context/AppContext.jsx';
import ConcessionsCatalog, { parseFnbCatalog } from '../components/ConcessionsCatalog.jsx';
import BookingQrSvg from '../components/BookingQrSvg.jsx';
import SeatMap from '../components/SeatMap.jsx';
import './BookingPage.css';

const PAYMENT_METHODS = [
  { id: 'VNPAY', label: 'Thanh toán qua VNPAY' },
  { id: 'POINTS', label: 'Marumo Point' },
];

const BOOKING_STEPS = [
  'Chọn phim / Rạp / Suất',
  'Chọn ghế',
  'Bắp và nước',
  'Thanh toán',
];
const MAX_SEATS = 8;
const EMPTY_SEAT_ENTRY = { status: 'idle', showtime: null, seats: [], error: null };
const FNB_LOAD_ERROR = 'Không thể tải thực đơn bắp và nước.';

function formatHoldTime(totalSeconds) {
  const seconds = Math.max(0, totalSeconds);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function scrollToTop() {
  window.scrollTo({
    top: 0,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
}

export default function BookingPage() {
  const { movieId } = useParams();
  const { pathname, search } = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, authStatus, authError, refreshSession } = useApp();

  const catalog = useSyncExternalStore(
    catalogStore.subscribe,
    catalogStore.getSnapshot,
    catalogStore.getSnapshot
  );
  const loyalty = useSyncExternalStore(
    loyaltyStore.subscribe,
    loyaltyStore.getSnapshot,
    loyaltyStore.getSnapshot
  );
  const seatSnapshot = useSyncExternalStore(
    seatStore.subscribe,
    seatStore.getSnapshot,
    seatStore.getSnapshot
  );

  const [step, setStep] = useState(0);
  const [cinemaChoice, setCinemaChoice] = useState(searchParams.get('cinema') ?? '');
  const [dateChoice, setDateChoice] = useState(searchParams.get('date') ?? '');
  const [selectedShowtimeId, setSelectedShowtimeId] = useState(
    searchParams.get('showtime') ?? ''
  );

  const [selectedSeats, setSelectedSeats] = useState([]);
  const [seatError, setSeatError] = useState('');
  const [quoteState, setQuoteState] = useState({ key: '', status: 'idle', quote: null, error: '' });
  const quoteRequestRef = useRef(0);
  const quoteControllerRef = useRef(null);
  const [fnbCatalog, setFnbCatalog] = useState({ status: 'idle' });
  const [fnbSelection, setFnbaSelection] = useState({});
  const fnbControllerRef = useRef(null);
  const fnbFetchedForRef = useRef('');

  const [pendingBooking, setPendingBooking] = useState(null);
  const [holdSeconds, setHoldSeconds] = useState(0);
  const [holdNotice, setHoldNotice] = useState('');

  const [promoInput, setPromoInput] = useState('');
  const [appliedPromoCode, setAppliedPromoCode] = useState('');
  const [contactOverride, setContactOverride] = useState({});
  const customerName = contactOverride.name ?? user?.name ?? '';
  const customerEmail = contactOverride.email ?? user?.email ?? '';
  const customerPhone = contactOverride.phone ?? user?.phone ?? '';
  const [paymentMethod, setPaymentMethod] = useState('VNPAY');
  const [paymentState, setPaymentState] = useState('idle');
  const [paymentError, setPaymentError] = useState('');
  const [formErrors, setFormErrors] = useState({});
  const [confirmedBooking, setConfirmedBooking] = useState(null);
  const checkoutBusyRef = useRef(false);
  const checkoutUncertainRef = useRef(false);
  const recoveryUserRef = useRef(null);

  const movie =
    catalog.movies.find((item) => item.id === movieId || item.slug === movieId) ?? null;
  const detail = movie ? catalog.details[movie.slug] : null;
  const availableShowtimes = useMemo(
    () =>
      (detail?.showtimes ?? []).filter(
        (showtime) => showtime.isBookable
      ),
    [detail]
  );
  const cinemaOptions = useMemo(
    () => listCinemas(availableShowtimes),
    [availableShowtimes]
  );
  const paramShowtime = availableShowtimes.find(
    (showtime) => showtime.id === selectedShowtimeId
  );
  const activeCinemaId = cinemaOptions.some(
    (cinema) => cinema.cinemaId === cinemaChoice
  )
    ? cinemaChoice
    : paramShowtime?.cinemaId ?? cinemaOptions[0]?.cinemaId ?? '';
  const cinemaShowtimes = useMemo(
    () =>
      availableShowtimes.filter((showtime) => showtime.cinemaId === activeCinemaId),
    [availableShowtimes, activeCinemaId]
  );
  const dateOptions = useMemo(
    () => buildDateStrip(cinemaShowtimes),
    [cinemaShowtimes]
  );
  const activeDateId = dateOptions.some((date) => date.id === dateChoice)
    ? dateChoice
    : dateOptions.some((date) => date.id === paramShowtime?.dateId)
      ? paramShowtime.dateId
      : dateOptions[0]?.id ?? '';
  const matchingShowtimes = useMemo(
    () => cinemaShowtimes.filter((showtime) => showtime.dateId === activeDateId),
    [cinemaShowtimes, activeDateId]
  );
  const activeShowtime = selectedShowtimeId
    ? matchingShowtimes.find((showtime) => showtime.id === selectedShowtimeId) ?? null
    : matchingShowtimes[0] ?? null;
  const activeCinema =
    cinemaOptions.find((cinema) => cinema.cinemaId === activeCinemaId) ?? null;
  const activeDate =
    dateOptions.find((date) => date.id === activeDateId) ?? null;
  const seatEntry = activeShowtime
    ? seatEntryFor(seatSnapshot, activeShowtime.id)
    : EMPTY_SEAT_ENTRY;
  const seatRows = useMemo(() => toSeatRows(seatEntry.seats), [seatEntry.seats]);

  const expirePendingBooking = useCallback((booking) => {
    if (checkoutBusyRef.current || checkoutUncertainRef.current) return;
    clearCheckoutAttempt(user.id);
    setPendingBooking(null);
    setSelectedSeats([]);
    setFnbaSelection({});
    setSeatError('');
    setPaymentError('');
    setStep(1);
    setHoldNotice('Đã hết thời gian giữ ghế. Vui lòng chọn lại ghế.');
    seatStore.loadSeats(booking.showtimeId, true);
  }, [user?.id]);

  const bindCheckoutRecovery = useCallback((node) => {
    if (!node || !user || recoveryUserRef.current === user.id) return;
    recoveryUserRef.current = user.id;
    try {
      if (!readCheckoutAttempt(user.id)) return;
      checkoutUncertainRef.current = true;
      setPaymentState('uncertain');
      setStep(3);
      setPaymentError('Có yêu cầu đặt vé trước chưa được đối chiếu. Kiểm tra kết quả trước khi tiếp tục.');
    } catch {
      checkoutUncertainRef.current = true;
      setPaymentState('uncertain');
      setPaymentError('Không đọc được trạng thái đơn trước. Vui lòng kiểm tra Vé của tôi trước khi tiếp tục.');
    }
  }, [user]);

  const bindHoldClock = useCallback((node) => {
    if (!node) return undefined;
    if (!pendingBooking) return undefined;
    const remaining = Math.max(0, Date.parse(pendingBooking.expiresAt) - Date.now());
    const updateClock = () => setHoldSeconds(bookingHoldRemainingSeconds(pendingBooking.expiresAt) ?? 0);
    updateClock();
    const expiry = window.setTimeout(() => expirePendingBooking(pendingBooking), remaining);
    const tick = window.setInterval(updateClock, 1000);

    return () => {
      window.clearTimeout(expiry);
      window.clearInterval(tick);
    };
  }, [pendingBooking, expirePendingBooking]);

  const movieSlug = movie?.slug ?? '';
  const activeShowtimeId = activeShowtime?.id ?? '';
  const fetchFnbCatalog = useCallback((showtimeId) => {
    fnbControllerRef.current?.abort();
    const controller = new AbortController();
    fnbControllerRef.current = controller;
    setFnbCatalog({ status: 'loading' });
    httpJson(`/bookings/showtimes/${encodeURIComponent(showtimeId)}/fnb`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(response.status === 401
            ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
            : FNB_LOAD_ERROR);
        }
        return parseFnbCatalog(response.body);
      })
      .then((catalog) => {
        if (!controller.signal.aborted) setFnbCatalog({ status: 'ready', catalog });
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setFnbCatalog({ status: 'error', message: error instanceof TypeError ? FNB_LOAD_ERROR : error.message });
        }
      });
  }, []);

  const bindPage = useCallback(
    (node) => {
      const cleanup = bindHoldClock(node);
      if (!node) return cleanup;
      bindCheckoutRecovery(node);
      if (movieSlug) catalogStore.loadDetail(movieSlug);
      if (activeShowtimeId) seatStore.loadSeats(activeShowtimeId);
      loyaltyStore.ensure();
      if (activeShowtimeId && fnbFetchedForRef.current !== activeShowtimeId) {
        fnbFetchedForRef.current = activeShowtimeId;
        fetchFnbCatalog(activeShowtimeId);
      }
      return () => {
        cleanup?.();
        quoteRequestRef.current += 1;
        quoteControllerRef.current?.abort();
      };
    },
    [bindHoldClock, bindCheckoutRecovery, movieSlug, activeShowtimeId, fetchFnbCatalog]
  );

  const resetSelection = () => {
    quoteRequestRef.current += 1;
    quoteControllerRef.current?.abort();
    setQuoteState({ key: '', status: 'idle', quote: null, error: '' });
    setSelectedSeats([]);
    setSeatError('');
    setFnbaSelection({});
    setHoldNotice('');
  };

  const handleCinemaChange = (value) => {
    setCinemaChoice(value);
    setDateChoice('');
    setSelectedShowtimeId('');
    resetSelection();
  };

  const handleDateChange = (value) => {
    setDateChoice(value);
    setSelectedShowtimeId('');
    resetSelection();
  };

  const handleShowtimeSelect = (showtimeId) => {
    setSelectedShowtimeId(showtimeId);
    resetSelection();
  };

  const handleShowtimeContinue = () => {
    if (!activeShowtime) {
      setSeatError('Vui lòng chọn suất chiếu trước khi chọn ghế.');
      return;
    }
    setSeatError('');
    setHoldNotice('');
    setStep(1);
    scrollToTop();
  };

  const handleSeatContinue = async () => {
    if (seatEntry.status !== 'ready') {
      setSeatError(seatEntry.error || 'Đang tải sơ đồ ghế từ hệ thống. Vui lòng chờ.');
      return;
    }
    const selectionError = validateSeatSelection(seatRows, selectedSeats.map((seat) => seat.id));
    if (selectionError) {
      setSeatError(selectionError);
      return;
    }

    setSeatError('');
    if (await loadQuote()) {
      setStep(2);
      scrollToTop();
    }
  };

  const handleFoodContinue = async () => {
    if (await loadQuote()) {
      setStep(3);
      scrollToTop();
    }
  };

  const handleBack = () => {
    if (pendingBooking || paymentState !== 'idle') return;
    if (step === 3) {
      setStep(2);
      return;
    }
    if (step === 2) {
      setStep(1);
      return;
    }
    if (step === 1) {
      setSelectedSeats([]);
      setSeatError('');
      setHoldNotice('Đã quay lại chọn suất chiếu.');
      setStep(0);
    }
  };

  const handleCancelTransaction = () => {
    navigate(`/movies/${movie.slug}`);
  };

  const handleToggleSeat = (seat) => {
    if (quoteState.status === 'loading') return;
    if (seat.isUnavailable || seat.isOccupied) {
      setSeatError('Vị trí này chưa có giá bán hoặc không còn trống. Vui lòng chọn vị trí khác.');
      return;
    }
    setSeatError('');
    const exists = selectedSeats.some((s) => s.id === seat.id);

    if (!exists && selectedSeats.length >= MAX_SEATS) {
      setSeatError(`Bạn chỉ có thể chọn tối đa ${MAX_SEATS} ghế cho mỗi lần đặt vé.`);
      return;
    }

    const paired = seat.pairGroupId ? seatRows.flatMap((row) => row.seats).filter((candidate) => candidate.pairGroupId === seat.pairGroupId) : [seat];
    if (paired.some((candidate) => candidate.isUnavailable || candidate.isOccupied)) {
      setSeatError('Một vị trí trong cặp không thể đặt. Vui lòng chọn cặp khác.');
      return;
    }
    const pairedIds = new Set(paired.map((candidate) => candidate.id));
    const next = selectedSeats.filter((candidate) => !pairedIds.has(candidate.id));
    if (!exists) next.push(...paired);
    if (next.length > MAX_SEATS) {
      setSeatError(`Bạn chỉ có thể chọn tối đa ${MAX_SEATS} ghế cho mỗi lần đặt vé.`);
      return;
    }
    setSelectedSeats(next);
  };

  const fnbLines = useMemo(() => {
    const catalog = fnbCatalog?.status === 'ready' ? fnbCatalog.catalog : null;
    if (!catalog) return [];
    const lines = [];
    for (const item of catalog.items) {
      const quantity = Number(fnbSelection[`p:${item.id}`] ?? 0);
      if (quantity > 0) lines.push({ branchProductId: item.id, quantity, price: item.price, name: item.name });
    }
    for (const combo of catalog.combos) {
      const quantity = Number(fnbSelection[`c:${combo.id}`] ?? 0);
      if (quantity > 0) lines.push({ comboId: combo.id, quantity, price: combo.price, name: combo.name });
    }
    return lines;
  }, [fnbCatalog, fnbSelection]);
  const fnbSubtotal = fnbLines.reduce((sum, line) => sum + line.price * line.quantity, 0);

  const handleQuantityChange = (key, quantity) => {
    setFnbaSelection((prev) => {
      const next = { ...prev };
      const clamped = Math.max(0, Math.min(50, Math.round(quantity)));
      if (clamped === 0) delete next[key];
      else next[key] = clamped;
      return next;
    });
  };

  const quoteInput = (promoCode = appliedPromoCode) => ({
    showtimeId: activeShowtimeId,
    seatIds: selectedSeats.map((seat) => String(seat.showtimeSeatId)),
    items: fnbLines.map(({ branchProductId, comboId, quantity }) => branchProductId ? { branchProductId, quantity } : { comboId, quantity }),
    ...(promoCode ? { promoCode } : {}),
  });
  const selectionKey = bookingQuoteSelectionKey(quoteInput());
  const currentQuote = quoteState.status === 'ready' && quoteState.key === selectionKey ? quoteState.quote : null;
  const displayedPricing = pendingBooking?.pricing ?? currentQuote;
  const estimatedTicketSubtotal = selectedSeats.reduce((sum, seat) => sum + Number(seat.price ?? 0), 0);
  const totals = {
    ticketSubtotal: currentQuote?.totalBeforeDiscount ?? estimatedTicketSubtotal,
    fnbSubtotal: currentQuote?.fnbSubtotal ?? fnbSubtotal,
    grandTotal: (currentQuote?.totalAmount ?? estimatedTicketSubtotal) + (currentQuote?.fnbSubtotal ?? fnbSubtotal),
  };
  const displayedFnbSubtotal = pendingBooking ? (pendingBooking.fnbOrder?.totalAmount ?? 0) : totals.fnbSubtotal;
  const displayedFnbCount = pendingBooking
    ? (pendingBooking.fnbOrder?.items?.reduce((sum, item) => sum + item.quantity, 0) ?? 0)
    : fnbLines.reduce((sum, line) => sum + line.quantity, 0);
  const pointsLoaded = loyalty.status === 'ready';
  const pointsBalance = loyalty.balancePoints;
  const paymentTotal = pendingBooking ? bookingPayTotal(pendingBooking) : totals.grandTotal;
  const requiredPoints = pointsLoaded ? Math.ceil(paymentTotal / loyalty.rates.redeemVndPerPoint) : null;

  const loadQuote = async (promoCode = appliedPromoCode) => {
    if (!activeShowtimeId || selectedSeats.length === 0) return null;
    const input = quoteInput(promoCode);
    const key = bookingQuoteSelectionKey(input);
    const requestId = ++quoteRequestRef.current;
    quoteControllerRef.current?.abort();
    const controller = new AbortController();
    quoteControllerRef.current = controller;
    setQuoteState((previous) => ({ ...previous, key, status: 'loading', error: '' }));
    try {
      const quote = await fetchBookingQuote(input, { signal: controller.signal });
      if (controller.signal.aborted || requestId !== quoteRequestRef.current) return null;
      setQuoteState({ key, status: 'ready', quote, error: '' });
      return quote;
    } catch (error) {
      if (controller.signal.aborted || requestId !== quoteRequestRef.current) return null;
      setQuoteState({ key, status: 'error', quote: null, error: bookingErrorMessage(error) });
      return null;
    }
  };

  const handleApplyPromo = async () => {
    if (pendingBooking || paymentState !== 'idle' || quoteState.status === 'loading') return;
    const code = promoInput.trim().toUpperCase();
    const quote = await loadQuote(code);
    if (quote) setAppliedPromoCode(code);
  };

  const confirmPaidBooking = (booking) => {
    clearCheckoutAttempt(user.id);
    checkoutUncertainRef.current = false;
    setPendingBooking(null);
    setConfirmedBooking(booking);
    setPaymentState('idle');
    loyaltyStore.reload();
    bookingStore.loadList(true);
    scrollToTop();
  };

  const handleCheckOutcome = async () => {
    if (checkoutBusyRef.current) return;
    checkoutBusyRef.current = true;
    setPaymentState('checking');
    setPaymentError('');
    try {
      const attempt = readCheckoutAttempt(user.id);
      if (!attempt) throw new Error('Chưa xác nhận được đơn trước. Vui lòng kiểm tra Vé của tôi.');
      const booking = await recoverCheckoutAttempt(attempt);
      if (booking.status === 'CONFIRMED') {
        confirmPaidBooking(booking);
        return;
      }
      if (booking.status !== 'PENDING_PAYMENT') {
        clearCheckoutAttempt(user.id);
        checkoutUncertainRef.current = false;
        checkoutBusyRef.current = false;
        setPaymentState('idle');
        expirePendingBooking(booking);
        return;
      }
      saveCheckoutAttempt(user.id, { kind: 'payment', code: booking.code });
      checkoutUncertainRef.current = false;
      setPendingBooking(booking);
      setHoldSeconds(bookingHoldRemainingSeconds(booking.expiresAt) ?? 0);
      setSelectedShowtimeId(booking.showtimeId);
      setCinemaChoice('');
      setDateChoice('');
      setSelectedSeats(booking.seats.map((seat) => ({ id: seat.code, showtimeSeatId: seat.showtimeSeatId, price: seat.finalPrice })));
      setPaymentState('idle');
      setPaymentError(`Đơn ${booking.code} đang chờ thanh toán. Có thể tiếp tục với đơn này.`);
      if (booking.movieSlug && booking.movieSlug !== movie?.slug) {
        navigate(`/booking/${booking.movieSlug}?showtime=${booking.showtimeId}`);
      }
    } catch (error) {
      if (error.checkoutCreateRejected) {
        clearCheckoutAttempt(user.id);
        checkoutUncertainRef.current = false;
        setPaymentState('idle');
        setPaymentError(bookingErrorMessage(error));
        return;
      }
      checkoutUncertainRef.current = true;
      setPaymentState('uncertain');
      setPaymentError(error?.name === 'Error' ? error.message : bookingErrorMessage(error));
    } finally {
      checkoutBusyRef.current = false;
    }
  };

  const handleConfirmBooking = async (event) => {
    event.preventDefault();
    if (checkoutBusyRef.current || paymentState !== 'idle' || quoteState.status === 'loading') return;
    try {
      if (!pendingBooking && readCheckoutAttempt(user.id)) {
        await handleCheckOutcome();
        return;
      }
    } catch {
      setPaymentError('Không đọc được trạng thái đơn trước. Vui lòng kiểm tra Vé của tôi.');
      return;
    }
    if (pendingBooking && Date.parse(pendingBooking.expiresAt) <= Date.now()) {
      expirePendingBooking(pendingBooking);
      return;
    }

    if (!activeShowtime) {
      setSeatError('Vui lòng chọn suất chiếu hợp lệ.');
      setStep(0);
      return;
    }

    if (selectedSeats.length === 0) {
      setSeatError('Vui lòng chọn ít nhất một ghế trên sơ đồ phòng chiếu.');
      setStep(1);
      return;
    }

    const validation = validateBookingForm({
      name: customerName,
      email: customerEmail,
      phone: customerPhone,
    });

    if (!validation.isValid) {
      setFormErrors(validation.errors);
      return;
    }

    if (paymentMethod === 'POINTS' && !pointsLoaded) {
      setPaymentError('Chưa tải được số dư Marumo Point. Vui lòng thử lại hoặc chọn VNPAY.');
      return;
    }

    if (!pendingBooking && Object.keys(fnbSelection).length > 0 && fnbCatalog.status !== 'ready') {
      setPaymentError('Chưa tải lại được món đã chọn. Vui lòng quay lại bắp nước và thử lại trước khi đặt vé.');
      return;
    }

    if (!pendingBooking && !currentQuote) {
      if (await loadQuote()) setPaymentError('Báo giá đã được cập nhật. Vui lòng xem lại và nhấn Thanh toán để xác nhận.');
      return;
    }

    checkoutBusyRef.current = true;
    setFormErrors({});
    setPaymentError('');
    setPaymentState('sending');

    const seatIds = selectedSeats.map((seat) => String(seat.showtimeSeatId));

    let booking = pendingBooking;
    let writeStarted = false;
    try {
      if (!booking) {
        const payload = {
          requestId: crypto.randomUUID(),
          showtimeId: activeShowtime.id,
          seatIds,
          quoteToken: currentQuote.quoteToken,
          ...(fnbLines.length > 0 ? {
            items: fnbLines.map(({ branchProductId, comboId, quantity }) => branchProductId
              ? { branchProductId, quantity }
              : { comboId, quantity }),
          } : {}),
          ...(appliedPromoCode ? { promoCode: appliedPromoCode } : {}),
        };
        saveCheckoutAttempt(user.id, { kind: 'create', payload });
        writeStarted = true;
        booking = await createBooking(payload);
        setPendingBooking(booking);
        setHoldSeconds(bookingHoldRemainingSeconds(booking.expiresAt) ?? 0);
      }
      saveCheckoutAttempt(user.id, { kind: 'payment', code: booking.code });
      writeStarted = true;

      if (paymentMethod === 'VNPAY') {
        const paid = await payBooking(booking.id, 'VNPAY');
        window.location.assign(paid.paymentUrl);
        return;
      }

      const paid = await payBooking(booking.id, 'POINTS');
      confirmPaidBooking(paid.booking);
    } catch (error) {
      if (writeStarted && isBookingOutcomeUnknown(error)) {
        checkoutUncertainRef.current = true;
        setPaymentState('uncertain');
        setPaymentError('Chưa xác nhận được kết quả giữ ghế hoặc thanh toán. Kiểm tra kết quả để tiếp tục với đơn trước.');
        return;
      }
      if (!booking && writeStarted) clearCheckoutAttempt(user.id);
      setPaymentState('idle');
      if (!booking && error?.body?.code === 'PRICE_CHANGED') {
        await loadQuote();
        setPaymentError('Giá vé vừa thay đổi. Vui lòng xem lại báo giá mới và nhấn Thanh toán để xác nhận.');
        return;
      }
      if (booking && error?.body?.code === 'BOOKING_EXPIRED') {
        checkoutBusyRef.current = false;
        expirePendingBooking(booking);
        return;
      }
      setPaymentError(bookingErrorMessage(error));
    } finally {
      checkoutBusyRef.current = false;
    }
  };

  if (authStatus === 'loading') {
    return (
      <main className="section">
        <div className="container catalog-state">Đang kiểm tra phiên đăng nhập…</div>
      </main>
    );
  }

  if (!user) {
    if (authStatus === 'error') return (
      <main className="section">
        <div className="container catalog-state">
          <p role="alert">{authError}</p>
          <button type="button" className="btn btn-primary" onClick={refreshSession}>Kiểm tra phiên</button>
        </div>
      </main>
    );
    return <Navigate to="/dang-nhap" replace state={{ from: `${pathname}${search}` }} />;
  }

  if (catalog.moviesStatus === 'loading' || catalog.moviesStatus === 'idle') {
    return (
      <main className="section">
        <div className="container catalog-state">Đang tải thông tin phim…</div>
      </main>
    );
  }

  if (catalog.moviesStatus === 'error') {
    return (
      <main className="section">
        <div className="container catalog-state">
          <p role="alert">{catalog.moviesError}</p>
          <button type="button" className="btn btn-primary" onClick={() => catalogStore.reloadMovies()}>Thử lại</button>
        </div>
      </main>
    );
  }

  if (!movie) {
    return (
      <main className="section">
        <div className="container catalog-state">
          Không tìm thấy phim cho liên kết này. <Link to="/movies">Về danh sách phim</Link>
        </div>
      </main>
    );
  }

  if (!detail || detail.status === 'loading' || detail.status === 'idle') {
    return (
      <main ref={bindPage} className="section">
        <div className="container catalog-state">Đang tải suất chiếu…</div>
      </main>
    );
  }

  if (detail.status === 'error') {
    return (
      <main ref={bindPage} className="section">
        <div className="container catalog-state">{detail.error}</div>
      </main>
    );
  }

  if (confirmedBooking) {
    const startLabels = bookingShowtimeLabels(confirmedBooking.showtime);
    return (
      <main ref={bindPage} className="section">
        <div className="container">
          <div className="ticket-confirmation-card">
            <div className="ticket-confirm-banner">
              <CheckCircle2 size={28} aria-hidden="true" />
              <div>
                <h1 style={{ fontSize: '1.375rem', marginBottom: '2px' }}>
                  Đặt vé thành công
                </h1>
                <p style={{ fontSize: '0.875rem' }}>
                  Vé đã được xác nhận — xuất trình mã QR khi vào rạp.
                </p>
              </div>
            </div>

            <div className="ticket-confirm-body">
              <div className="ticket-qr-row">
                <div>
                  <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
                    Mã đặt vé
                  </div>
                  <div className="ticket-code-mono" style={{ marginBottom: '10px' }}>
                    {confirmedBooking.code}
                  </div>
                  <h2 style={{ fontSize: '1.5rem', marginBottom: '6px' }}>
                    {confirmedBooking.movieTitle || movie.title}
                  </h2>
                  <p style={{ color: 'var(--color-text-secondary)', fontSize: '0.9375rem' }}>
                    {confirmedBooking.showtime?.branchName || activeShowtime?.cinemaName} ·{' '}
                    {confirmedBooking.showtime?.auditoriumName || activeShowtime?.auditoriumName}
                  </p>
                  <p className="tabular-nums" style={{ fontWeight: 600, marginTop: '4px' }}>
                    {startLabels.dateLabel} lúc {startLabels.timeLabel} (
                    {confirmedBooking.showtime?.formatName ||
                      activeShowtime?.formatLabel ||
                      activeShowtime?.format}
                    )
                  </p>
                </div>

                <BookingQrSvg
                  bookingCode={confirmedBooking.code}
                  label={`Mã QR vé ${confirmedBooking.code}`}
                />
              </div>

              <div className="summary-line">
                <span>Ghế đã chọn</span>
                <strong className="tabular-nums">
                  {confirmedBooking.seats.map((seat) => seat.code).join(', ')}
                </strong>
              </div>
              {confirmedBooking.fnbOrder && confirmedBooking.fnbOrder.items.length > 0 && (
                <>
                  {confirmedBooking.fnbOrder.items.map((item, index) => (
                    <div className="summary-line summary-line--muted" key={`${item.code}-${index}`}>
                      <span>{item.name} × {item.quantity}</span>
                      <span className="tabular-nums">{formatCurrency(item.lineTotal)}</span>
                    </div>
                  ))}
                  <div className="summary-line summary-line--muted">
                    <span>Bắp nước</span>
                    <span className="tabular-nums">{formatCurrency(confirmedBooking.fnbOrder.totalAmount)}</span>
                  </div>
                </>
              )}
              <div className="summary-line">
                <span>Phương thức thanh toán</span>
                <span>{PAYMENT_METHOD_LABELS[paymentMethod] || paymentMethod}</span>
              </div>
              <div className="summary-total-row">
                <span>Tổng đã thanh toán</span>
                <span className="summary-total-amount tabular-nums">
                  {formatCurrency(bookingPayTotal(confirmedBooking))}
                </span>
              </div>

              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <Link to={`/tickets/${confirmedBooking.code}`} className="btn btn-primary">
                  Xem chi tiết vé
                </Link>
                <Link to="/tickets" className="btn btn-outline">
                  Tất cả vé của tôi
                </Link>
                <Link to="/movies" className="btn btn-outline">
                  Đặt phim khác
                </Link>
              </div>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main ref={bindPage}>
      <section className="booking-page-header">
        <div className="container booking-header-row">
          <div>
            <h1 className="booking-movie-title">{movie.title}</h1>
            <p className="booking-movie-sub tabular-nums">
              {movie.genre} · {movie.duration} phút · Phân loại {movie.ageRating}
            </p>
          </div>

          <button
            type="button"
            className="booking-cancel-btn"
            onClick={handleCancelTransaction}
          >
            <span>{pendingBooking ? 'Rời trang đặt vé' : 'Hủy giao dịch'}</span>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <nav className="booking-stepper" aria-label="Các bước đặt vé">
            {BOOKING_STEPS.map((label, index) => (
              <span
                key={label}
                className={`booking-step ${step === index ? 'is-active' : ''} ${step > index ? 'is-done' : ''}`}
                aria-current={step === index ? 'step' : undefined}
              >
                <span className="booking-step-index" aria-hidden="true">
                  {index + 1}
                </span>
                <span>{label}</span>
              </span>
            ))}
          </nav>

          <div className="booking-layout">
            <div className="booking-main-col">
              {holdNotice && (
                <div className="booking-notice" role="status">
                  {holdNotice}
                </div>
              )}

              {step === 0 && (
                <div className="booking-block">
                  <h2 className="booking-block-title">Chọn rạp, ngày và suất chiếu</h2>

                  {selectedShowtimeId && !activeShowtime && (
                    <p className="booking-step-hint" role="alert">
                      Suất chiếu đã chọn không còn khả dụng. Vui lòng chọn lại suất chiếu.
                    </p>
                  )}

                  <div className="booking-selectors-grid">
                    <div className="form-field">
                      <label htmlFor="booking-cinema" className="form-label">
                        Rạp chiếu
                      </label>
                      <select
                        id="booking-cinema"
                        className="form-select"
                        value={activeCinemaId}
                        onChange={(event) => handleCinemaChange(event.target.value)}
                      >
                        {cinemaOptions.length === 0 ? (
                          <option value="">Chưa có rạp mở bán</option>
                        ) : (
                          cinemaOptions.map((cinema) => (
                            <option key={cinema.cinemaId} value={cinema.cinemaId}>
                              {cinema.cinemaName} · {cinema.city}
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div className="form-field">
                      <label htmlFor="booking-date" className="form-label">
                        Ngày xem phim
                      </label>
                      <select
                        id="booking-date"
                        className="form-select"
                        value={activeDateId}
                        onChange={(event) => handleDateChange(event.target.value)}
                      >
                        {dateOptions.length === 0 ? (
                          <option value="">Chưa có ngày mở bán</option>
                        ) : (
                          dateOptions.map((date) => (
                            <option key={date.id} value={date.id}>
                              {date.fullLabel}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                  </div>

                  {matchingShowtimes.length === 0 && (
                    <p className="booking-step-hint" style={{ marginBottom: '10px' }}>
                      Chưa có suất chiếu mở bán cho lựa chọn này.
                    </p>
                  )}
                  <div
                    role="radiogroup"
                    aria-label="Các suất chiếu hiện có"
                    style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
                  >
                    {Object.entries(
                      matchingShowtimes.reduce((acc, slot) => {
                        const key = slot.formatLabel || slot.format;
                        if (!acc[key]) acc[key] = [];
                        acc[key].push(slot);
                        return acc;
                      }, {})
                    ).map(([formatName, slots]) => (
                      <div key={formatName}>
                        <div
                          style={{
                            fontSize: '0.8125rem',
                            fontWeight: 700,
                            color: 'var(--color-text-secondary)',
                            marginBottom: '8px',
                          }}
                        >
                          {formatLabels[formatName] || formatName}
                        </div>
                        <div className="booking-slots-wrap">
                          {slots.map((slot) => {
                            const isActive = activeShowtime?.id === slot.id;
                            return (
                              <button
                                key={slot.id}
                                type="button"
                                role="radio"
                                aria-checked={isActive}
                                className={`booking-slot-btn ${isActive ? 'is-active' : ''}`}
                                onClick={() => handleShowtimeSelect(slot.id)}
                              >
                                <span className="booking-slot-time tabular-nums">
                                  {slot.time}
                                </span>
                                <span className="booking-slot-format">{slot.auditoriumName || slot.formatLabel}</span>
                                <span className="booking-slot-seats tabular-nums">{slot.availableSeats} ghế trống</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {step === 1 && (
                <div className="booking-seat-step">
                  <div className="booking-seat-head">
                    <div>
                      <h2 className="booking-block-title">
                        Chọn ghế {activeShowtime ? `(${activeShowtime.auditoriumName})` : ''}
                      </h2>
                      <p className="booking-step-hint">
                        Chọn tối đa {MAX_SEATS} ghế. Đồng hồ giữ ghế bắt đầu khi
                        bạn nhấn Thanh toán.
                      </p>
                    </div>
                    <span className="booking-seat-count tabular-nums">
                      {selectedSeats.length}/{MAX_SEATS} ghế
                    </span>
                  </div>

                  {seatError && (
                    <div className="form-error" role="alert" style={{ marginBottom: '10px' }}>
                      {seatError}
                    </div>
                  )}

                  {seatEntry.status === 'ready' && seatEntry.seats.length > 0 ? (
                    <SeatMap
                      seatRows={seatRows}
                      selectedSeatIds={selectedSeats.map((seat) => seat.id)}
                      onToggleSeat={handleToggleSeat}
                    />
                  ) : (
                    <div className="catalog-state">
                      {seatEntry.status === 'error'
                        ? seatEntry.error
                        : seatEntry.status === 'ready'
                          ? 'Suất chiếu này chưa có sơ đồ ghế.'
                          : 'Đang tải sơ đồ ghế từ hệ thống…'}
                    </div>
                  )}
                </div>
              )}

              {step === 2 && activeShowtimeId && (
                <ConcessionsCatalog
                  catalogState={fnbCatalog}
                  selection={fnbSelection}
                  onQuantityChange={handleQuantityChange}
                  onRetry={() => fetchFnbCatalog(activeShowtimeId)}
                />
              )}

              {step === 3 && (
                <div className="booking-block">
                  <h2 className="booking-block-title">Thông tin thanh toán</h2>

                  <form
                    id="booking-payment-form"
                    className="payment-form"
                    onSubmit={handleConfirmBooking}
                    noValidate
                  >
                    <div className="payment-section">
                      <h3 className="booking-subtitle">Khuyến mãi</h3>
                      <label htmlFor="promo-code-input" className="form-label">
                        Mã ưu đãi (không bắt buộc)
                      </label>
                      <div className="promo-input-row">
                        <input
                          id="promo-code-input"
                          type="text"
                          className="form-input"
                          placeholder="Nhập mã ưu đãi"
                          value={promoInput}
                          disabled={pendingBooking !== null || paymentState !== 'idle' || quoteState.status === 'loading'}
                          onChange={(event) => setPromoInput(event.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={handleApplyPromo}
                          disabled={pendingBooking !== null || paymentState !== 'idle' || quoteState.status === 'loading'}
                        >
                          Áp dụng
                        </button>
                      </div>
                      <p className="booking-step-hint">
                        {pendingBooking
                          ? 'Giá và ưu đãi đã được chốt cho đơn đang giữ.'
                          : appliedPromoCode
                          ? `Mã ${appliedPromoCode} đã được kiểm tra trong báo giá hiện tại.`
                          : 'Áp dụng mã để xem giá sau giảm trước khi thanh toán.'}
                      </p>
                    </div>

                    <div className="payment-section">
                      <h3 className="booking-subtitle">Thông tin người nhận vé</h3>

                      <div className="form-field">
                        <label htmlFor="guest-name" className="form-label">
                          Họ và tên
                        </label>
                        <input
                          id="guest-name"
                          autoComplete="name"
                          aria-invalid={Boolean(formErrors.name)}
                          aria-describedby={formErrors.name ? 'guest-name-error' : undefined}
                          type="text"
                          className="form-input"
                          placeholder="Họ tên người nhận vé"
                          value={customerName}
                          onChange={(event) => setContactOverride((previous) => ({ ...previous, name: event.target.value }))}
                        />
                        {formErrors.name && (
                          <span id="guest-name-error" className="form-error" role="alert">
                            {formErrors.name}
                          </span>
                        )}
                      </div>

                      <div className="form-field">
                        <label htmlFor="guest-email" className="form-label">
                          Địa chỉ email
                        </label>
                        <input
                          id="guest-email"
                          autoComplete="email"
                          aria-invalid={Boolean(formErrors.email)}
                          aria-describedby={formErrors.email ? 'guest-email-error' : undefined}
                          type="email"
                          className="form-input"
                          placeholder="ticket@example.com"
                          value={customerEmail}
                          onChange={(event) => setContactOverride((previous) => ({ ...previous, email: event.target.value }))}
                        />
                        {formErrors.email && (
                          <span id="guest-email-error" className="form-error" role="alert">
                            {formErrors.email}
                          </span>
                        )}
                      </div>

                      <div className="form-field">
                        <label htmlFor="guest-phone" className="form-label">
                          Số điện thoại
                        </label>
                        <input
                          id="guest-phone"
                          autoComplete="tel"
                          aria-invalid={Boolean(formErrors.phone)}
                          aria-describedby={formErrors.phone ? 'guest-phone-error' : undefined}
                          type="tel"
                          className="form-input"
                          placeholder="+84 909 123 456"
                          value={customerPhone}
                          onChange={(event) => setContactOverride((previous) => ({ ...previous, phone: event.target.value }))}
                        />
                        {formErrors.phone && (
                          <span id="guest-phone-error" className="form-error" role="alert">
                            {formErrors.phone}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="payment-section">
                      <h3 className="booking-subtitle">Phương thức thanh toán</h3>
                      <div
                        className="payment-methods"
                        role="radiogroup"
                        aria-label="Phương thức thanh toán"
                      >
                        {PAYMENT_METHODS.map((method) => {
                          const pointsUnavailable = method.id === 'POINTS' && !pointsLoaded;
                          return (
                            <div
                              key={method.id}
                              style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}
                            >
                              <button
                                type="button"
                                role="radio"
                                aria-checked={paymentMethod === method.id}
                                className={`payment-option ${paymentMethod === method.id ? 'is-active' : ''}`}
                                disabled={pointsUnavailable || paymentState !== 'idle'}
                                onClick={() => setPaymentMethod(method.id)}
                                style={
                                  method.id === 'POINTS'
                                    ? { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', textAlign: 'left' }
                                    : undefined
                                }
                              >
                                <span>{method.label}</span>
                                {method.id === 'POINTS' && (
                                  <span className="tabular-nums" style={{ fontSize: '0.75rem', fontWeight: 700 }}>
                                    {pointsLoaded
                                      ? `${pointsBalance.toLocaleString('vi-VN')} điểm`
                                      : loyalty.status === 'error' ? 'Không khả dụng' : 'Đang tải số dư điểm…'}
                                  </span>
                                )}
                              </button>
                              {method.id === 'POINTS' && pointsLoaded && (
                                <p className="payment-option-note">
                                  {pendingBooking
                                    ? `Đơn cần ${requiredPoints.toLocaleString('vi-VN')} điểm sau ưu đãi.`
                                    : `Tạm tính ${requiredPoints.toLocaleString('vi-VN')} điểm trước ưu đãi. Số điểm chính thức được chốt khi đặt vé.`}
                                  {' '}1 điểm đổi {formatCurrency(loyalty.rates.redeemVndPerPoint)}. Số điểm thanh toán làm tròn lên.
                                </p>
                              )}
                              {method.id === 'POINTS' && loyalty.status === 'error' && (
                                <p className="payment-option-note" role="alert">{loyalty.error}</p>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {paymentError && (
                        <div className="form-error" role="alert" style={{ marginTop: '10px' }}>
                          {paymentError}
                        </div>
                      )}
                    </div>
                  </form>
                </div>
              )}
            </div>

            <aside className="booking-summary-card" aria-label="Tóm tắt đặt vé">
              {quoteState.status === 'loading' && <p role="status" className="summary-hint">Đang kiểm tra giá từ hệ thống…</p>}
              {quoteState.error && <p role="alert" className="form-error">{quoteState.error}</p>}
              {pendingBooking && (
                <div className={`hold-timer ${holdSeconds <= 60 ? 'is-warning' : ''}`}>
                  <span>Thời gian giữ ghế</span>
                  <strong className="tabular-nums" role="timer">
                    {formatHoldTime(holdSeconds)}
                  </strong>
                </div>
              )}

              <div className="summary-movie-row">
                {movie.posterImage && (
                  <img
                    src={movie.posterImage}
                    alt=""
                    className="summary-poster"
                    referrerPolicy="no-referrer"
                  />
                )}
                <div>
                  <strong className="summary-movie-title">{movie.title}</strong>
                  <div className="summary-movie-meta">
                    {activeShowtime?.cinemaName || activeCinema?.cinemaName || 'Chưa chọn rạp'}
                  </div>
                  <div className="summary-movie-time tabular-nums">
                    {activeDate?.fullLabel} · {activeShowtime?.time}{' '}
                    {activeShowtime
                      ? `(${activeShowtime.formatLabel || activeShowtime.format})`
                      : ''}
                  </div>
                </div>
              </div>

              <div className="summary-line">
                <span>Ghế ({selectedSeats.length})</span>
                <strong className="tabular-nums">
                  {selectedSeats.length > 0
                    ? selectedSeats.map((seat) => seat.id).join(', ')
                    : 'Chưa chọn'}
                </strong>
              </div>

              {displayedPricing?.items.map((item) => {
                const labels = item.seatIds.map((id) => selectedSeats.find((seat) => String(seat.showtimeSeatId) === id)?.id ?? id).join(', ');
                const p = item.pricing;
                return <div key={item.seatIds.join(',')} className="payment-section">
                  <div className="summary-line"><span>{['COUPLE', 'SWEETBOX'].includes(item.seatType) ? `Cặp ${labels}` : `Ghế ${labels}`}</span><strong className="tabular-nums">{formatCurrency(p.finalPrice)}</strong></div>
                  <div className="summary-line summary-line--muted"><span>Giá cơ bản</span><span className="tabular-nums">{formatCurrency(p.basePrice)}</span></div>
                  {p.screenFormatAdjustment !== 0 && <div className="summary-line summary-line--muted"><span>Điều chỉnh định dạng</span><span className="tabular-nums">{formatCurrency(p.screenFormatAdjustment)}</span></div>}
                  {p.seatAdjustment !== 0 && <div className="summary-line summary-line--muted"><span>Điều chỉnh vị trí</span><span className="tabular-nums">{formatCurrency(p.seatAdjustment)}</span></div>}
                  {p.movieOrEventAdjustment !== 0 && <div className="summary-line summary-line--muted"><span>Điều chỉnh suất chiếu</span><span className="tabular-nums">{formatCurrency(p.movieOrEventAdjustment)}</span></div>}
                  {p.discountAmount > 0 && <div className="summary-line summary-line--muted"><span>Ưu đãi</span><span className="tabular-nums">−{formatCurrency(p.discountAmount)}</span></div>}
                  {['COUPLE', 'SWEETBOX'].includes(item.seatType) && <p className="summary-hint">Tổng giá cho cả cặp, gồm hai người.</p>}
                </div>;
              })}

              <div className="summary-line summary-line--muted">
                <span>Tiền vé</span>
                <span className="tabular-nums">{formatCurrency(pendingBooking?.subtotalAmount ?? totals.ticketSubtotal)}</span>
              </div>

              {displayedFnbSubtotal > 0 && (
                <div className="summary-line summary-line--muted">
                  <span>Bắp nước ({displayedFnbCount} món)</span>
                  <span className="tabular-nums">{formatCurrency(displayedFnbSubtotal)}</span>
                </div>
              )}

              {(pendingBooking?.discountAmount ?? currentQuote?.totalDiscount ?? 0) > 0 && (
                <div className="summary-line summary-line--muted">
                  <span>Giảm giá</span>
                  <span className="tabular-nums">−{formatCurrency(pendingBooking?.discountAmount ?? currentQuote?.totalDiscount ?? 0)}</span>
                </div>
              )}

              <div className="summary-total-row">
                <span>Tổng cộng</span>
                <span className="summary-total-amount tabular-nums">
                  {formatCurrency(paymentTotal)}
                </span>
              </div>

              <div className="summary-actions">
                {step > 0 && !pendingBooking && paymentState === 'idle' && (
                  <button type="button" className="btn btn-ghost" onClick={handleBack}>
                    Quay lại
                  </button>
                )}

                {step === 0 && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleShowtimeContinue}
                    disabled={!activeShowtime}
                  >
                    Chọn ghế
                  </button>
                )}

                {step === 1 && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleSeatContinue}
                    disabled={selectedSeats.length === 0 || quoteState.status === 'loading'}
                  >
                    Tiếp tục
                  </button>
                )}

                {step === 2 && (
                  <button type="button" className="btn btn-primary" onClick={handleFoodContinue} disabled={quoteState.status === 'loading'}>
                    Tiếp tục
                  </button>
                )}

                {step === 3 && paymentState === 'uncertain' && (
                  <button type="button" className="btn btn-primary" onClick={handleCheckOutcome}>
                    Kiểm tra kết quả
                  </button>
                )}

                {step === 3 && paymentState !== 'uncertain' && (
                  <button
                    type="submit"
                    form="booking-payment-form"
                    className="btn btn-primary"
                    disabled={paymentState !== 'idle' || quoteState.status === 'loading'}
                  >
                    <Ticket size={18} aria-hidden="true" />
                    <span>
                      {paymentState === 'checking'
                        ? 'Đang kiểm tra kết quả…'
                        : paymentState === 'idle'
                        ? 'Thanh toán'
                        : paymentMethod === 'VNPAY'
                          ? 'Đang chuyển tới VNPAY…'
                          : 'Đang xử lý thanh toán…'}
                    </span>
                  </button>
                )}
              </div>

              {step === 1 && selectedSeats.length === 0 && (
                <p className="summary-hint">Chọn ít nhất một ghế để tiếp tục.</p>
              )}
            </aside>
          </div>
        </div>
      </section>
    </main>
  );
}
