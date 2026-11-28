import { useCallback, useMemo, useRef, useState } from 'react';
import { Edit2, Eye, MapPin, Plus, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatNumber } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import './CinemasPage.css';

const EMPTY_BRANCH_FORM = {
  code: '',
  name: '',
  phone: '',
  email: '',
  description: '',
  status: 'INACTIVE',
};

const EMPTY_AUDITORIUM_FORM = {
  code: '',
  name: '',
  roomTypeId: '',
  formatIds: [],
  description: '',
  screenWidth: '',
  screenHeight: '',
  isActive: true,
};

const BRANCH_STATUS_LABELS = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  CLOSED: 'Closed',
};

const EMPTY_OPTIONS = { roomTypes: [], formats: [] };
const READY_WRITE = { phase: 'ready', snapshot: null };

function sameField(left, right) {
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((value) => right.includes(value));
  return left === right;
}

function changedFields(payload, original) {
  return Object.fromEntries(Object.entries(payload).filter(([key, value]) => !sameField(value, original[key])));
}

function matchesPayload(record, payload) {
  return Object.entries(payload).every(([key, value]) => sameField(record[key], key === 'code' ? value.toUpperCase() : value));
}

function startRequest(requests, key) {
  requests.current[key]?.abort();
  const controller = new AbortController();
  requests.current[key] = controller;
  return controller;
}

function sortById(rows) {
  return [...rows].sort((left, right) => {
    const leftId = BigInt(left.id);
    const rightId = BigInt(right.id);
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
  });
}

function branchStatusLabel(status) {
  return BRANCH_STATUS_LABELS[status] || status;
}

function formatBranchPayload(values, create) {
  const branch = {
    name: values.name.trim(),
    phone: values.phone.trim() || null,
    email: values.email.trim() || null,
    description: values.description.trim() || null,
    status: values.status,
  };
  if (create) branch.code = values.code.trim();
  return branch;
}

function formatAuditoriumPayload(values, create) {
  const auditorium = {
    name: values.name.trim(),
    roomTypeId: Number(values.roomTypeId),
    formatIds: values.formatIds.map(Number),
    description: values.description.trim() || null,
    screenWidth: values.screenWidth === '' ? null : Number(values.screenWidth),
    screenHeight: values.screenHeight === '' ? null : Number(values.screenHeight),
    isActive: values.isActive,
  };
  if (create) auditorium.code = values.code.trim();
  return auditorium;
}

