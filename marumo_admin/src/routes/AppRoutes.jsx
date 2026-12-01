import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Loader2, ShieldAlert } from 'lucide-react';
import { AdminLayout } from '../components/layout/AdminLayout.jsx';
import { Button } from '../components/common/Button.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { LoginPage } from '../pages/Auth/LoginPage.jsx';
import { BookingDetailPage } from '../pages/Bookings/BookingDetailPage.jsx';
import { BookingsPage } from '../pages/Bookings/BookingsPage.jsx';
import { CinemaDetailPage } from '../pages/Cinemas/CinemaDetailPage.jsx';
import { CinemasPage } from '../pages/Cinemas/CinemasPage.jsx';
import { DashboardPage } from '../pages/Dashboard/DashboardPage.jsx';
import { ManagersPage } from '../pages/Managers/ManagersPage.jsx';
import { MovieDetailPage } from '../pages/Movies/MovieDetailPage.jsx';
import { MoviesPage } from '../pages/Movies/MoviesPage.jsx';
import { PricingPage } from '../pages/Pricing/PricingPage.jsx';
import { PromotionsPage } from '../pages/Promotions/PromotionsPage.jsx';
import { ReportsPage } from '../pages/Reports/ReportsPage.jsx';
import { SettingsPage } from '../pages/Settings/SettingsPage.jsx';
import { ShowtimeDetailPage } from '../pages/Showtimes/ShowtimeDetailPage.jsx';
import { ShowtimesPage } from '../pages/Showtimes/ShowtimesPage.jsx';
import { UsersPage } from '../pages/Users/UsersPage.jsx';
import { useAdminStore } from '../hooks/useAdminStore.jsx';
import { useLocale } from '../i18n/useLocale.js';

function PermissionDenied() {
  const { t } = useLocale();
  return (
    <div className="admin-content" style={{ padding: 24 }}>
      <EmptyState
        icon={ShieldAlert}
        title={t('routes.deniedTitle')}
        description={t('routes.deniedDescription')}
        action={<Button variant="secondary" onClick={() => window.history.back()}>{t('routes.goBack')}</Button>}
      />
    </div>
  );
}

function PermissionRoute({ allowed, children }) {
  const { sessionStatus } = useAdminStore();
  const { bindDocumentLocale } = useLocale();
  const location = useLocation();
  if (sessionStatus === 'loading') return <div className="admin-shell verifying" ref={bindDocumentLocale}><Loader2 className="spin" size={32} aria-hidden="true" /></div>;
  if (sessionStatus !== 'authenticated') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return allowed ? children : <PermissionDenied />;
}

export function AppRoutes() {
  const { canReadMovies, canReadBookings, canReadCinemas, canCreateShowtimes, canReadUsers, canReadManagers, canReadPromotions, canReadReports, canReadSettings } = useAdminStore();
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<AdminLayout />}>
        <Route path="/" element={<PermissionRoute allowed={canReadReports}><DashboardPage /></PermissionRoute>} />
        <Route path="/cinemas" element={<PermissionRoute allowed={canReadCinemas}><CinemasPage /></PermissionRoute>} />
        <Route path="/cinemas/:branchId" element={<PermissionRoute allowed={canReadCinemas}><CinemaDetailPage /></PermissionRoute>} />
        <Route path="/movies" element={<PermissionRoute allowed={canReadMovies}><MoviesPage /></PermissionRoute>} />
        <Route path="/movies/:movieId" element={<PermissionRoute allowed={canReadMovies}><MovieDetailPage /></PermissionRoute>} />
        <Route path="/pricing" element={<PermissionRoute allowed={canCreateShowtimes}><PricingPage /></PermissionRoute>} />
        <Route path="/showtimes" element={<PermissionRoute allowed={canCreateShowtimes}><ShowtimesPage /></PermissionRoute>} />
        <Route path="/showtimes/:showtimeId" element={<PermissionRoute allowed={canCreateShowtimes}><ShowtimeDetailPage /></PermissionRoute>} />
        <Route path="/bookings" element={<PermissionRoute allowed={canReadBookings}><BookingsPage /></PermissionRoute>} />
        <Route path="/bookings/:bookingId" element={<PermissionRoute allowed={canReadBookings}><BookingDetailPage /></PermissionRoute>} />
        <Route path="/users" element={<PermissionRoute allowed={canReadUsers}><UsersPage /></PermissionRoute>} />
        <Route path="/managers" element={<PermissionRoute allowed={canReadManagers}><ManagersPage /></PermissionRoute>} />
        <Route path="/promotions" element={<PermissionRoute allowed={canReadPromotions}><PromotionsPage /></PermissionRoute>} />
        <Route path="/reports" element={<PermissionRoute allowed={canReadReports}><ReportsPage /></PermissionRoute>} />
        <Route path="/settings" element={<PermissionRoute allowed={canReadSettings}><SettingsPage /></PermissionRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
