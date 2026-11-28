import { useCallback, useMemo, useRef, useState } from 'react';
import { Pause, Play, Plus, RefreshCw, ShieldOff } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import './ManagersPage.css';

const STATUS_LABELS = { ACTIVE: 'Active', SUSPENDED: 'Suspended', REVOKED: 'Revoked' };
const STATUS_ACTIONS = { SUSPENDED: 'Suspend Assignment', ACTIVE: 'Activate Assignment', REVOKED: 'Revoke Assignment' };
const EMPTY_OPTIONS = { roles: [], branches: [] };
const EMPTY_FORM = { email: '', branchId: '', roleCode: '', startsAt: '', endsAt: '' };
const READY_WRITE = { phase: 'ready', snapshot: null };

function dateTime(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(parsed);
}

function sortAssignments(rows) {
  return [...rows].sort((left, right) => {
    const leftId = BigInt(left.id);
    const rightId = BigInt(right.id);
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
  });
}

function toUtcIso(value) {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function validateCreateForm(values) {
  const errors = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) errors.email = 'Email không hợp lệ.';
  if (!values.branchId) errors.branchId = 'Vui lòng chọn chi nhánh.';
  if (!values.roleCode) errors.roleCode = 'Vui lòng chọn vai trò.';
  if (values.startsAt && values.endsAt) {
    const startsAt = new Date(values.startsAt);
    const endsAt = new Date(values.endsAt);
    if (Number.isFinite(startsAt.getTime()) && Number.isFinite(endsAt.getTime()) && endsAt.getTime() <= startsAt.getTime()) {
      errors.endsAt = 'Thời gian kết thúc phải sau thời gian bắt đầu.';
    }
  }
  return errors;
}

function buildCreatePayload(values) {
  const payload = { email: values.email.trim().toLowerCase(), branchId: values.branchId, roleCode: values.roleCode };
  const startsAt = values.startsAt ? toUtcIso(values.startsAt) : null;
  const endsAt = values.endsAt ? toUtcIso(values.endsAt) : null;
  if (startsAt) payload.startsAt = startsAt;
  if (endsAt) payload.endsAt = endsAt;
  return payload;
}

function matchesCreateSnapshot(assignment, payload) {
  if (assignment.status !== 'ACTIVE') return false;
  if (assignment.user.email !== payload.email.toLowerCase() || assignment.branch.id !== payload.branchId || assignment.roleCode !== payload.roleCode) return false;
  if (payload.startsAt && assignment.startsAt.slice(0, 19) !== payload.startsAt.slice(0, 19)) return false;
  if (payload.endsAt && (assignment.endsAt === null || assignment.endsAt.slice(0, 19) !== payload.endsAt.slice(0, 19))) return false;
  return true;
}

function findCreatedAssignment(rows, payload) {
  const matches = rows.filter((assignment) => matchesCreateSnapshot(assignment, payload));
  return matches.sort((left, right) => right.assignedAt.localeCompare(left.assignedAt))[0] ?? null;
}

