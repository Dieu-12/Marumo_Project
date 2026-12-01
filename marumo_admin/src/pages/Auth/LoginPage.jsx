import { useState } from 'react';
import { useLocation, Navigate } from 'react-router-dom';
import { Lock, Mail, AlertCircle } from 'lucide-react';
import { apiErrorMessage } from '../../utils/adminApi.js';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { Button } from '../../components/common/Button.jsx';
import { LanguageToggle } from '../../components/common/LanguageToggle.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import './LoginPage.css';

export function LoginPage() {
  const location = useLocation();
  const { login, logout, canEnterAdmin, canReadMovies, canReadCinemas, canReadSettings, sessionStatus, sessionError, sessionErrorObject, restoreSession } = useAdminStore();
  const { locale, t, bindDocumentLocale } = useLocale();
  const from = location.state?.from || (canReadMovies ? '/movies' : canReadCinemas ? '/cinemas' : canReadSettings ? '/settings' : '/bookings');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const displayedError = error
    ? apiErrorMessage(error, locale)
    : (location.state?.messageKey ? t(location.state.messageKey) : (location.state?.message || ''));
  const displayedSessionError = sessionErrorObject ? apiErrorMessage(sessionErrorObject, locale) : sessionError;

  async function handleSubmit(event) {
    event.preventDefault();
    if (loading || sessionStatus === 'loading' || sessionStatus === 'error') return;
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
    } catch (failure) {
      setError(failure);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    setLoading(true);
    try {
      await logout();
      setError(null);
    } catch (failure) {
      setError(failure);
    } finally {
      setLoading(false);
    }
  }

  if (sessionStatus === 'authenticated' && canEnterAdmin) return <Navigate to={from} replace />;

  return (
    <div className="login-page" ref={bindDocumentLocale}>
      <div className="login-container">
        <div className="login-card">
          <div className="login-topbar">
            <span className="login-brand">MARUMO</span>
            <LanguageToggle size="sm" />
          </div>
          <PageHeader title={t('auth.title')} subtitle={t('auth.subtitle')} />
          {displayedError ? <div className="login-error" role="alert"><AlertCircle size={18} aria-hidden="true" /><span>{displayedError}</span></div> : null}
          {sessionStatus === 'error' ? <div className="login-error" role="alert"><span>{displayedSessionError}</span><Button variant="secondary" onClick={restoreSession}>{t('auth.checkSession')}</Button></div> : null}
          <form onSubmit={handleSubmit} className="login-form">
            <div className="form-field">
              <label htmlFor="admin-email" className="form-label">{t('auth.email')} <span className="form-required">*</span></label>
              <div className="input-with-icon"><Mail size={18} aria-hidden="true" /><input id="admin-email" type="email" className="form-input" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required disabled={loading} /></div>
            </div>
            <div className="form-field">
              <label htmlFor="admin-password" className="form-label">{t('auth.password')} <span className="form-required">*</span></label>
              <div className="input-with-icon"><Lock size={18} aria-hidden="true" /><input id="admin-password" type="password" className="form-input" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required disabled={loading} /></div>
            </div>
            <Button type="submit" variant="primary" className="login-submit" disabled={loading || sessionStatus === 'loading' || sessionStatus === 'error'}>{loading ? t('auth.signingIn') : t('auth.signIn')}</Button>
          </form>
          <div className="login-footer"><Button variant="ghost" size="sm" onClick={handleLogout} disabled={loading}>{t('auth.signOutCurrent')}</Button></div>
        </div>
      </div>
    </div>
  );
}
