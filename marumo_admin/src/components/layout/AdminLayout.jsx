import { useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { X, Loader2 } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../common/Button.jsx';
import { LanguageToggle } from '../common/LanguageToggle.jsx';
import { Sidebar } from './Sidebar.jsx';
import { TopHeader } from './TopHeader.jsx';
import './AdminLayout.css';

export function AdminLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { toasts, dismissToast, session, sessionStatus, sessionError, sessionErrorObject, restoreSession, canEnterAdmin, bindAdminData } = useAdminStore();
  const { locale, t, bindDocumentLocale } = useLocale();
  const location = useLocation();

  if (sessionStatus === 'loading') {
    return (
      <div className="admin-shell verifying" ref={bindDocumentLocale}>
        <div className="verify-spinner" role="status">
          <Loader2 className="spin" size={32} aria-hidden="true" />
          <p>{t('layout.restoringSession')}</p>
        </div>
      </div>
    );
  }
  if (sessionStatus === 'error') {
    const errorMessage = sessionErrorObject ? apiErrorMessage(sessionErrorObject, locale) : sessionError;
    return (
      <div className="login-page" ref={bindDocumentLocale}>
        <div className="login-card">
          <div className="login-topbar">
            <span className="login-brand">MARUMO</span>
            <LanguageToggle size="sm" />
          </div>
          <p role="alert">{errorMessage}</p>
          <div style={{ marginTop: 16 }}>
            <Button onClick={restoreSession}>{t('common.retry')}</Button>
          </div>
        </div>
      </div>
    );
  }
  if (sessionStatus !== 'authenticated' || !canEnterAdmin) {
    return (
      <Navigate
        to="/login"
        replace
        state={{
          from: location.pathname + location.search,
          messageKey: sessionStatus === 'authenticated' ? 'layout.noAdminAccess' : '',
        }}
      />
    );
  }
  return (
    <div className="admin-shell" ref={bindAdminData} key={session.customer.id}>
      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className={`admin-main-wrap ${collapsed ? 'admin-main-wrap--collapsed' : ''}`.trim()} ref={bindDocumentLocale}>
        <TopHeader onOpenMobileMenu={() => setMobileOpen(true)} />
        <main className="admin-content">
          <Outlet />
        </main>
      </div>

      {toasts.length > 0 ? (
        <div className="toast-container" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast-item toast-item--${toast.variant}`}>
              <span>{toast.message}</span>
              <button
                type="button"
                className="toast-close"
                onClick={() => dismissToast(toast.id)}
                aria-label={t('layout.dismissNotification')}
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
