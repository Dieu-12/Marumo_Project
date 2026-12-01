import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Armchair, ArrowLeft, Edit2, Eye, MapPin, Plus, RefreshCw, Search, X } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatNumber } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { BranchFormModal } from './BranchFormModal.jsx';
import { CinemaShowtimesSection } from './CinemaShowtimesSection.jsx';
import { SeatMapEditor } from './SeatMapEditor.jsx';
import {
  EMPTY_AUDITORIUM_FORM,
  EMPTY_BRANCH_FORM,
  EMPTY_OPTIONS,
  READY_WRITE,
  changedFields,
  formatAuditoriumPayload,
  formatBranchPayload,
  matchesPayload,
  sortById,
  startRequest,
} from './cinemaFormHelpers.js';
import './CinemasPage.css';
import './CinemaDetailPage.css';

const INITIAL_SEAT_STATE = {
  status: 'idle',
  auditorium: null,
  layout: null,
  seatTypes: [],
  seats: [],
  error: '',
};

function CinemaDetailContent({ branchId }) {
  const { canManageCinemaBranch, expireSession, pushToast } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const canManage = canManageCinemaBranch(branchId);

  const [branch, setBranch] = useState(null);
  const [branchStatus, setBranchStatus] = useState('loading');
  const [branchError, setBranchError] = useState(null);
  const [options, setOptions] = useState(EMPTY_OPTIONS);
  const [optionsStatus, setOptionsStatus] = useState('loading');
  const [optionsError, setOptionsError] = useState(null);
  const [auditoriums, setAuditoriums] = useState([]);
  const [auditoriumStatus, setAuditoriumStatus] = useState('loading');
  const [auditoriumError, setAuditoriumError] = useState(null);
  const [roomSearch, setRoomSearch] = useState('');
  const [roomStatusFilter, setRoomStatusFilter] = useState('ALL');
  const [selectedRoomId, setSelectedRoomId] = useState(null);
  const [seatState, setSeatState] = useState(INITIAL_SEAT_STATE);
  const [branchShowtimes, setBranchShowtimes] = useState([]);
  const [showtimesStatus, setShowtimesStatus] = useState('loading');
  const [showtimesError, setShowtimesError] = useState(null);

  const [branchFormOpen, setBranchFormOpen] = useState(false);
  const [branchForm, setBranchForm] = useState(EMPTY_BRANCH_FORM);
  const [branchFormError, setBranchFormError] = useState('');
  const [branchWrite, setBranchWrite] = useState(READY_WRITE);

  const [auditoriumFormOpen, setAuditoriumFormOpen] = useState(false);
  const [editingAuditorium, setEditingAuditorium] = useState(null);
  const [auditoriumForm, setAuditoriumForm] = useState(EMPTY_AUDITORIUM_FORM);
  const [auditoriumFormError, setAuditoriumFormError] = useState('');
  const [auditoriumWrite, setAuditoriumWrite] = useState(READY_WRITE);
  const [roomInfoModal, setRoomInfoModal] = useState(null);

  const lifecycle = useRef(0);
  const requests = useRef({});
  const selectedRoomIdRef = useRef(null);
  const seatEditorSectionRef = useRef(null);

  const loadSeatMap = useCallback(async (roomId) => {
    if (!roomId) {
      selectedRoomIdRef.current = null;
      setSelectedRoomId(null);
      setSeatState(INITIAL_SEAT_STATE);
      return;
    }
    selectedRoomIdRef.current = roomId;
    setSelectedRoomId(roomId);
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'seatMap');
    setSeatState({ ...INITIAL_SEAT_STATE, status: 'loading' });
    try {
      const result = await adminApi.branches.auditoriums.seats.get(branchId, roomId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current || selectedRoomIdRef.current !== roomId) return;
      setSeatState({ status: 'ready', ...result, error: '' });
      setAuditoriums((current) => sortById([...current.filter((room) => room.id !== result.auditorium.id), result.auditorium]));
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current || selectedRoomIdRef.current !== roomId) return;
      setSeatState({ ...INITIAL_SEAT_STATE, status: 'error', error: apiErrorMessage(error) });
      expireSession(error);
    }
  }, [branchId, expireSession]);

  const refreshOptions = useCallback(async () => {
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'options');
    setOptionsStatus('loading');
    setOptionsError(null);
    try {
      const result = await adminApi.branches.options({ signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setOptions(result);
      setOptionsStatus('ready');
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setOptionsError(error);
      setOptionsStatus('error');
      expireSession(error);
    }
  }, [expireSession]);

  const loadBranchShowtimes = useCallback(async () => {
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'showtimes');
    setShowtimesStatus('loading');
    setShowtimesError(null);
    try {
      const rows = await adminApi.showtimes.listByBranch(branchId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setBranchShowtimes(rows);
      setShowtimesStatus('ready');
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setShowtimesError(error);
      setShowtimesStatus('error');
      expireSession(error);
    }
  }, [branchId, expireSession]);

  const refreshAll = useCallback(async () => {
    const epoch = lifecycle.current;
    const branchController = startRequest(requests, 'branchDetail');
    const roomsController = startRequest(requests, 'auditoriums');
    setBranchStatus('loading');
    setBranchError(null);
    setAuditoriumStatus('loading');
    setAuditoriumError(null);

    const branchReq = adminApi.branches.get(branchId, { signal: branchController.signal })
      .then((result) => {
        if (branchController.signal.aborted || epoch !== lifecycle.current) return;
        setBranch(result);
        setBranchStatus('ready');
      })
      .catch((error) => {
        if (branchController.signal.aborted || epoch !== lifecycle.current) return;
        setBranchError(error);
        setBranchStatus('error');
        expireSession(error);
      });

    const roomsReq = adminApi.branches.auditoriums.listAll(branchId, {}, { signal: roomsController.signal })
      .then((rows) => {
        if (roomsController.signal.aborted || epoch !== lifecycle.current) return;
        const sorted = sortById(rows);
        setAuditoriums(sorted);
        setAuditoriumStatus('ready');
        const preferredId = selectedRoomIdRef.current && sorted.some((room) => room.id === selectedRoomIdRef.current)
          ? selectedRoomIdRef.current
          : sorted[0]?.id || null;
        if (preferredId) {
          loadSeatMap(preferredId);
        } else {
          selectedRoomIdRef.current = null;
          setSelectedRoomId(null);
          setSeatState(INITIAL_SEAT_STATE);
        }
      })
      .catch((error) => {
        if (roomsController.signal.aborted || epoch !== lifecycle.current) return;
        setAuditoriumError(error);
        setAuditoriumStatus('error');
        expireSession(error);
      });

    await Promise.all([branchReq, roomsReq, refreshOptions(), loadBranchShowtimes()]);
  }, [branchId, expireSession, loadBranchShowtimes, loadSeatMap, refreshOptions]);

  const bindCinemaDetail = useCallback((node) => {
    if (!node) return undefined;
    lifecycle.current += 1;
    refreshAll();
    return () => {
      lifecycle.current += 1;
      Object.values(requests.current).forEach((controller) => controller.abort());
      requests.current = {};
      selectedRoomIdRef.current = null;
    };
  }, [refreshAll]);

  const roomTypeNames = useMemo(() => new Map(options.roomTypes.map((roomType) => [String(roomType.id), roomType.name])), [options.roomTypes]);
  const formatNames = useMemo(() => new Map(options.formats.map((format) => [Number(format.id), format.name])), [options.formats]);

  const activeRoomsCount = useMemo(() => auditoriums.filter((room) => room.isActive).length, [auditoriums]);
  const totalCapacity = useMemo(() => auditoriums.reduce((sum, room) => sum + Number(room.capacity || 0), 0), [auditoriums]);
  const activeShowtimesCount = useMemo(
    () => branchShowtimes.filter((st) => ['SCHEDULED', 'OPEN_FOR_BOOKING', 'DELAYED'].includes(st.statusCode || st.status)).length,
    [branchShowtimes]
  );
  const filteredAuditoriums = useMemo(() => {
    const query = roomSearch.trim().toLowerCase();
    return auditoriums.filter((room) => {
      if (roomStatusFilter === 'ACTIVE' && !room.isActive) return false;
      if (roomStatusFilter === 'INACTIVE' && room.isActive) return false;
      return !query || [room.name, room.code, room.roomTypeName].some((value) => String(value || '').toLowerCase().includes(query));
    });
  }, [auditoriums, roomSearch, roomStatusFilter]);

  const selectedRoom = useMemo(
    () => auditoriums.find((room) => room.id === selectedRoomId) || null,
    [auditoriums, selectedRoomId]
  );

  const openEditBranch = () => {
    if (!branch) return;
    setBranchForm({
      ...EMPTY_BRANCH_FORM,
      name: branch.name || '',
      phone: branch.phone || '',
      email: branch.email || '',
      description: branch.description || '',
      status: branch.status,
    });
    setBranchFormError('');
    setBranchWrite(READY_WRITE);
    setBranchFormOpen(true);
  };

  const closeBranchForm = () => {
    if (branchWrite.phase !== 'ready') return;
    setBranchFormOpen(false);
    setBranchWrite(READY_WRITE);
  };

  const finishBranchSave = (saved) => {
    setBranch(saved);
    setBranchStatus('ready');
    setBranchError('');
    setBranchWrite(READY_WRITE);
    setBranchFormOpen(false);
    pushToast(t('cinemas.toastBranchUpdated'));
  };

  const handleBranchSubmit = async (event) => {
    event.preventDefault();
    if (!branch || branchWrite.phase !== 'ready') return;
    const snapshot = branchWrite.snapshot || {
      operation: 'update',
      targetId: branch.id,
      payload: changedFields(formatBranchPayload(branchForm, false), branch),
    };
    if (!Object.keys(snapshot.payload).length) {
      closeBranchForm();
      return;
    }
    const epoch = lifecycle.current;
    setBranchWrite({ phase: 'saving', snapshot });
    setBranchFormError('');
    try {
      const saved = await adminApi.branches.update(snapshot.targetId, snapshot.payload);
      if (epoch !== lifecycle.current) return;
      finishBranchSave(saved);
    } catch (error) {
      if (epoch !== lifecycle.current) return;
      setBranchFormError(apiErrorMessage(error, locale));
      setBranchWrite(error.outcomeUnknown ? { phase: 'uncertain', snapshot } : READY_WRITE);
      expireSession(error);
    }
  };

  const checkBranchSave = async () => {
    if (branchWrite.phase !== 'uncertain') return;
    const { snapshot } = branchWrite;
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'branchCheck');
    setBranchWrite({ phase: 'checking', snapshot });
    try {
      const saved = await adminApi.branches.get(snapshot.targetId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      if (saved && matchesPayload(saved, snapshot.payload)) {
        finishBranchSave(saved);
        return;
      }
      setBranchWrite({ phase: 'ready', snapshot });
      setBranchFormError(t('cinemas.checkBranchUnconfirmed'));
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setBranchWrite(error.status === 404 ? READY_WRITE : { phase: 'uncertain', snapshot });
      setBranchFormError(apiErrorMessage(error, locale));
      expireSession(error);
    }
  };

  const openCreateAuditorium = () => {
    setEditingAuditorium(null);
    setAuditoriumForm({ ...EMPTY_AUDITORIUM_FORM });
    setAuditoriumFormError('');
    setAuditoriumWrite(READY_WRITE);
    setAuditoriumFormOpen(true);
  };

  const openEditAuditorium = (auditorium) => {
    setEditingAuditorium(auditorium);
    setAuditoriumForm({
      ...EMPTY_AUDITORIUM_FORM,
      name: auditorium.name || '',
      roomTypeId: String(auditorium.roomTypeId),
      formatIds: auditorium.formatIds.map(String),
      description: auditorium.description || '',
      screenWidth: auditorium.screenWidth === null ? '' : String(auditorium.screenWidth),
      screenHeight: auditorium.screenHeight === null ? '' : String(auditorium.screenHeight),
      isActive: Boolean(auditorium.isActive),
    });
    setAuditoriumFormError('');
    setAuditoriumWrite(READY_WRITE);
    setAuditoriumFormOpen(true);
  };

  const closeAuditoriumForm = () => {
    if (auditoriumWrite.phase !== 'ready') return;
    setAuditoriumFormOpen(false);
    setAuditoriumWrite(READY_WRITE);
  };

  const finishAuditoriumSave = (saved, snapshot) => {
    setAuditoriums((current) => sortById([...current.filter((room) => room.id !== saved.id), saved]));
    setAuditoriumWrite(READY_WRITE);
    setAuditoriumFormOpen(false);
    pushToast(t(snapshot.operation === 'create' ? 'cinemas.toastRoomCreated' : 'cinemas.toastRoomUpdated'));
    loadSeatMap(saved.id);
  };

  const handleAuditoriumSubmit = async (event) => {
    event.preventDefault();
    if (auditoriumWrite.phase !== 'ready') return;
    const snapshot = auditoriumWrite.snapshot || {
      operation: editingAuditorium ? 'update' : 'create',
      branchId,
      targetId: editingAuditorium?.id,
      payload: editingAuditorium
        ? changedFields(formatAuditoriumPayload(auditoriumForm, false), editingAuditorium)
        : formatAuditoriumPayload(auditoriumForm, true),
    };
    if (snapshot.payload.formatIds?.length === 0) {
      setAuditoriumFormError(t('cinemas.selectFormatError'));
      return;
    }
    if (!Object.keys(snapshot.payload).length) {
      closeAuditoriumForm();
      return;
    }
    const epoch = lifecycle.current;
    setAuditoriumWrite({ phase: 'saving', snapshot });
    setAuditoriumFormError('');
    try {
      const saved = snapshot.operation === 'create'
        ? await adminApi.branches.auditoriums.create(snapshot.branchId, snapshot.payload)
        : await adminApi.branches.auditoriums.update(snapshot.branchId, snapshot.targetId, snapshot.payload);
      if (epoch !== lifecycle.current) return;
      finishAuditoriumSave(saved, snapshot);
    } catch (error) {
      if (epoch !== lifecycle.current) return;
      setAuditoriumFormError(apiErrorMessage(error, locale));
      setAuditoriumWrite(error.outcomeUnknown ? { phase: 'uncertain', snapshot } : READY_WRITE);
      expireSession(error);
    }
  };

  const checkAuditoriumSave = async () => {
    if (auditoriumWrite.phase !== 'uncertain') return;
    const { snapshot } = auditoriumWrite;
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'auditoriumCheck');
    setAuditoriumWrite({ phase: 'checking', snapshot });
    try {
      const saved = snapshot.operation === 'create'
        ? (await adminApi.branches.auditoriums.listAll(snapshot.branchId, {}, { signal: controller.signal }))
          .find((room) => room.code === snapshot.payload.code.toUpperCase())
        : await adminApi.branches.auditoriums.get(snapshot.branchId, snapshot.targetId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      if (saved && matchesPayload(saved, snapshot.payload)) {
        finishAuditoriumSave(saved, snapshot);
        return;
      }
      setAuditoriumWrite({ phase: 'ready', snapshot });
      setAuditoriumFormError(saved && snapshot.operation === 'create'
        ? t('cinemas.checkRoomDuplicate')
        : t('cinemas.checkRoomUnconfirmed'));
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setAuditoriumWrite(error.status === 404 ? READY_WRITE : { phase: 'uncertain', snapshot });
      setAuditoriumFormError(apiErrorMessage(error, locale));
      expireSession(error);
    }
  };

  const handleSelectRoom = (room, shouldScroll = false) => {
    if (selectedRoomIdRef.current !== room.id || seatState.status === 'error') {
      loadSeatMap(room.id);
    }
    if (shouldScroll) {
      seatEditorSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSeatsUpdated = (result) => {
    if (selectedRoomIdRef.current === result.auditorium.id) {
      setSeatState({ status: 'ready', ...result, error: '' });
    }
    setAuditoriums((current) => sortById([...current.filter((room) => room.id !== result.auditorium.id), result.auditorium]));
  };

  const auditoriumFormLocked = auditoriumWrite.phase !== 'ready' || Boolean(auditoriumWrite.snapshot);

  return (
    <div ref={bindCinemaDetail}>
      <div className="cinema-detail-breadcrumb">
        <Link to="/cinemas" className="cinema-back-link">
          <ArrowLeft size={15} aria-hidden="true" />
          <span>{t('cinemas.backToList')}</span>
        </Link>
      </div>

      <PageHeader
        title={branch?.name || t('cinemas.branchDetailDefault')}
        subtitle={branch ? `${branch.code} · ${branch.city || t('cinemas.locationUnavailable')}` : t('cinemas.loadingBranchDetails')}
        actions={
          <>
            <Button variant="secondary" onClick={refreshAll} disabled={branchStatus === 'loading' || auditoriumStatus === 'loading'}>
              <RefreshCw size={15} aria-hidden="true" /> {t('common.refresh')}
            </Button>
            {branch && canManage ? (
              <Button variant="secondary" onClick={openEditBranch}>
                <Edit2 size={15} aria-hidden="true" /> {t('cinemas.editBranch')}
              </Button>
            ) : null}
            {branch && canManage ? (
              <Button variant="primary" onClick={openCreateAuditorium}>
                <Plus size={15} aria-hidden="true" /> {t('cinemas.addRoom')}
              </Button>
            ) : null}
          </>
        }
      />

      {branchStatus === 'error' ? (
        <div className="cinema-inline-error" role="alert">
          <span>{apiErrorMessage(branchError, locale)}</span>
          <Button variant="secondary" size="sm" onClick={refreshAll}>{t('common.retry')}</Button>
        </div>
      ) : null}

      {branchStatus === 'loading' && !branch ? (
        <div className="surface-card cinema-detail-loading">
          <p role="status">{t('cinemas.loadingBranchDetails')}</p>
        </div>
      ) : null}

      {branch ? (
        <>
          <div className="cinema-detail-summary-strip">
            <div className="summary-tile">
              <span className="summary-tile-label">{t('cinemas.roomsCountTile')}</span>
              <span className="summary-tile-value tabular-nums">{formatNumber(auditoriums.length, locale)}</span>
            </div>
            <div className="summary-tile">
              <span className="summary-tile-label">{t('cinemas.activeRoomsTile')}</span>
              <span className="summary-tile-value tabular-nums">{formatNumber(activeRoomsCount, locale)}</span>
            </div>
            <div className="summary-tile">
              <span className="summary-tile-label">{t('cinemas.totalCapacityLabel')}</span>
              <span className="summary-tile-value tabular-nums">{formatNumber(totalCapacity, locale)}</span>
            </div>
            <div className="summary-tile">
              <span className="summary-tile-label">{t('showtimes.summaryUpcomingTile')}</span>
              <span className="summary-tile-value tabular-nums">{formatNumber(activeShowtimesCount, locale)}</span>
            </div>
          </div>

          <section className="surface-card cinema-info-card">
            <div className="detail-kv-grid">
              <div className="detail-kv">
                <span className="detail-kv-label">{t('cinemas.address')}</span>
                <span className="detail-kv-value">
                  <MapPin size={13} aria-hidden="true" /> {branch.address || '—'}
                  {branch.addressDetail ? `, ${branch.addressDetail}` : ''}
                </span>
              </div>
              <div className="detail-kv">
                <span className="detail-kv-label">{t('common.status')}</span>
                <span className="detail-kv-value"><StatusBadge status={branch.status} /></span>
              </div>
              <div className="detail-kv">
                <span className="detail-kv-label">{t('common.phone')}</span>
                <span className="detail-kv-value">{branch.phone || '—'}</span>
              </div>
              <div className="detail-kv">
                <span className="detail-kv-label">{t('common.email')}</span>
                <span className="detail-kv-value">{branch.email || '—'}</span>
              </div>
              <div className="detail-kv cinema-detail-description">
                <span className="detail-kv-label">{t('common.description')}</span>
                <span className="detail-kv-value">{branch.description || '—'}</span>
              </div>
            </div>
          </section>

          <section className="cinema-detail-section">
            <div className="cinema-detail-section-header">
              <div>
                <h2>{t('cinemas.screeningRooms')}</h2>
                <p>
                  {auditoriumStatus === 'ready'
                    ? (filteredAuditoriums.length === auditoriums.length
                      ? t('cinemas.allRoomsCount', { count: auditoriums.length })
                      : t('cinemas.filteredRoomsCount', { shown: filteredAuditoriums.length, total: auditoriums.length }))
                    : t('cinemas.roomsSubtitle')}
                </p>
              </div>
              <div className="cinema-rooms-controls">
                <div className="data-table-search-wrap cinema-room-search-wrap">
                  <Search size={15} className="data-table-search-icon" aria-hidden="true" />
                  <input
                    type="text"
                    className="data-table-search"
                    value={roomSearch}
                    onChange={(event) => setRoomSearch(event.target.value)}
                    placeholder={t('cinemas.roomSearchPlaceholder')}
                    aria-label={t('cinemas.roomSearchPlaceholder')}
                  />
                  {roomSearch ? (
                    <button
                      type="button"
                      className="data-table-clear-search"
                      onClick={() => setRoomSearch('')}
                      aria-label={t('table.clearSearch')}
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                </div>
                <select
                  className="data-table-filter-select"
                  aria-label={t('cinemas.filterRoomStatusAria')}
                  value={roomStatusFilter}
                  onChange={(event) => setRoomStatusFilter(event.target.value)}
                >
                  <option value="ALL">{t('cinemas.allRoomStatuses')}</option>
                  <option value="ACTIVE">{tStatus('ACTIVE')}</option>
                  <option value="INACTIVE">{tStatus('INACTIVE')}</option>
                </select>
                {canManage ? (
                  <Button variant="primary" size="sm" onClick={openCreateAuditorium}>
                    <Plus size={14} aria-hidden="true" /> {t('cinemas.addRoom')}
                  </Button>
                ) : null}
              </div>
            </div>

            {optionsStatus === 'error' ? (
              <div className="cinema-inline-error" role="alert">
                <span>{t('cinemas.optionsLoadError')}</span>
                <Button variant="secondary" size="sm" onClick={refreshOptions}>{t('common.retry')}</Button>
              </div>
            ) : null}

            {auditoriumStatus === 'error' ? (
              <div className="cinema-inline-error" role="alert">
                <span>{apiErrorMessage(auditoriumError, locale)}</span>
                <Button variant="secondary" size="sm" onClick={refreshAll}>{t('common.retry')}</Button>
              </div>
            ) : null}

            {auditoriumStatus === 'loading' && !auditoriums.length ? (
              <div className="surface-card cinema-detail-loading">
                <p role="status">{t('cinemas.loadingRoomDetails')}</p>
              </div>
            ) : !filteredAuditoriums.length ? (
              <div className="surface-card">
                <EmptyState
                  title={t('cinemas.emptyRoomsTitle')}
                  description={t('cinemas.emptyRoomsDescription')}
                  action={canManage && !auditoriums.length ? (
                    <Button variant="primary" onClick={openCreateAuditorium}>
                      <Plus size={15} aria-hidden="true" /> {t('cinemas.addRoom')}
                    </Button>
                  ) : null}
                />
              </div>
            ) : (
              <div className="room-cards-grid">
                {filteredAuditoriums.map((room) => {
                  const isSelected = room.id === selectedRoomId;
                  return (
                    <article key={room.id} className={`surface-card room-card ${isSelected ? 'room-card--selected' : ''}`.trim()}>
                      <div className="room-card-top">
                        <div>
                          <div className="room-card-title-row">
                            <h3 className="room-card-title">{room.name}</h3>
                            <span className="mono-code room-code-pill">{room.code}</span>
                          </div>
                          <div className="room-card-subtitle">{room.roomTypeName || roomTypeNames.get(String(room.roomTypeId)) || '—'}</div>
                        </div>
                        <StatusBadge status={room.isActive ? 'ACTIVE' : 'INACTIVE'} />
                      </div>

                      <div className="room-card-specs">
                        <div className="room-spec-row">
                          <span className="room-spec-label">{t('cinemas.capacityLabel')}</span>
                          <span className="room-spec-value tabular-nums">{t('cinemas.capacitySeats', { count: formatNumber(room.capacity, locale) })}</span>
                        </div>
                        <div className="room-spec-row">
                          <span className="room-spec-label">{t('cinemas.screenDimensions')}</span>
                          <span className="room-spec-value tabular-nums">{room.screenWidth || '—'} × {room.screenHeight || '—'}</span>
                        </div>
                        <div className="room-spec-row room-spec-row--formats">
                          <span className="room-spec-label">{t('cinemas.colFormats')}</span>
                          <span className="room-spec-value">
                            {room.formatIds.map((formatId) => formatNames.get(formatId) || `#${formatId}`).join(' · ')}
                          </span>
                        </div>
                      </div>

                      <div className="room-card-actions">
                        <Button
                          variant={isSelected ? 'primary' : 'secondary'}
                          size="sm"
                          onClick={() => handleSelectRoom(room, true)}
                        >
                          <Armchair size={14} aria-hidden="true" />
                          <span>{isSelected ? t('cinemas.managingSeats') : t('cinemas.manageSeats')}</span>
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setRoomInfoModal(room)}>
                          <Eye size={14} aria-hidden="true" />
                          <span>{t('cinemas.roomDetailsBtn')}</span>
                        </Button>
                        {canManage ? (
                          <Button variant="ghost" size="sm" onClick={() => openEditAuditorium(room)}>
                            <Edit2 size={14} aria-hidden="true" />
                            <span>{t('cinemas.editRoom')}</span>
                          </Button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section id="cinema-seat-editor" ref={seatEditorSectionRef} className="cinema-detail-section">
            <div className="cinema-detail-section-header">
              <div>
                <h2>{t('seats.sectionTitle')}</h2>
                <p>{t('seats.sectionSubtitle')}</p>
              </div>
              {auditoriums.length > 0 ? (
                <div className="room-switcher-tabs" role="tablist" aria-label={t('cinemas.screeningRooms')}>
                  {auditoriums.map((room) => (
                    <button
                      key={room.id}
                      type="button"
                      role="tab"
                      aria-selected={room.id === selectedRoomId}
                      className={`room-switcher-tab ${room.id === selectedRoomId ? 'is-active' : ''}`.trim()}
                      onClick={() => handleSelectRoom(room, false)}
                    >
                      <span>{room.name}</span>
                      <span className="room-switcher-tab-count tabular-nums">{room.capacity}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {selectedRoom ? (
              <SeatMapEditor
                key={selectedRoom.id}
                branchId={branchId}
                auditorium={selectedRoom}
                canManage={canManage}
                seatState={seatState}
                onRetry={() => loadSeatMap(selectedRoom.id)}
                onSeatsUpdated={handleSeatsUpdated}
                expireSession={expireSession}
                pushToast={pushToast}
              />
            ) : auditoriumStatus === 'ready' ? (
              <div className="surface-card">
                <EmptyState
                  title={t('cinemas.emptyRoomsTitle')}
                  description={t('seats.selectRoomPrompt')}
                />
              </div>
            ) : null}
          </section>

          <CinemaShowtimesSection
            branch={branch}
            auditoriums={auditoriums}
            showtimes={branchShowtimes}
            showtimesStatus={showtimesStatus}
            showtimesError={showtimesError}
            onRetry={loadBranchShowtimes}
            onShowtimeSaved={loadBranchShowtimes}
          />
        </>
      ) : null}

      <BranchFormModal
        isOpen={branchFormOpen}
        editingBranch={branch}
        branchForm={branchForm}
        setBranchForm={setBranchForm}
        branchFormError={branchFormError}
        branchWrite={branchWrite}
        onClose={closeBranchForm}
        onSubmit={handleBranchSubmit}
        onCheckResult={checkBranchSave}
      />

      <Modal
        isOpen={auditoriumFormOpen}
        onClose={closeAuditoriumForm}
        title={editingAuditorium ? t('cinemas.editRoomTitle', { name: editingAuditorium.name }) : t('cinemas.createRoomTitle')}
        subtitle={t('cinemas.roomFormSubtitle')}
        footer={
          <>
            <Button variant="secondary" onClick={closeAuditoriumForm} disabled={auditoriumWrite.phase !== 'ready'}>
              {t('common.cancel')}
            </Button>
            {['uncertain', 'checking'].includes(auditoriumWrite.phase) ? (
              <Button variant="primary" onClick={checkAuditoriumSave} disabled={auditoriumWrite.phase === 'checking'}>
                {auditoriumWrite.phase === 'checking' ? t('common.checking') : t('common.checkResult')}
              </Button>
            ) : (
              <Button
                variant="primary"
                type="submit"
                form="auditorium-form"
                disabled={auditoriumWrite.phase !== 'ready' || optionsStatus !== 'ready'}
              >
                {auditoriumWrite.phase === 'saving'
                  ? t('common.saving')
                  : auditoriumWrite.snapshot
                    ? t('common.retrySave')
                    : editingAuditorium
                      ? t('common.saveChanges')
                      : t('cinemas.createRoomBtn')}
              </Button>
            )}
          </>
        }
      >
        <form id="auditorium-form" onSubmit={handleAuditoriumSubmit}>
          {auditoriumFormError ? <div className="cinema-form-error" role="alert">{auditoriumFormError}</div> : null}
          {optionsStatus === 'error' ? (
            <div className="cinema-inline-error" role="alert">
              <span>{apiErrorMessage(optionsError, locale)}</span>
              <Button variant="secondary" size="sm" onClick={refreshOptions}>{t('common.retry')}</Button>
            </div>
          ) : null}
          {optionsStatus === 'loading' ? <p role="status">{t('cinemas.loadingOptions')}</p> : null}
          <fieldset className="form-grid cinema-form-fields" disabled={auditoriumFormLocked || optionsStatus !== 'ready'}>
            {!editingAuditorium ? (
              <div className="form-field">
                <label htmlFor="room-code" className="form-label">{t('cinemas.roomCode')}</label>
                <input
                  id="room-code"
                  className="form-input"
                  value={auditoriumForm.code}
                  onChange={(event) => setAuditoriumForm({ ...auditoriumForm, code: event.target.value.toUpperCase() })}
                  maxLength={30}
                  pattern="[A-Z0-9][A-Z0-9_\-]*"
                  required
                />
              </div>
            ) : null}
            <div className="form-field">
              <label htmlFor="room-name" className="form-label">{t('cinemas.roomName')}</label>
              <input
                id="room-name"
                className="form-input"
                value={auditoriumForm.name}
                onChange={(event) => setAuditoriumForm({ ...auditoriumForm, name: event.target.value })}
                maxLength={100}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="room-type" className="form-label">{t('cinemas.roomType')}</label>
              <select
                id="room-type"
                className="form-select"
                value={auditoriumForm.roomTypeId}
                onChange={(event) => setAuditoriumForm({ ...auditoriumForm, roomTypeId: event.target.value })}
                required
              >
                <option value="">{t('cinemas.selectRoomType')}</option>
                {editingAuditorium && !roomTypeNames.has(String(editingAuditorium.roomTypeId)) ? (
                  <option value={editingAuditorium.roomTypeId} disabled>
                    {t('cinemas.inactiveSuffix', { name: editingAuditorium.roomTypeName })}
                  </option>
                ) : null}
                {options.roomTypes.map((roomType) => (
                  <option key={roomType.id} value={roomType.id}>{roomType.name}</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="room-status" className="form-label">{t('common.status')}</label>
              <select
                id="room-status"
                className="form-select"
                value={auditoriumForm.isActive ? 'active' : 'inactive'}
                onChange={(event) => setAuditoriumForm({ ...auditoriumForm, isActive: event.target.value === 'active' })}
              >
                <option value="active">{tStatus('ACTIVE')}</option>
                <option value="inactive">{tStatus('INACTIVE')}</option>
              </select>
            </div>
            <div className="form-field form-field--full">
              <span className="form-label">{t('cinemas.supportedFormats')}</span>
              <div className="cinema-format-options">
                {[
                  ...options.formats,
                  ...(editingAuditorium?.formatIds || [])
                    .filter((id) => !formatNames.has(id))
                    .map((id) => ({ id, name: t('cinemas.inactiveSuffix', { name: `#${id}` }) })),
                ].map((format) => (
                  <label key={format.id} className="cinema-format-option">
                    <input
                      type="checkbox"
                      checked={auditoriumForm.formatIds.includes(String(format.id))}
                      onChange={() =>
                        setAuditoriumForm((current) => ({
                          ...current,
                          formatIds: current.formatIds.includes(String(format.id))
                            ? current.formatIds.filter((id) => id !== String(format.id))
                            : [...current.formatIds, String(format.id)],
                        }))
                      }
                    />
                    <span>{format.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="room-width" className="form-label">{t('cinemas.screenWidth')}</label>
              <input
                id="room-width"
                type="number"
                className="form-input"
                value={auditoriumForm.screenWidth}
                onChange={(event) => setAuditoriumForm({ ...auditoriumForm, screenWidth: event.target.value })}
                min="0.01"
                max="999999.99"
                step="0.01"
              />
            </div>
            <div className="form-field">
              <label htmlFor="room-height" className="form-label">{t('cinemas.screenHeight')}</label>
              <input
                id="room-height"
                type="number"
                className="form-input"
                value={auditoriumForm.screenHeight}
                onChange={(event) => setAuditoriumForm({ ...auditoriumForm, screenHeight: event.target.value })}
                min="0.01"
                max="999999.99"
                step="0.01"
              />
            </div>
            <div className="form-field form-field--full">
              <label htmlFor="room-description" className="form-label">{t('common.description')}</label>
              <textarea
                id="room-description"
                className="form-input cinema-textarea"
                value={auditoriumForm.description}
                onChange={(event) => setAuditoriumForm({ ...auditoriumForm, description: event.target.value })}
                maxLength={500}
                rows={3}
              />
            </div>
          </fieldset>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(roomInfoModal)}
        onClose={() => setRoomInfoModal(null)}
        title={roomInfoModal?.name || t('cinemas.roomDetailDefault')}
        subtitle={roomInfoModal ? roomInfoModal.code : ''}
        footer={<Button variant="secondary" onClick={() => setRoomInfoModal(null)}>{t('common.close')}</Button>}
      >
        {roomInfoModal ? (
          <div className="detail-kv-grid">
            <div className="detail-kv">
              <span className="detail-kv-label">{t('cinemas.roomTypeLabel')}</span>
              <span className="detail-kv-value">{roomInfoModal.roomTypeName || roomTypeNames.get(String(roomInfoModal.roomTypeId)) || '—'}</span>
            </div>
            <div className="detail-kv">
              <span className="detail-kv-label">{t('cinemas.capacityLabel')}</span>
              <span className="detail-kv-value tabular-nums">{t('cinemas.capacitySeats', { count: formatNumber(roomInfoModal.capacity, locale) })}</span>
            </div>
            <div className="detail-kv">
              <span className="detail-kv-label">{t('common.status')}</span>
              <span className="detail-kv-value"><StatusBadge status={roomInfoModal.isActive ? 'ACTIVE' : 'INACTIVE'} /></span>
            </div>
            <div className="detail-kv">
              <span className="detail-kv-label">{t('cinemas.colFormats')}</span>
              <span className="detail-kv-value">{roomInfoModal.formatIds.map((formatId) => formatNames.get(formatId) || `#${formatId}`).join(' · ')}</span>
            </div>
            <div className="detail-kv">
              <span className="detail-kv-label">{t('cinemas.screenDimensions')}</span>
              <span className="detail-kv-value">{roomInfoModal.screenWidth || '—'} × {roomInfoModal.screenHeight || '—'}</span>
            </div>
            <div className="detail-kv cinema-detail-description">
              <span className="detail-kv-label">{t('common.description')}</span>
              <span className="detail-kv-value">{roomInfoModal.description || '—'}</span>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

export function CinemaDetailPage() {
  const { branchId } = useParams();
  return <CinemaDetailContent key={branchId} branchId={branchId} />;
}
