import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, Plus, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { formatCurrency } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import { ShowtimeFormModal, vietnamDateTime } from './ShowtimeFormModal.jsx';
import './ShowtimesPage.css';

export function ShowtimesPage() {
  const navigate = useNavigate();
  const { showtimes, catalogOptions, loading, loadErrors, refreshShowtimes, hasPermission } = useAdminStore();
  const { t } = useLocale();
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const filtered = useMemo(() => showtimes.filter((showtime) => (!branchFilter || showtime.branchId === branchFilter) && (!dateFilter || vietnamDateTime(showtime.startAt).slice(0, 10) === dateFilter) && [showtime.movieTitle, showtime.branchName, showtime.auditoriumName, showtime.showtimeCode, showtime.versionName].some((value) => (value || '').toLowerCase().includes(search.trim().toLowerCase()))), [showtimes, branchFilter, dateFilter, search]);
  const columns = [
    { key: 'movieTitle', label: t('showtimes.colMovieVersion'), sortable: true, sortKey: 'movieTitle', render: (showtime) => <div><Link to={`/showtimes/${showtime.id}`} className="movie-title showtime-title-link">{showtime.movieTitle}</Link><div className="meta-row">{showtime.versionName} · {showtime.formatName}</div></div> },
    { key: 'branchName', label: t('showtimes.colCinemaRoom'), sortable: true, sortKey: 'branchName', render: (showtime) => <div>{showtime.branchName}<div className="meta-row">{showtime.auditoriumName}</div></div> },
    { key: 'startAt', label: t('showtimes.colSchedule'), sortable: true, sortKey: 'startAt', render: (showtime) => <div className="tabular-nums">{vietnamDateTime(showtime.startAt).replace('T', ' ')}<div className="meta-row">{t('showtimes.toTime', { time: vietnamDateTime(showtime.endAt).replace('T', ' ') })}</div></div> },
    { key: 'seatCount', label: t('showtimes.colInventorySeats'), align: 'right', sortable: true, sortKey: 'seatCount' },
    { key: 'baseTicketPrice', label: t('showtimes.colBasePrice'), align: 'right', sortable: true, sortKey: 'baseTicketPrice', render: (showtime) => formatCurrency(showtime.baseTicketPrice, 'VND') },
    { key: 'statusCode', label: t('common.status'), render: (showtime) => <StatusBadge status={showtime.statusCode || showtime.status} /> },
    { key: 'showtimeCode', label: t('showtimes.colCode') },
  ];
  if (!hasPermission('showtime.create')) return <p role="alert">{t('showtimes.noPermission')}</p>;

  return <div>
    <PageHeader title={t('showtimes.title')} subtitle={t('showtimes.subtitle')} actions={<><Button variant="secondary" size="sm" onClick={refreshShowtimes} disabled={loading.showtimes}><RefreshCw size={16} /> {t('common.refresh')}</Button><Button variant="primary" onClick={() => setFormOpen(true)} disabled={loading.movies || loading.options}><Plus size={16} /> {t('showtimes.scheduleBtn')}</Button></>} />
    <DataTable columns={columns} data={filtered} searchQuery={search} onSearchChange={setSearch} searchPlaceholder={t('showtimes.searchPlaceholder')} isLoading={loading.showtimes} errorMessage={loadErrors.showtimes} onRetry={refreshShowtimes} renderActions={(row) => [{ key: 'details', label: t('showtimes.viewDetails'), icon: Eye, onClick: () => navigate(`/showtimes/${row.id}`) }]} filters={<><select className="data-table-filter-select" aria-label={t('showtimes.filterBranchAria')} value={branchFilter} onChange={(event) => setBranchFilter(event.target.value)}><option value="">{t('common.allBranches')}</option>{catalogOptions.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select><input className="data-table-filter-select" type="date" aria-label={t('showtimes.filterDateAria')} value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} /></>} />
    {formOpen ? <ShowtimeFormModal isOpen={formOpen} onClose={() => setFormOpen(false)} /> : null}
  </div>;
}
