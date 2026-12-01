import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  Building2,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Film,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  Tag,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import './Sidebar.css';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';

const NAV_GROUPS = [
  {
    labelKey: 'sidebar.group.overview',
    items: [{ to: '/', labelKey: 'sidebar.item.dashboard', icon: LayoutDashboard, end: true }],
  },
  {
    labelKey: 'sidebar.group.operations',
    items: [
      { to: '/cinemas', labelKey: 'sidebar.item.cinemas', icon: Building2 },
      { to: '/movies', labelKey: 'sidebar.item.movies', icon: Film },
      { to: '/pricing', labelKey: 'sidebar.item.pricing', icon: Tag },
      { to: '/showtimes', labelKey: 'sidebar.item.showtimes', icon: CalendarClock },
      { to: '/bookings', labelKey: 'sidebar.item.bookings', icon: Ticket },
    ],
  },
  {
    labelKey: 'sidebar.group.accounts',
    items: [
      { to: '/users', labelKey: 'sidebar.item.users', icon: Users },
      { to: '/managers', labelKey: 'sidebar.item.managers', icon: ShieldCheck },
      { to: '/promotions', labelKey: 'sidebar.item.promotions', icon: Tag },
    ],
  },
  {
    labelKey: 'sidebar.group.finance',
    items: [
      { to: '/reports', labelKey: 'sidebar.item.reports', icon: BarChart3 },
      { to: '/settings', labelKey: 'sidebar.item.settings', icon: Settings },
    ],
  },
];

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}) {
  const { hasPermission, canReadCinemas, canReadMovies, canReadBookings, canReadUsers, canReadManagers, canReadPromotions, canReadReports, canReadSettings } = useAdminStore();
  const { t } = useLocale();
  return (
    <>
      <div
        className={`sidebar-backdrop ${mobileOpen ? 'sidebar-backdrop--visible' : ''}`.trim()}
        onClick={onCloseMobile}
        aria-hidden="true"
      />
      <aside
        className={`sidebar ${collapsed ? 'sidebar--collapsed' : ''} ${
          mobileOpen ? 'sidebar--mobile-open' : ''
        }`.trim()}
        aria-label={t('sidebar.navAria')}
      >
        <div className="sidebar-brand">
          <NavLink
            to="/"
            className="sidebar-logo-link"
            onClick={onCloseMobile}
            aria-label={t('sidebar.logoAria')}
          >
            <span className="sidebar-logo-mark" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                <path
                  d="M4 18V6L12 13L20 6V18"
                  stroke="#FFFFFF"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            {!collapsed ? <span className="sidebar-logo-text">MARUMO</span> : null}
          </NavLink>

          <button
            type="button"
            className="sidebar-mobile-close"
            onClick={onCloseMobile}
            aria-label={t('sidebar.closeMenu')}
          >
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => (
            <div key={group.labelKey} className="sidebar-group">
              <div className="sidebar-group-label">{t(group.labelKey)}</div>
              {group.items.filter((item) => (item.to !== '/' || canReadReports) && (item.to !== '/reports' || canReadReports) && (item.to !== '/cinemas' || canReadCinemas) && (item.to !== '/showtimes' || hasPermission('showtime.create')) && (item.to !== '/pricing' || hasPermission('showtime.create')) && (item.to !== '/movies' || canReadMovies) && (item.to !== '/bookings' || canReadBookings) && (item.to !== '/users' || canReadUsers) && (item.to !== '/managers' || canReadManagers) && (item.to !== '/promotions' || canReadPromotions) && (item.to !== '/settings' || canReadSettings)).map((item) => {
                const Icon = item.icon;
                const label = t(item.labelKey);
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={onCloseMobile}
                    title={collapsed ? label : undefined}
                    className={({ isActive }) =>
                      `sidebar-link ${isActive ? 'sidebar-link--active' : ''}`.trim()
                    }
                  >
                    <Icon size={18} className="sidebar-link-icon" aria-hidden="true" />
                    <span className="sidebar-link-label">{label}</span>
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onToggleCollapse}
            aria-label={collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          >
            {collapsed ? (
              <ChevronRight size={16} aria-hidden="true" />
            ) : (
              <>
                <ChevronLeft size={16} aria-hidden="true" />
                <span>{t('sidebar.collapseLabel')}</span>
              </>
            )}
          </button>
        </div>
      </aside>
    </>
  );
}