export function ManagersPage() {
  const { session, canReadManagers, canUpdateManagers, expireSession, pushToast } = useAdminStore();
  const [assignments, setAssignments] = useState([]);
  const [options, setOptions] = useState(EMPTY_OPTIONS);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [optionsError, setOptionsError] = useState('');
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [createWrite, setCreateWrite] = useState(READY_WRITE);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [patching, setPatching] = useState(false);
  const generation = useRef(0);
  const listRequest = useRef(0);
  const optionsRequest = useRef(0);
  const listController = useRef(null);
  const optionsController = useRef(null);

  const refresh = useCallback(async () => {
    const epoch = generation.current;
    const requestId = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setLoading(true);
    setListError('');
    try {
      const rows = await adminApi.staff.listAll({ signal: controller.signal });
      if (epoch !== generation.current || requestId !== listRequest.current) return;
      setAssignments(rows);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== listRequest.current) return;
      setAssignments([]);
      setListError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current && requestId === listRequest.current) setLoading(false);
    }
  }, [expireSession]);

  const refreshOptions = useCallback(async () => {
    const epoch = generation.current;
    const requestId = ++optionsRequest.current;
    optionsController.current?.abort();
    const controller = new AbortController();
    optionsController.current = controller;
    setOptionsError('');
    try {
      const result = await adminApi.staff.options({ signal: controller.signal });
      if (epoch !== generation.current || requestId !== optionsRequest.current) return;
      setOptions(result);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== optionsRequest.current) return;
      setOptions(EMPTY_OPTIONS);
      setOptionsError(apiErrorMessage(error));
      expireSession(error);
    }
  }, [expireSession]);

  const bindManagersPage = useCallback((node) => {
    if (!node) return undefined;
    generation.current += 1;
    setAssignments([]);
    setOptions(EMPTY_OPTIONS);
    setSearch('');
    setBranchFilter('');
    setRoleFilter('');
    setStatusFilter('');
    setCreateOpen(false);
    setForm(EMPTY_FORM);
    setFormErrors({});
    setFormError('');
    setCreateWrite(READY_WRITE);
    setStatusTarget(null);
    setStatusError('');
    setPatching(false);
    if (canReadManagers) {
      refresh();
      refreshOptions();
    }
    return () => {
      generation.current += 1;
      listController.current?.abort();
      optionsController.current?.abort();
    };
  }, [session, canReadManagers, refresh, refreshOptions]);

  function openCreate() {
    setForm({ ...EMPTY_FORM });
    setFormErrors({});
    setFormError('');
    setCreateWrite(READY_WRITE);
    setCreateOpen(true);
  }

  function closeCreate() {
    if (createWrite.phase !== 'ready') return;
    setCreateOpen(false);
    setCreateWrite(READY_WRITE);
  }

  function finishCreate(saved) {
    setAssignments((current) => sortAssignments([...current.filter((entry) => entry.id !== saved.id), saved]));
    setCreateWrite(READY_WRITE);
    setCreateOpen(false);
    setForm(EMPTY_FORM);
    pushToast(`Đã tạo phân công ${saved.user.email} tại ${saved.branch.name}.`);
  }

  async function handleCreateSubmit(event) {
    event.preventDefault();
    if (createWrite.phase !== 'ready') return;
    const errors = validateCreateForm(form);
    if (Object.keys(errors).length) {
      setFormErrors(errors);
      return;
    }
    setFormErrors({});
    const payload = buildCreatePayload(form);
    const epoch = generation.current;
    setCreateWrite({ phase: 'saving', snapshot: { payload } });
    setFormError('');
    try {
      const saved = await adminApi.staff.create(payload);
      if (epoch !== generation.current) return;
      finishCreate(saved);
      refresh();
    } catch (error) {
      if (epoch !== generation.current) return;
      setFormError(apiErrorMessage(error));
      setCreateWrite(error.outcomeUnknown ? { phase: 'uncertain', snapshot: { payload } } : READY_WRITE);
      expireSession(error);
    }
  }

  async function checkCreateResult() {
    if (createWrite.phase !== 'uncertain') return;
    const { snapshot } = createWrite;
    const epoch = generation.current;
    const requestId = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setCreateWrite({ phase: 'checking', snapshot });
    try {
      const rows = await adminApi.staff.listAll({ signal: controller.signal });
      if (epoch !== generation.current || requestId !== listRequest.current) return;
      const saved = findCreatedAssignment(rows, snapshot.payload);
      if (saved) {
        setAssignments(rows);
        finishCreate(saved);
        return;
      }
      setCreateWrite({ phase: 'ready', snapshot });
      setFormError('Đã kiểm tra máy chủ. Phân công chưa được tạo. Có thể gửi lại cùng dữ liệu.');
      refresh();
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== listRequest.current) return;
      setCreateWrite({ phase: 'uncertain', snapshot });
      setFormError(apiErrorMessage(error));
      expireSession(error);
    }
  }

  function openStatus(assignment, nextStatus) {
    setStatusTarget({ id: assignment.id, user: assignment.user, branch: assignment.branch, nextStatus });
    setStatusError('');
  }

  async function changeStatus() {
    if (patching || !statusTarget) return;
    const epoch = generation.current;
    const assignmentId = statusTarget.id;
    const nextStatus = statusTarget.nextStatus;
    setPatching(true);
    setStatusError('');
    try {
      const saved = await adminApi.staff.update(assignmentId, nextStatus);
      if (epoch !== generation.current) return;
      listRequest.current += 1;
      listController.current?.abort();
      setLoading(false);
      setAssignments((previous) => previous.map((entry) => entry.id === assignmentId ? saved : entry));
      setStatusTarget(null);
      pushToast(`Đã cập nhật phân công ${saved.user.email} thành ${STATUS_LABELS[saved.status]}.`);
    } catch (error) {
      if (epoch !== generation.current) return;
      setStatusError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current) setPatching(false);
    }
  }

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return assignments.filter((assignment) => (!branchFilter || assignment.branch.id === branchFilter)
      && (!roleFilter || assignment.roleCode === roleFilter)
      && (!statusFilter || assignment.status === statusFilter)
      && [assignment.user.name, assignment.user.email, assignment.user.phone, assignment.branch.name, assignment.branch.code]
        .some((value) => String(value ?? '').toLowerCase().includes(query)));
  }, [assignments, search, branchFilter, roleFilter, statusFilter]);

  const columns = [
    { key: 'user', label: 'User', render: (assignment) => <div><div style={{ fontWeight: 600 }}>{assignment.user.name}</div><div className="meta-row">{assignment.user.email}</div><div className="meta-row">{assignment.user.phone || '—'}</div></div> },
    { key: 'roleCode', label: 'Role', sortable: true, sortKey: 'roleCode', render: (assignment) => assignment.roleCode },
    { key: 'branch', label: 'Branch', render: (assignment) => <div className="manager-branch-cell"><div style={{ fontWeight: 500 }}>{assignment.branch.name}</div><div className="meta-row"><span className="mono-code">{assignment.branch.code}</span></div></div> },
    { key: 'status', label: 'Status', sortable: true, sortKey: 'status', render: (assignment) => <StatusBadge status={STATUS_LABELS[assignment.status] || assignment.status} /> },
    { key: 'window', label: 'Window', render: (assignment) => <div><div className="tabular-nums">{dateTime(assignment.startsAt)}</div><div className="meta-row tabular-nums">{assignment.endsAt ? `→ ${dateTime(assignment.endsAt)}` : '→ —'}</div></div> },
    { key: 'assignedAt', label: 'Assigned', sortable: true, sortKey: 'assignedAt', render: (assignment) => <span className="tabular-nums">{dateTime(assignment.assignedAt)}</span> },
  ];

  if (!canReadManagers) return <p role="alert">Bạn không có quyền xem phân công nhân sự.</p>;

  return <div ref={bindManagersPage}>
    <PageHeader title="Manager Accounts" subtitle="Branch staff assignments read from SQL. Suspension and revocation apply from the next request." actions={<>
      <Button variant="secondary" onClick={refresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> Refresh</Button>
      {canUpdateManagers ? <Button variant="primary" onClick={openCreate}><Plus size={16} aria-hidden="true" /><span>Add Assignment</span></Button> : null}
    </>} />
    <DataTable columns={columns} data={filtered} searchQuery={search} onSearchChange={setSearch} searchPlaceholder="Search user name, email, phone, or branch..." isLoading={loading} errorMessage={listError} onRetry={refresh} filters={<>
      <select className="data-table-filter-select" aria-label="Filter by branch" value={branchFilter} onChange={(event) => setBranchFilter(event.target.value)}>
        <option value="">All Branches</option>
        {options.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
      </select>
      <select className="data-table-filter-select" aria-label="Filter by role" value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}>
        <option value="">All Roles</option>
        {options.roles.map((role) => <option key={role.code} value={role.code}>{role.name}</option>)}
      </select>
      <select className="data-table-filter-select" aria-label="Filter by assignment status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
        <option value="">All Statuses</option>
        <option value="ACTIVE">Active</option>
        <option value="SUSPENDED">Suspended</option>
        <option value="REVOKED">Revoked</option>
      </select>
    </>} emptyAction={<Button variant="secondary" size="sm" onClick={() => { setSearch(''); setBranchFilter(''); setRoleFilter(''); setStatusFilter(''); }}>Reset Filters</Button>} renderActions={canUpdateManagers ? (assignment) => [
      ...(assignment.status === 'ACTIVE' ? [{ label: 'Suspend Assignment', icon: Pause, onClick: () => openStatus(assignment, 'SUSPENDED') }] : []),
      ...(assignment.status === 'SUSPENDED' ? [{ label: 'Activate Assignment', icon: Play, onClick: () => openStatus(assignment, 'ACTIVE') }] : []),
      ...(assignment.status !== 'REVOKED' ? [{ label: 'Revoke Assignment', icon: ShieldOff, danger: true, onClick: () => openStatus(assignment, 'REVOKED') }] : []),
    ] : undefined} />
    <Modal isOpen={createOpen} onClose={closeCreate} title="Add Assignment" subtitle="Assign an existing user to a branch with the MANAGER or STAFF role." footer={<>
      <Button variant="secondary" onClick={closeCreate} disabled={createWrite.phase !== 'ready'}>Cancel</Button>
      {['uncertain', 'checking'].includes(createWrite.phase) ? <Button variant="primary" onClick={checkCreateResult} disabled={createWrite.phase === 'checking'}>{createWrite.phase === 'checking' ? 'Đang kiểm tra…' : 'Kiểm tra kết quả'}</Button> : <Button variant="primary" type="submit" form="assignment-form" disabled={createWrite.phase !== 'ready' || optionsError !== ''}>{createWrite.phase === 'saving' ? 'Saving…' : createWrite.snapshot ? 'Thử lưu lại' : 'Create Assignment'}</Button>}
    </>}>
      <form id="assignment-form" onSubmit={handleCreateSubmit} noValidate>
        {formError ? <div className="form-error" role="alert">{formError}</div> : null}
        {optionsError ? <div role="alert"><p className="form-error">{optionsError}</p><Button variant="secondary" size="sm" onClick={refreshOptions}>Retry Options</Button></div> : null}
        <div className="form-grid">
          <div className="form-field form-field--full">
            <label htmlFor="assignment-email" className="form-label">Email <span className="form-required">*</span></label>
            <input id="assignment-email" type="email" className={`form-input ${formErrors.email ? 'form-input--error' : ''}`.trim()} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} maxLength={255} placeholder="name@marumo-cinemas.com" />
            {formErrors.email ? <span className="form-error">{formErrors.email}</span> : null}
            <span className="form-hint">Người dùng phải đã có tài khoản ACTIVE và không giữ vai trò ADMIN.</span>
          </div>
          <div className="form-field">
            <label htmlFor="assignment-branch" className="form-label">Branch <span className="form-required">*</span></label>
            <select id="assignment-branch" className={`form-select ${formErrors.branchId ? 'form-select--error' : ''}`.trim()} value={form.branchId} onChange={(event) => setForm({ ...form, branchId: event.target.value })}>
              <option value="">Select branch</option>
              {options.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name} ({branch.code})</option>)}
            </select>
            {formErrors.branchId ? <span className="form-error">{formErrors.branchId}</span> : null}
          </div>
          <div className="form-field">
            <label htmlFor="assignment-role" className="form-label">Role <span className="form-required">*</span></label>
            <select id="assignment-role" className={`form-select ${formErrors.roleCode ? 'form-select--error' : ''}`.trim()} value={form.roleCode} onChange={(event) => setForm({ ...form, roleCode: event.target.value })}>
              <option value="">Select role</option>
              {options.roles.map((role) => <option key={role.code} value={role.code}>{role.name}</option>)}
            </select>
            {formErrors.roleCode ? <span className="form-error">{formErrors.roleCode}</span> : null}
          </div>
          <div className="form-field">
            <label htmlFor="assignment-starts-at" className="form-label">Starts At</label>
            <input id="assignment-starts-at" type="datetime-local" className="form-input" value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} />
            <span className="form-hint">Bỏ trống để bắt đầu từ thời điểm hiện tại.</span>
          </div>
          <div className="form-field">
            <label htmlFor="assignment-ends-at" className="form-label">Ends At</label>
            <input id="assignment-ends-at" type="datetime-local" className="form-input" value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} />
            {formErrors.endsAt ? <span className="form-error">{formErrors.endsAt}</span> : null}
          </div>
        </div>
      </form>
    </Modal>
    <Modal isOpen={Boolean(statusTarget)} onClose={() => { if (!patching) { setStatusTarget(null); setStatusError(''); } }} title={statusTarget ? STATUS_ACTIONS[statusTarget.nextStatus] : ''} subtitle={statusTarget ? `${statusTarget.user.name} · ${statusTarget.user.email} · ${statusTarget.branch.name}` : ''} size="sm" footer={<>
      <Button variant="secondary" onClick={() => { setStatusTarget(null); setStatusError(''); }} disabled={patching}>Keep Assignment</Button>
      <Button variant={statusTarget?.nextStatus === 'REVOKED' ? 'danger' : 'primary'} onClick={changeStatus} disabled={patching}>{patching ? 'Saving...' : statusError ? 'Retry' : statusTarget ? STATUS_ACTIONS[statusTarget.nextStatus] : ''}</Button>
    </>}>
      {statusTarget?.nextStatus === 'SUSPENDED' ? <p>Tạm dừng phân công chặn quyền theo phân công này từ request kế tiếp. Phiên hiện có không bị thu hồi và phân công có thể kích hoạt lại.</p> : null}
      {statusTarget?.nextStatus === 'ACTIVE' ? <p>Kích hoạt lại phân công để người dùng nhận lại quyền theo phân công này từ request kế tiếp.</p> : null}
      {statusTarget?.nextStatus === 'REVOKED' ? <p>Thu hồi là trạng thái chấm dứt và không thể đổi sang trạng thái khác. Muốn gán lại, tạo phân công mới sau khi thu hồi. Vai trò trong user_roles không bị thay đổi.</p> : null}
      {statusError ? <p className="form-error" role="alert">{statusError}</p> : null}
    </Modal>
  </div>;
}