export function CinemasPage() {
  const { canCreateCinemaBranches, canManageCinemaBranch, expireSession, pushToast } = useAdminStore();
  const [branches, setBranches] = useState([]);
  const [branchStatus, setBranchStatus] = useState('loading');
  const [branchError, setBranchError] = useState('');
  const [options, setOptions] = useState(EMPTY_OPTIONS);
  const [optionsStatus, setOptionsStatus] = useState('loading');
  const [optionsError, setOptionsError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [branchFormOpen, setBranchFormOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState(null);
  const [branchForm, setBranchForm] = useState(EMPTY_BRANCH_FORM);
  const [branchFormError, setBranchFormError] = useState('');
  const [branchWrite, setBranchWrite] = useState(READY_WRITE);
  const [detailBranch, setDetailBranch] = useState(null);
  const [detailStatus, setDetailStatus] = useState('idle');
  const [detailError, setDetailError] = useState('');
  const [auditoriums, setAuditoriums] = useState([]);
  const [auditoriumStatus, setAuditoriumStatus] = useState('idle');
  const [auditoriumError, setAuditoriumError] = useState('');
  const [auditoriumSearch, setAuditoriumSearch] = useState('');
  const [auditoriumStatusFilter, setAuditoriumStatusFilter] = useState('ALL');
  const [auditoriumFormOpen, setAuditoriumFormOpen] = useState(false);
  const [editingAuditorium, setEditingAuditorium] = useState(null);
  const [auditoriumForm, setAuditoriumForm] = useState(EMPTY_AUDITORIUM_FORM);
  const [auditoriumFormError, setAuditoriumFormError] = useState('');
  const [auditoriumWrite, setAuditoriumWrite] = useState(READY_WRITE);
  const [roomDetail, setRoomDetail] = useState(null);
  const [roomDetailError, setRoomDetailError] = useState('');
  const [roomDetailLoading, setRoomDetailLoading] = useState(false);
  const lifecycle = useRef(0);
  const requests = useRef({});
  const activeBranchId = useRef(null);

  const refreshBranches = useCallback(async () => {
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'branches');
    setBranchStatus('loading');
    setBranchError('');
    try {
      const rows = await adminApi.branches.listAll({}, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setBranches(sortById(rows));
      setBranchStatus('ready');
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setBranchError(apiErrorMessage(error));
      setBranchStatus('error');
      expireSession(error);
    }
  }, [expireSession]);

  const refreshOptions = useCallback(async () => {
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'options');
    setOptionsStatus('loading');
    setOptionsError('');
    try {
      const result = await adminApi.branches.options({ signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setOptions(result);
      setOptionsStatus('ready');
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setOptionsError(apiErrorMessage(error));
      setOptionsStatus('error');
      expireSession(error);
    }
  }, [expireSession]);

  const refreshAuditoriums = useCallback(async (branchId) => {
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'auditoriums');
    setAuditoriumStatus('loading');
    setAuditoriumError('');
    try {
      const rows = await adminApi.branches.auditoriums.listAll(branchId, {}, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current || activeBranchId.current !== branchId) return;
      setAuditoriums(sortById(rows));
      setAuditoriumStatus('ready');
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current || activeBranchId.current !== branchId) return;
      setAuditoriumError(apiErrorMessage(error));
      setAuditoriumStatus('error');
      expireSession(error);
    }
  }, [expireSession]);

  const bindCinemaPage = useCallback((node) => {
    if (!node) return undefined;
    lifecycle.current += 1;
    refreshBranches();
    refreshOptions();
    return () => {
      lifecycle.current += 1;
      Object.values(requests.current).forEach((controller) => controller.abort());
      requests.current = {};
      activeBranchId.current = null;
    };
  }, [refreshBranches, refreshOptions]);

  const cities = useMemo(() => ['ALL', ...new Set(branches.map((branch) => branch.city).filter(Boolean))], [branches]);
  const filteredBranches = useMemo(() => {
    const query = search.trim().toLowerCase();
    return branches.filter((branch) => {
      if (statusFilter !== 'ALL' && branch.status !== statusFilter) return false;
      if (cityFilter !== 'ALL' && branch.city !== cityFilter) return false;
      return !query || [branch.name, branch.code, branch.city, branch.address, branch.phone]
        .some((value) => String(value || '').toLowerCase().includes(query));
    });
  }, [branches, search, statusFilter, cityFilter]);
  const activeCount = useMemo(() => branches.filter((branch) => branch.status === 'ACTIVE').length, [branches]);
  const totalCapacity = useMemo(() => auditoriums.reduce((sum, auditorium) => sum + Number(auditorium.capacity || 0), 0), [auditoriums]);
  const roomTypeNames = useMemo(() => new Map(options.roomTypes.map((roomType) => [String(roomType.id), roomType.name])), [options.roomTypes]);
  const formatNames = useMemo(() => new Map(options.formats.map((format) => [Number(format.id), format.name])), [options.formats]);
  const branchFormLocked = branchWrite.phase !== 'ready' || Boolean(branchWrite.snapshot);
  const auditoriumFormLocked = auditoriumWrite.phase !== 'ready' || Boolean(auditoriumWrite.snapshot);

  const openCreateBranch = () => {
    setEditingBranch(null);
    setBranchForm({ ...EMPTY_BRANCH_FORM });
    setBranchFormError('');
    setBranchWrite(READY_WRITE);
    setBranchFormOpen(true);
  };

  const openEditBranch = (branch) => {
    setEditingBranch(branch);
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

  const finishBranchSave = (saved, snapshot) => {
    setBranches((current) => sortById([...current.filter((branch) => branch.id !== saved.id), saved]));
    if (activeBranchId.current === saved.id) {
      requests.current.branchDetail?.abort();
      setDetailBranch(saved);
      setDetailStatus('ready');
      setDetailError('');
    }
    setBranchWrite(READY_WRITE);
    setBranchFormOpen(false);
    pushToast(snapshot.operation === 'create' ? 'Đã tạo rạp.' : 'Đã cập nhật rạp.');
    refreshBranches();
  };

  const handleBranchSubmit = async (event) => {
    event.preventDefault();
    if (branchWrite.phase !== 'ready') return;
    const snapshot = branchWrite.snapshot || {
      operation: editingBranch ? 'update' : 'create',
      targetId: editingBranch?.id,
      payload: editingBranch ? changedFields(formatBranchPayload(branchForm, false), editingBranch) : formatBranchPayload(branchForm, true),
    };
    if (!Object.keys(snapshot.payload).length) {
      closeBranchForm();
      return;
    }
    const epoch = lifecycle.current;
    setBranchWrite({ phase: 'saving', snapshot });
    setBranchFormError('');
    try {
      const saved = snapshot.operation === 'create'
        ? await adminApi.branches.create(snapshot.payload)
        : await adminApi.branches.update(snapshot.targetId, snapshot.payload);
      if (epoch !== lifecycle.current) return;
      finishBranchSave(saved, snapshot);
    } catch (error) {
      if (epoch !== lifecycle.current) return;
      setBranchFormError(apiErrorMessage(error));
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
      const saved = snapshot.operation === 'create'
        ? (await adminApi.branches.listAll({}, { signal: controller.signal })).find((branch) => branch.code === snapshot.payload.code.toUpperCase())
        : await adminApi.branches.get(snapshot.targetId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      if (saved && matchesPayload(saved, snapshot.payload)) {
        finishBranchSave(saved, snapshot);
        return;
      }
      setBranchWrite({ phase: 'ready', snapshot });
      setBranchFormError(saved && snapshot.operation === 'create'
        ? 'Đã có rạp cùng mã nhưng dữ liệu khác. Kiểm tra rạp trước khi tạo lại.'
        : 'Đã kiểm tra máy chủ. Thay đổi chưa được xác nhận. Có thể gửi lại cùng dữ liệu.');
      refreshBranches();
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setBranchWrite(error.status === 404 ? READY_WRITE : { phase: 'uncertain', snapshot });
      setBranchFormError(apiErrorMessage(error));
      expireSession(error);
    }
  };

  const openBranchDetail = async (branch) => {
    activeBranchId.current = branch.id;
    setDetailBranch(branch);
    setDetailStatus('loading');
    setDetailError('');
    setAuditoriums([]);
    setAuditoriumStatus('loading');
    setAuditoriumError('');
    const epoch = lifecycle.current;
    const detailController = startRequest(requests, 'branchDetail');
    const detailRequest = adminApi.branches.get(branch.id, { signal: detailController.signal })
      .then((result) => {
        if (!detailController.signal.aborted && epoch === lifecycle.current && activeBranchId.current === branch.id) {
          setDetailBranch(result);
          setDetailStatus('ready');
        }
      })
      .catch((error) => {
        if (!detailController.signal.aborted && epoch === lifecycle.current && activeBranchId.current === branch.id) {
          setDetailError(apiErrorMessage(error));
          setDetailStatus('error');
          expireSession(error);
        }
      });
    await Promise.all([detailRequest, refreshAuditoriums(branch.id)]);
  };

  const closeBranchDetail = () => {
    activeBranchId.current = null;
    requests.current.branchDetail?.abort();
    requests.current.auditoriums?.abort();
    requests.current.auditoriumDetail?.abort();
    setDetailBranch(null);
    setDetailStatus('idle');
    setAuditoriums([]);
    setAuditoriumStatus('idle');
    setAuditoriumSearch('');
    setAuditoriumStatusFilter('ALL');
    setRoomDetail(null);
    setRoomDetailLoading(false);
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
    setAuditoriums((current) => sortById([...current.filter((auditorium) => auditorium.id !== saved.id), saved]));
    setAuditoriumWrite(READY_WRITE);
    setAuditoriumFormOpen(false);
    pushToast(snapshot.operation === 'create' ? 'Đã tạo phòng chiếu.' : 'Đã cập nhật phòng chiếu.');
    refreshAuditoriums(snapshot.branchId);
  };

  const handleAuditoriumSubmit = async (event) => {
    event.preventDefault();
    if (!detailBranch || auditoriumWrite.phase !== 'ready') return;
    const snapshot = auditoriumWrite.snapshot || {
      operation: editingAuditorium ? 'update' : 'create',
      branchId: detailBranch.id,
      targetId: editingAuditorium?.id,
      payload: editingAuditorium ? changedFields(formatAuditoriumPayload(auditoriumForm, false), editingAuditorium) : formatAuditoriumPayload(auditoriumForm, true),
    };
    if (snapshot.payload.formatIds?.length === 0) {
      setAuditoriumFormError('Select at least one supported format.');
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
      setAuditoriumFormError(apiErrorMessage(error));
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
        ? (await adminApi.branches.auditoriums.listAll(snapshot.branchId, {}, { signal: controller.signal })).find((auditorium) => auditorium.code === snapshot.payload.code.toUpperCase())
        : await adminApi.branches.auditoriums.get(snapshot.branchId, snapshot.targetId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      if (saved && matchesPayload(saved, snapshot.payload)) {
        finishAuditoriumSave(saved, snapshot);
        return;
      }
      setAuditoriumWrite({ phase: 'ready', snapshot });
      setAuditoriumFormError(saved && snapshot.operation === 'create'
        ? 'Đã có phòng cùng mã nhưng dữ liệu khác. Kiểm tra phòng trước khi tạo lại.'
        : 'Đã kiểm tra máy chủ. Thay đổi chưa được xác nhận. Có thể gửi lại cùng dữ liệu.');
      refreshAuditoriums(snapshot.branchId);
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setAuditoriumWrite(error.status === 404 ? READY_WRITE : { phase: 'uncertain', snapshot });
      setAuditoriumFormError(apiErrorMessage(error));
      expireSession(error);
    }
  };

  const closeRoomDetail = () => {
    requests.current.auditoriumDetail?.abort();
    setRoomDetail(null);
    setRoomDetailLoading(false);
  };

  const openRoomDetail = async (auditorium) => {
    if (!detailBranch) return;
    setRoomDetail(auditorium);
    setRoomDetailError('');
    setRoomDetailLoading(true);
    const branchId = detailBranch.id;
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'auditoriumDetail');
    try {
      const result = await adminApi.branches.auditoriums.get(branchId, auditorium.id, { signal: controller.signal });
      if (!controller.signal.aborted && epoch === lifecycle.current && activeBranchId.current === branchId) setRoomDetail(result);
    } catch (error) {
      if (!controller.signal.aborted && epoch === lifecycle.current && activeBranchId.current === branchId) {
        setRoomDetailError(apiErrorMessage(error));
        expireSession(error);
      }
    } finally {
      if (!controller.signal.aborted && epoch === lifecycle.current && activeBranchId.current === branchId) setRoomDetailLoading(false);
    }
  };

  const filteredAuditoriums = useMemo(() => {
    const query = auditoriumSearch.trim().toLowerCase();
    return auditoriums.filter((auditorium) => {
      if (auditoriumStatusFilter === 'ACTIVE' && !auditorium.isActive) return false;
      if (auditoriumStatusFilter === 'INACTIVE' && auditorium.isActive) return false;
      return !query || [auditorium.name, auditorium.code, auditorium.roomTypeName]
        .some((value) => String(value || '').toLowerCase().includes(query));
    });
  }, [auditoriums, auditoriumSearch, auditoriumStatusFilter]);

  const branchColumns = [
    {
      key: 'name',
      label: 'Cinema Branch',
      sortable: true,
      sortKey: 'name',
      render: (branch) => <div><div className="cinema-row-name">{branch.name}</div><div className="cinema-row-meta"><span className="mono-code">{branch.code}</span><span>{branch.city || '—'}</span></div></div>,
    },
    {
      key: 'address',
      label: 'Location',
      render: (branch) => <div><div>{branch.address || '—'}</div><div className="cinema-row-meta">{branch.phone || '—'}</div></div>,
    },
    {
      key: 'status',
      label: 'Status',
      sortable: true,
      sortKey: 'status',
      render: (branch) => <StatusBadge status={branchStatusLabel(branch.status)} />,
    },
  ];

  const auditoriumColumns = [
    {
      key: 'name',
      label: 'Screening Room',
      sortable: true,
      sortKey: 'name',
      render: (auditorium) => <div><div className="cinema-row-name">{auditorium.name}</div><div className="cinema-row-meta"><span className="mono-code">{auditorium.code}</span><span>{auditorium.roomTypeName}</span></div></div>,
    },
    {
      key: 'capacity',
      label: 'Seats',
      align: 'right',
      sortable: true,
      sortKey: 'capacity',
      render: (auditorium) => <span className="tabular-nums">{formatNumber(auditorium.capacity)}</span>,
    },
    {
      key: 'formats',
      label: 'Formats',
      render: (auditorium) => auditorium.formatIds.map((formatId) => formatNames.get(formatId) || `#${formatId}`).join(' · '),
    },
    {
      key: 'isActive',
      label: 'Status',
      render: (auditorium) => <StatusBadge status={auditorium.isActive ? 'Active' : 'Inactive'} />,
    },
  ];

  return (
    <div ref={bindCinemaPage}>
      <PageHeader
        title="Cinema Management"
        subtitle="Manage branches and screening rooms saved in the cinema system."
        actions={<><Button variant="secondary" onClick={refreshBranches} disabled={branchStatus === 'loading'}><RefreshCw size={15} aria-hidden="true" /> Refresh</Button>{canCreateCinemaBranches ? <Button variant="primary" onClick={openCreateBranch}><Plus size={16} aria-hidden="true" /><span>Add Branch</span></Button> : null}</>}
      />

      <div className="cinema-summary-strip">
        <div className="summary-tile"><span className="summary-tile-label">Permitted Branches</span><span className="summary-tile-value tabular-nums">{branches.length}</span></div>
        <div className="summary-tile"><span className="summary-tile-label">Active Branches</span><span className="summary-tile-value tabular-nums">{activeCount}</span></div>
      </div>

      <DataTable
        columns={branchColumns}
        data={filteredBranches}
        searchQuery={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search branch name, code, city, or address..."
        isLoading={branchStatus === 'loading'}
        errorMessage={branchStatus === 'error' ? branchError : ''}
        onRetry={refreshBranches}
        filters={<><select className="data-table-filter-select" aria-label="Filter by city" value={cityFilter} onChange={(event) => setCityFilter(event.target.value)}><option value="ALL">All Cities</option>{cities.filter((city) => city !== 'ALL').map((city) => <option key={city} value={city}>{city}</option>)}</select><select className="data-table-filter-select" aria-label="Filter by branch status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="ALL">All Statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="CLOSED">Closed</option></select></>}
        emptyTitle="No permitted branches"
        emptyDescription="There are no cinema branches in your permitted scope."
        renderActions={(branch) => [
          { label: 'View Branch', icon: Eye, onClick: () => openBranchDetail(branch) },
          ...(canManageCinemaBranch(branch.id) ? [{ label: 'Edit Branch', icon: Edit2, onClick: () => openEditBranch(branch) }] : []),
        ]}
      />

      <Modal
        isOpen={branchFormOpen}
        onClose={closeBranchForm}
        title={editingBranch ? `Edit ${editingBranch.name}` : 'Create Cinema Branch'}
        subtitle="Only contract-supported branch fields are editable."
        footer={<><Button variant="secondary" onClick={closeBranchForm} disabled={branchWrite.phase !== 'ready'}>Cancel</Button>{['uncertain', 'checking'].includes(branchWrite.phase) ? <Button variant="primary" onClick={checkBranchSave} disabled={branchWrite.phase === 'checking'}>{branchWrite.phase === 'checking' ? 'Đang kiểm tra…' : 'Kiểm tra kết quả'}</Button> : <Button variant="primary" type="submit" form="branch-form" disabled={branchWrite.phase !== 'ready'}>{branchWrite.phase === 'saving' ? 'Saving…' : branchWrite.snapshot ? 'Thử lưu lại' : editingBranch ? 'Save Changes' : 'Create Branch'}</Button>}</>}
      >
        <form id="branch-form" onSubmit={handleBranchSubmit}>
          {branchFormError ? <div className="cinema-form-error" role="alert">{branchFormError}</div> : null}
          <fieldset className="form-grid cinema-form-fields" disabled={branchFormLocked}>
            {!editingBranch ? <div className="form-field"><label htmlFor="branch-code" className="form-label">Branch Code *</label><input id="branch-code" className="form-input" value={branchForm.code} onChange={(event) => setBranchForm({ ...branchForm, code: event.target.value.toUpperCase() })} maxLength={20} pattern="[A-Z0-9][A-Z0-9_\-]*" required /></div> : null}
            <div className="form-field"><label htmlFor="branch-name" className="form-label">Branch Name *</label><input id="branch-name" className="form-input" value={branchForm.name} onChange={(event) => setBranchForm({ ...branchForm, name: event.target.value })} maxLength={150} required /></div>
            <div className="form-field"><label htmlFor="branch-phone" className="form-label">Phone</label><input id="branch-phone" className="form-input" value={branchForm.phone} onChange={(event) => setBranchForm({ ...branchForm, phone: event.target.value })} maxLength={20} pattern="[+0-9\(\). \-]*" /></div>
            <div className="form-field"><label htmlFor="branch-email" className="form-label">Email</label><input id="branch-email" type="email" className="form-input" value={branchForm.email} onChange={(event) => setBranchForm({ ...branchForm, email: event.target.value })} maxLength={255} /></div>
            <div className="form-field"><label htmlFor="branch-status" className="form-label">Status</label><select id="branch-status" className="form-select" value={branchForm.status} onChange={(event) => setBranchForm({ ...branchForm, status: event.target.value })}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="CLOSED">Closed</option></select></div>
            <div className="form-field form-field--full"><label htmlFor="branch-description" className="form-label">Description</label><textarea id="branch-description" className="form-input cinema-textarea" value={branchForm.description} onChange={(event) => setBranchForm({ ...branchForm, description: event.target.value })} maxLength={1000} rows={4} /></div>
          </fieldset>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(detailBranch) && !branchFormOpen && !auditoriumFormOpen && !roomDetail}
        onClose={closeBranchDetail}
        title={detailBranch?.name || 'Cinema Branch'}
        subtitle={detailBranch ? `${detailBranch.code} · ${detailBranch.city || 'Location unavailable'}` : ''}
        size="lg"
        footer={<><Button variant="secondary" onClick={closeBranchDetail}>Close</Button>{detailBranch && canManageCinemaBranch(detailBranch.id) ? <Button variant="primary" onClick={() => openEditBranch(detailBranch)}><Edit2 size={15} aria-hidden="true" /> Edit Branch</Button> : null}</>}
      >
        {detailBranch ? <>
          {detailStatus === 'error' ? <div className="cinema-inline-error" role="alert">{detailError} <Button variant="secondary" size="sm" onClick={() => openBranchDetail(detailBranch)}>Retry</Button></div> : null}
          {detailStatus === 'loading' ? <p role="status">Loading branch details…</p> : null}
          <div className="detail-kv-grid">
            <div className="detail-kv"><span className="detail-kv-label">Address</span><span className="detail-kv-value"><MapPin size={13} aria-hidden="true" /> {detailBranch.address || '—'}{detailBranch.addressDetail ? `, ${detailBranch.addressDetail}` : ''}</span></div>
            <div className="detail-kv"><span className="detail-kv-label">Status</span><span className="detail-kv-value"><StatusBadge status={branchStatusLabel(detailBranch.status)} /></span></div>
            <div className="detail-kv"><span className="detail-kv-label">Phone</span><span className="detail-kv-value">{detailBranch.phone || '—'}</span></div>
            <div className="detail-kv"><span className="detail-kv-label">Email</span><span className="detail-kv-value">{detailBranch.email || '—'}</span></div>
            <div className="detail-kv cinema-detail-description"><span className="detail-kv-label">Description</span><span className="detail-kv-value">{detailBranch.description || '—'}</span></div>
            <div className="detail-kv cinema-detail-description"><span className="detail-kv-label">Screening Rooms</span><span className="detail-kv-value">{auditoriumStatus === 'ready' ? `${auditoriums.length} rooms · ${formatNumber(totalCapacity)} seats` : auditoriumStatus === 'loading' ? 'Loading…' : 'Unavailable'}</span></div>
          </div>

          <div className="cinema-rooms-header"><div><h3>Screening Rooms</h3><p>Room capacity comes from the published seat layout in the database.</p></div>{canManageCinemaBranch(detailBranch.id) ? <Button variant="primary" size="sm" onClick={openCreateAuditorium}><Plus size={14} aria-hidden="true" /> Add Room</Button> : null}</div>
          {optionsStatus === 'error' ? <div className="cinema-inline-error" role="alert">Room types and formats could not be loaded. <Button variant="secondary" size="sm" onClick={refreshOptions}>Retry</Button></div> : null}
          {auditoriumError ? <div className="cinema-inline-error" role="alert">{auditoriumError}</div> : null}
          <DataTable
            columns={auditoriumColumns}
            data={filteredAuditoriums}
            searchQuery={auditoriumSearch}
            onSearchChange={setAuditoriumSearch}
            searchPlaceholder="Search room name, code, or type..."
            isLoading={auditoriumStatus === 'loading'}
            errorMessage={auditoriumStatus === 'error' ? auditoriumError : ''}
            onRetry={() => refreshAuditoriums(detailBranch.id)}
            filters={<select className="data-table-filter-select" aria-label="Filter by room status" value={auditoriumStatusFilter} onChange={(event) => setAuditoriumStatusFilter(event.target.value)}><option value="ALL">All Room Statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select>}
            emptyTitle="No screening rooms"
            emptyDescription="This branch has no screening rooms in your permitted scope."
            renderActions={(auditorium) => [
              { label: 'View Room', icon: Eye, onClick: () => openRoomDetail(auditorium) },
              ...(canManageCinemaBranch(detailBranch.id) ? [{ label: 'Edit Room', icon: Edit2, onClick: () => openEditAuditorium(auditorium) }] : []),
            ]}
          />
        </> : null}
      </Modal>

      <Modal
        isOpen={auditoriumFormOpen}
        onClose={closeAuditoriumForm}
        title={editingAuditorium ? `Edit ${editingAuditorium.name}` : 'Create Screening Room'}
        subtitle="This form does not edit seat layout or existing showtime inventory."
        footer={<><Button variant="secondary" onClick={closeAuditoriumForm} disabled={auditoriumWrite.phase !== 'ready'}>Cancel</Button>{['uncertain', 'checking'].includes(auditoriumWrite.phase) ? <Button variant="primary" onClick={checkAuditoriumSave} disabled={auditoriumWrite.phase === 'checking'}>{auditoriumWrite.phase === 'checking' ? 'Đang kiểm tra…' : 'Kiểm tra kết quả'}</Button> : <Button variant="primary" type="submit" form="auditorium-form" disabled={auditoriumWrite.phase !== 'ready' || optionsStatus !== 'ready'}>{auditoriumWrite.phase === 'saving' ? 'Saving…' : auditoriumWrite.snapshot ? 'Thử lưu lại' : editingAuditorium ? 'Save Changes' : 'Create Room'}</Button>}</>}
      >
        <form id="auditorium-form" onSubmit={handleAuditoriumSubmit}>
          {auditoriumFormError ? <div className="cinema-form-error" role="alert">{auditoriumFormError}</div> : null}
          {optionsStatus === 'error' ? <div className="cinema-inline-error" role="alert">{optionsError} <Button variant="secondary" size="sm" onClick={refreshOptions}>Retry</Button></div> : null}
          {optionsStatus === 'loading' ? <p role="status">Loading room types and formats…</p> : null}
          <fieldset className="form-grid cinema-form-fields" disabled={auditoriumFormLocked || optionsStatus !== 'ready'}>
            {!editingAuditorium ? <div className="form-field"><label htmlFor="room-code" className="form-label">Room Code *</label><input id="room-code" className="form-input" value={auditoriumForm.code} onChange={(event) => setAuditoriumForm({ ...auditoriumForm, code: event.target.value.toUpperCase() })} maxLength={30} pattern="[A-Z0-9][A-Z0-9_\-]*" required /></div> : null}
            <div className="form-field"><label htmlFor="room-name" className="form-label">Room Name *</label><input id="room-name" className="form-input" value={auditoriumForm.name} onChange={(event) => setAuditoriumForm({ ...auditoriumForm, name: event.target.value })} maxLength={100} required /></div>
            <div className="form-field"><label htmlFor="room-type" className="form-label">Room Type *</label><select id="room-type" className="form-select" value={auditoriumForm.roomTypeId} onChange={(event) => setAuditoriumForm({ ...auditoriumForm, roomTypeId: event.target.value })} required><option value="">Select a room type</option>{editingAuditorium && !roomTypeNames.has(String(editingAuditorium.roomTypeId)) ? <option value={editingAuditorium.roomTypeId} disabled>{editingAuditorium.roomTypeName} (inactive)</option> : null}{options.roomTypes.map((roomType) => <option key={roomType.id} value={roomType.id}>{roomType.name}</option>)}</select></div>
            <div className="form-field"><label htmlFor="room-status" className="form-label">Status</label><select id="room-status" className="form-select" value={auditoriumForm.isActive ? 'active' : 'inactive'} onChange={(event) => setAuditoriumForm({ ...auditoriumForm, isActive: event.target.value === 'active' })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
            <div className="form-field form-field--full"><span className="form-label">Supported Formats *</span><div className="cinema-format-options">{[...options.formats, ...(editingAuditorium?.formatIds || []).filter((id) => !formatNames.has(id)).map((id) => ({ id, name: `#${id} (inactive)` }))].map((format) => <label key={format.id} className="cinema-format-option"><input type="checkbox" checked={auditoriumForm.formatIds.includes(String(format.id))} onChange={() => setAuditoriumForm((current) => ({ ...current, formatIds: current.formatIds.includes(String(format.id)) ? current.formatIds.filter((id) => id !== String(format.id)) : [...current.formatIds, String(format.id)] }))} /><span>{format.name}</span></label>)}</div></div>
            <div className="form-field"><label htmlFor="room-width" className="form-label">Screen Width</label><input id="room-width" type="number" className="form-input" value={auditoriumForm.screenWidth} onChange={(event) => setAuditoriumForm({ ...auditoriumForm, screenWidth: event.target.value })} min="0.01" max="999999.99" step="0.01" /></div>
            <div className="form-field"><label htmlFor="room-height" className="form-label">Screen Height</label><input id="room-height" type="number" className="form-input" value={auditoriumForm.screenHeight} onChange={(event) => setAuditoriumForm({ ...auditoriumForm, screenHeight: event.target.value })} min="0.01" max="999999.99" step="0.01" /></div>
            <div className="form-field form-field--full"><label htmlFor="room-description" className="form-label">Description</label><textarea id="room-description" className="form-input cinema-textarea" value={auditoriumForm.description} onChange={(event) => setAuditoriumForm({ ...auditoriumForm, description: event.target.value })} maxLength={500} rows={3} /></div>
          </fieldset>
        </form>
      </Modal>

      <Modal isOpen={Boolean(roomDetail)} onClose={closeRoomDetail} title={roomDetail?.name || 'Screening Room'} subtitle={roomDetail ? roomDetail.code : ''}>
        {roomDetailLoading ? <p role="status">Loading room details…</p> : null}
        {roomDetailError ? <div className="cinema-inline-error" role="alert">{roomDetailError} <Button variant="secondary" size="sm" onClick={() => openRoomDetail(roomDetail)}>Retry</Button></div> : null}
        {roomDetail ? <div className="detail-kv-grid"><div className="detail-kv"><span className="detail-kv-label">Room Type</span><span className="detail-kv-value">{roomDetail.roomTypeName || roomTypeNames.get(String(roomDetail.roomTypeId)) || '—'}</span></div><div className="detail-kv"><span className="detail-kv-label">Capacity</span><span className="detail-kv-value tabular-nums">{formatNumber(roomDetail.capacity)} seats</span></div><div className="detail-kv"><span className="detail-kv-label">Status</span><span className="detail-kv-value"><StatusBadge status={roomDetail.isActive ? 'Active' : 'Inactive'} /></span></div><div className="detail-kv"><span className="detail-kv-label">Formats</span><span className="detail-kv-value">{roomDetail.formatIds.map((formatId) => formatNames.get(formatId) || `#${formatId}`).join(' · ')}</span></div><div className="detail-kv"><span className="detail-kv-label">Screen Dimensions</span><span className="detail-kv-value">{roomDetail.screenWidth || '—'} × {roomDetail.screenHeight || '—'}</span></div><div className="detail-kv cinema-detail-description"><span className="detail-kv-label">Description</span><span className="detail-kv-value">{roomDetail.description || '—'}</span></div></div> : null}
      </Modal>
    </div>
  );
}
