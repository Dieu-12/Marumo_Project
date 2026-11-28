import { useCallback, useMemo, useRef, useState } from 'react';
import { Eye, UserCheck, UserX, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';

const STATUS_LABELS = { PENDING: 'Pending', ACTIVE: 'Active', DISABLED: 'Suspended' };

function dateTime(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(parsed);
}

export function UsersPage() {
  const { session, canReadUsers, canUpdateUsers, expireSession, pushToast } = useAdminStore();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [detail, setDetail] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [patching, setPatching] = useState(false);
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
      const rows = await adminApi.users.listAll({ signal: controller.signal });
      if (epoch !== generation.current || requestId !== listRequest.current) return;
      setUsers(rows);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== listRequest.current) return;
      setUsers([]);
      setListError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current && requestId === listRequest.current) setLoading(false);
    }
  }, [expireSession]);

  const bindUsersPage = useCallback((node) => {
    if (!node) return undefined;
    generation.current += 1;
    setUsers([]);
    setSearch('');
    setStatusFilter('');
    setDetail(null);
    setStatusTarget(null);
    setStatusError('');
    setPatching(false);
    if (canReadUsers) refresh();
    return () => {
      generation.current += 1;
      listController.current?.abort();
      detailController.current?.abort();
    };
  }, [session, canReadUsers, refresh]);

  async function openDetail(userId) {
    const epoch = generation.current;
    const requestId = ++detailRequest.current;
    detailController.current?.abort();
    const controller = new AbortController();
    detailController.current = controller;
    setDetail({ id: userId, loading: true, error: '', user: null });
    try {
      const user = await adminApi.users.get(userId, { signal: controller.signal });
      if (epoch !== generation.current || requestId !== detailRequest.current) return;
      setDetail({ id: userId, loading: false, error: '', user });
      setUsers((previous) => previous.map((entry) => entry.id === userId ? user : entry));
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== detailRequest.current) return;
      setDetail({ id: userId, loading: false, error: apiErrorMessage(error), user: null });
      expireSession(error);
    }
  }

  function closeDetail() {
    detailRequest.current += 1;
    detailController.current?.abort();
    setDetail(null);
  }

  function openStatus(user) {
    closeDetail();
    setStatusTarget(user);
    setStatusError('');
  }

  async function changeStatus() {
    if (patching || !statusTarget) return;
    const epoch = generation.current;
    const userId = statusTarget.id;
    const nextStatus = statusTarget.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED';
    setPatching(true);
    setStatusError('');
    try {
      const user = await adminApi.users.update(userId, nextStatus);
      if (epoch !== generation.current) return;
      listRequest.current += 1;
      detailRequest.current += 1;
      listController.current?.abort();
      detailController.current?.abort();
      setLoading(false);
      setUsers((previous) => previous.map((entry) => entry.id === userId ? user : entry));
      setStatusTarget(null);
      pushToast(`Đã cập nhật trạng thái tài khoản ${user.email}.`);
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
    return users.filter((user) => (!statusFilter || user.status === statusFilter) && [user.name, user.email, user.phone].some((value) => String(value ?? '').toLowerCase().includes(query)));
  }, [users, search, statusFilter]);

  const columns = [
    { key: 'name', label: 'Customer', sortable: true, sortKey: 'name', render: (user) => <div><div style={{ fontWeight: 600 }}>{user.name}</div><div className="meta-row">{user.email}</div><div className="meta-row">{user.phone || '—'}</div></div> },
    { key: 'status', label: 'Status', sortable: true, sortKey: 'status', render: (user) => <StatusBadge status={STATUS_LABELS[user.status] || user.status} /> },
    { key: 'createdAt', label: 'Registered', sortable: true, sortKey: 'createdAt', render: (user) => <span className="tabular-nums">{dateTime(user.createdAt)}</span> },
    { key: 'lastLoginAt', label: 'Last login', sortable: true, sortKey: 'lastLoginAt', render: (user) => <span className="tabular-nums">{dateTime(user.lastLoginAt)}</span> },
    { key: 'emailVerifiedAt', label: 'Verified', sortable: true, sortKey: 'emailVerifiedAt', render: (user) => <span className="tabular-nums">{dateTime(user.emailVerifiedAt)}</span> },
  ];
  const detailUser = detail?.user;

  if (!canReadUsers) return <p role="alert">Bạn không có quyền xem khách hàng.</p>;

  return <div ref={bindUsersPage}>
    <PageHeader title="User Management" subtitle="Customer accounts read from SQL. Status changes apply from the next request; PENDING accounts can only be deactivated." actions={<Button variant="secondary" onClick={refresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> Refresh</Button>} />
    <DataTable columns={columns} data={filtered} searchQuery={search} onSearchChange={setSearch} searchPlaceholder="Search customer name, email, or phone..." isLoading={loading} errorMessage={listError} onRetry={refresh} filters={
      <select className="data-table-filter-select" aria-label="Filter by account status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
        <option value="">All Statuses</option>
        <option value="PENDING">Pending</option>
        <option value="ACTIVE">Active</option>
        <option value="DISABLED">Suspended</option>
      </select>
    } emptyAction={<Button variant="secondary" size="sm" onClick={() => { setSearch(''); setStatusFilter(''); }}>Reset Filters</Button>} renderActions={(row) => [
      { label: 'Customer Details', icon: Eye, onClick: () => openDetail(row.id) },
      ...(canUpdateUsers && row.status !== 'DISABLED' ? [{ label: 'Deactivate Account', icon: UserX, danger: true, onClick: () => openStatus(row) }] : []),
      ...(canUpdateUsers && row.status === 'DISABLED' ? [{ label: 'Activate Account', icon: UserCheck, onClick: () => openStatus(row) }] : []),
    ]} />
    <Modal isOpen={Boolean(detail)} onClose={closeDetail} title={detailUser ? detailUser.name : 'Customer Details'} subtitle={detailUser ? `${STATUS_LABELS[detailUser.status] || detailUser.status} · ${detailUser.email}` : ''} footer={<><Button variant="secondary" onClick={closeDetail}>Close</Button>{detailUser && canUpdateUsers && detailUser.status !== 'DISABLED' ? <Button variant="danger" onClick={() => openStatus(detailUser)}>Deactivate Account</Button> : null}{detailUser && canUpdateUsers && detailUser.status === 'DISABLED' ? <Button variant="primary" onClick={() => openStatus(detailUser)}>Activate Account</Button> : null}</>}>
      {detail?.loading ? <p role="status">Đang tải chi tiết khách hàng...</p> : null}
      {detail?.error ? <div role="alert"><p className="form-error">{detail.error}</p><Button variant="secondary" onClick={() => openDetail(detail.id)}>Retry Details</Button></div> : null}
      {detailUser ? <>
        <div style={{ marginBottom: 16 }}><StatusBadge status={STATUS_LABELS[detailUser.status] || detailUser.status} /></div>
        <div className="detail-kv-grid">
          <div className="detail-kv"><span className="detail-kv-label">Email</span><span className="detail-kv-value">{detailUser.email}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">Phone</span><span className="detail-kv-value">{detailUser.phone || '—'}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">Registered</span><span className="detail-kv-value">{dateTime(detailUser.createdAt)}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">Email Verified</span><span className="detail-kv-value">{dateTime(detailUser.emailVerifiedAt)}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">Last login</span><span className="detail-kv-value">{dateTime(detailUser.lastLoginAt)}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">Login Lock Until</span><span className="detail-kv-value">{dateTime(detailUser.lockedUntil)}</span></div>
        </div>
      </> : null}
    </Modal>
    <Modal isOpen={Boolean(statusTarget)} onClose={() => { if (!patching) { setStatusTarget(null); setStatusError(''); } }} title={statusTarget?.status === 'DISABLED' ? 'Activate Customer Account' : 'Deactivate Customer Account'} subtitle={statusTarget ? `${statusTarget.name} · ${statusTarget.email}` : ''} size="sm" footer={<><Button variant="secondary" onClick={() => { setStatusTarget(null); setStatusError(''); }} disabled={patching}>Keep Account</Button><Button variant={statusTarget?.status === 'DISABLED' ? 'primary' : 'danger'} onClick={changeStatus} disabled={patching}>{patching ? 'Saving...' : statusError ? 'Retry' : statusTarget?.status === 'DISABLED' ? 'Activate Account' : 'Deactivate Account'}</Button></>}>
      {statusTarget?.status === 'DISABLED' ? <p>Kích hoạt lại tài khoản cho phép khách đăng nhập và đặt vé ở các request kế tiếp.</p> : <p>Vô hiệu hóa tài khoản chặn phiên khách ở request kế tiếp. Phiên hiện có không bị thu hồi, dữ liệu khách giữ nguyên.</p>}
      {statusError ? <p className="form-error" role="alert">{statusError}</p> : null}
    </Modal>
  </div>;
}
