import { useCallback, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  LogOut,
  Menu,
  Search,
  Settings,
  UserCheck,
  X,
} from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../common/Button.jsx';
import { LanguageToggle } from '../common/LanguageToggle.jsx';
import { Modal } from '../common/Modal.jsx';
import './TopHeader.css';

const ROUTE_TITLE_KEYS = {
  '/': 'routes.dashboard',
  '/cinemas': 'routes.cinemas',
  '/movies': 'routes.movies',
  '/showtimes': 'routes.showtimes',
  '/pricing': 'routes.pricing',
  '/bookings': 'routes.bookings',
  '/users': 'routes.users',
  '/managers': 'routes.managers',
  '/promotions': 'routes.promotions',
  '/reports': 'routes.reports',
  '/settings': 'routes.settings',
};

export function TopHeader({ onOpenMobileMenu }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { locale, t, tRole } = useLocale();
  const {
    adminProfile,
    movies,
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    globalSearch,
    setGlobalSearch,
    logout,
    pushToast,
  } = useAdminStore();

  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  const unreadCount = notifications.filter((n) => n.unread).length;
  const pageTitle = pathname.startsWith('/cinemas/')
    ? t('routes.cinemaDetail')
    : pathname.startsWith('/movies/')
      ? t('routes.movieDetail')
      : pathname.startsWith('/showtimes/')
        ? t('routes.showtimeDetail')
        : pathname.startsWith('/bookings/')
          ? t('routes.bookingDetail')
          : t(ROUTE_TITLE_KEYS[pathname] || 'routes.fallback');
  const localizedRoles = adminProfile.roleCodes?.length
    ? adminProfile.roleCodes.map((code) => tRole(code, code)).join(', ')
    : adminProfile.role;
  const accessScopeLabel = adminProfile.isGlobalScope
    ? t('common.globalScope')
    : adminProfile.branchScope;

  const attachHeader = useCallback((node) => {
    const handleOutside = (e) => {
      if (!node.contains(e.target)) {
        setNotifOpen(false);
        setProfileOpen(false);
        setSearchFocused(false);
      }
    };
    node.ownerDocument.addEventListener('mousedown', handleOutside);
    return () => node.ownerDocument.removeEventListener('mousedown', handleOutside);
  }, []);

  const searchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    const results = [];

    movies.forEach((m) => {
      if (m.title.toLowerCase().includes(q) || (m.directorDisplay || '').toLowerCase().includes(q)) {
        results.push({ id: m.id, title: m.title, route: `/movies/${m.id}` });
      }
    });

    return results.slice(0, 7);
  }, [globalSearch, movies]);

  return (
    <header className="top-header" ref={attachHeader}>
      <div className="header-left">
        <button
          type="button"
          className="header-menu-btn"
          onClick={onOpenMobileMenu}
          aria-label={t('header.openMenu')}
        >
          <Menu size={18} />
        </button>

        <div className="header-breadcrumb">
          <span className="header-breadcrumb-root">{t('header.root')}</span>
          <span className="header-breadcrumb-sep" aria-hidden="true">/</span>
          <span className="header-page-title">{pageTitle}</span>
        </div>
      </div>

      <div className="header-right">
        <div className="header-search-wrap">
          <Search size={15} className="header-search-icon" aria-hidden="true" />
          <input
            type="text"
            className="header-search-input"
            value={globalSearch}
            onFocus={() => setSearchFocused(true)}
            onChange={(e) => {
              setGlobalSearch(e.target.value);
              setSearchFocused(true);
            }}
            placeholder={t('header.searchPlaceholder')}
            aria-label={t('header.searchAria')}
          />
          {globalSearch ? (
            <button
              type="button"
              className="header-search-clear"
              onClick={() => setGlobalSearch('')}
              aria-label={t('header.clearSearch')}
            >
              <X size={14} />
            </button>
          ) : null}

          {searchFocused && globalSearch.trim() ? (
            <div className="header-search-results" role="listbox" aria-label={t('header.searchResultsAria')}>
              {searchResults.length > 0 ? (
                searchResults.map((item) => (
                  <button
                    key={`movie-${item.id}`}
                    type="button"
                    className="header-search-item"
                    onClick={() => {
                      setSearchFocused(false);
                      navigate(item.route);
                    }}
                  >
                    <span className="header-search-item-title">{item.title}</span>
                    <span className="header-search-item-type">{t('header.searchTypeMovie')}</span>
                  </button>
                ))
              ) : (
                <div className="header-search-empty">
                  {t('header.searchEmpty')}
                </div>
              )}
            </div>
          ) : null}
        </div>

        <LanguageToggle />

        <div className="header-popover-wrap">
          <button
            type="button"
            className="header-bell-btn"
            aria-label={t('header.notificationsAria', { count: unreadCount })}
            aria-expanded={notifOpen}
            onClick={() => {
              setNotifOpen((o) => !o);
              setProfileOpen(false);
            }}
          >
            <Bell size={17} />
            {unreadCount > 0 ? (
              <span className="header-bell-count tabular-nums">{unreadCount}</span>
            ) : null}
          </button>

          {notifOpen ? (
            <div className="header-dropdown" role="dialog" aria-label={t('header.notificationsDialogAria')}>
              <div className="header-dropdown-head">
                <span className="header-dropdown-title">{t('header.notificationsTitle')}</span>
                {unreadCount > 0 ? (
                  <button
                    type="button"
                    className="header-mark-read-btn"
                    onClick={markAllNotificationsRead}
                  >
                    {t('header.markAllRead')}
                  </button>
                ) : null}
              </div>
              <div className="header-notif-list">
                {notifications.length > 0 ? (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      className={`header-notif-item ${n.unread ? 'header-notif-item--unread' : ''}`.trim()}
                      onClick={() => {
                        markNotificationRead(n.id);
                        setNotifOpen(false);
                        navigate(n.route);
                      }}
                    >
                      <span className="header-notif-title">{n.title}</span>
                      <span className="header-notif-detail">{n.detail}</span>
                      <span className="header-notif-time">{n.time}</span>
                    </button>
                  ))
                ) : (
                  <div className="header-search-empty">{t('header.notificationsEmpty')}</div>
                )}
              </div>
            </div>
          ) : null}
        </div>

        <div className="header-popover-wrap">
          <button
            type="button"
            className="header-profile-btn"
            aria-label={t('header.profileMenuAria')}
            aria-expanded={profileOpen}
            onClick={() => {
              setProfileOpen((o) => !o);
              setNotifOpen(false);
            }}
          >
            <img
              src={adminProfile.avatarUrl || 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"%3E%3Crect width="40" height="40" fill="%238E1B2C"/%3E%3Cpath d="M10 30v-20l10 10 10-10v20" stroke="white" fill="none" stroke-width="3"/%3E%3C/svg%3E'}
              alt={adminProfile.name}
              className="header-avatar"
              referrerPolicy="no-referrer"
            />
            <div className="header-profile-meta">
              <span className="header-profile-name">{adminProfile.name}</span>
              <span className="header-profile-role">{localizedRoles}</span>
            </div>
            <ChevronDown size={15} color="#6B7280" aria-hidden="true" />
          </button>

          {profileOpen ? (
            <div className="header-dropdown header-dropdown--profile" role="menu">
              <div className="header-dropdown-head">
                <div>
                  <div className="header-dropdown-title">{adminProfile.name}</div>
                  <div className="header-notif-detail">{adminProfile.email}</div>
                </div>
              </div>
              <div className="header-menu-list">
                <button
                  type="button"
                  role="menuitem"
                  className="header-menu-item"
                  onClick={() => {
                    setProfileOpen(false);
                    setProfileModalOpen(true);
                  }}
                >
                  <UserCheck size={15} aria-hidden="true" />
                  <span>{t('header.profileMenuItem')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="header-menu-item"
                  onClick={() => {
                    setProfileOpen(false);
                    navigate('/settings');
                  }}
                >
                  <Settings size={15} aria-hidden="true" />
                  <span>{t('header.settingsMenuItem')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="header-menu-item header-menu-item--danger"
                  onClick={() => {
                    setProfileOpen(false);
                    setLogoutConfirmOpen(true);
                  }}
                >
                  <LogOut size={15} aria-hidden="true" />
                  <span>{t('header.logoutMenuItem')}</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <Modal
        isOpen={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        title={t('header.profileModalTitle')}
        subtitle={t('header.profileModalSubtitle')}
        size="sm"
        footer={
          <Button variant="primary" onClick={() => setProfileModalOpen(false)}>
            {t('common.close')}
          </Button>
        }
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <img
            src={adminProfile.avatarUrl || 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"%3E%3Crect width="40" height="40" fill="%238E1B2C"/%3E%3Cpath d="M10 30v-20l10 10 10-10v20" stroke="white" fill="none" stroke-width="3"/%3E%3C/svg%3E'}
            alt={adminProfile.name}
            style={{ width: 64, height: 64, borderRadius: 8, objectFit: 'cover' }}
            referrerPolicy="no-referrer"
          />
          <div>
            <h3 style={{ fontSize: '1rem', fontWeight: 600 }}>{adminProfile.name}</h3>
            <p style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
              {localizedRoles}
            </p>
          </div>
        </div>
        <div className="form-section">
          <div className="meta-row">
            <strong>{t('common.email')}:</strong> <span>{adminProfile.email}</span>
          </div>
          <div className="meta-row">
            <strong>{t('header.accessScope')}</strong> <span>{accessScopeLabel}</span>
          </div>
          <div className="meta-row">
            <strong>{t('header.employeeId')}</strong> <span className="mono-code">{String(adminProfile.id).toUpperCase()}</span>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={logoutConfirmOpen}
        onClose={() => setLogoutConfirmOpen(false)}
        title={t('header.logoutModalTitle')}
        subtitle={t('header.logoutModalSubtitle')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLogoutConfirmOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  await logout();
                  setLogoutConfirmOpen(false);
                  navigate('/login', { replace: true });
                } catch (error) {
                  pushToast(apiErrorMessage(error, locale), 'error');
                }
              }}
            >
              {t('header.signOut')}
            </Button>
          </>
        }
      >
        <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
          {t('header.logoutModalBodyPrefix')}<strong>{adminProfile.name}</strong>{t('header.logoutModalBodySuffix')}
        </p>
      </Modal>
    </header>
  );
}
