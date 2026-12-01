import { createContext, useCallback, useContext, useRef, useState, useSyncExternalStore } from 'react';
import { translate } from '../i18n/translations.js';
import { adminApi, apiErrorMessage } from '../utils/adminApi.js';
import { adminSessionStore } from '../utils/adminSessionStore.js';

const AdminStoreContext = createContext(null);

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function AdminStoreProvider({ children }) {
  const generation = useRef(0);
  const dataRequests = useRef({});
  const subscribeSession = useCallback((listener) => adminSessionStore.subscribe(() => {
    generation.current += 1;
    Object.values(dataRequests.current).forEach((controller) => controller.abort());
    listener();
  }), []);
  const sessionState = useSyncExternalStore(
    subscribeSession,
    adminSessionStore.getSnapshot,
    adminSessionStore.getSnapshot
  );
  const session = sessionState.session;
  const sessionStatus = sessionState.status;
  const sessionError = sessionState.error;
  const sessionErrorObject = sessionState.errorObject;
  const hasPermission = useCallback((permission) => session?.globalPermissions?.includes(permission) ?? false, [session]);
  const canReadMovies = hasPermission('movie.create') || hasPermission('movie.update') || hasPermission('showtime.create');
  const canCreateShowtimes = hasPermission('showtime.create');
  const canReadBookings = hasPermission('booking.view') || (session?.branchAssignments?.some((assignment) => assignment.permissions?.includes('booking.view')) ?? false);
  const canReadCinemas = hasPermission('branch.view') || (session?.branchAssignments?.some((assignment) => assignment.permissions?.includes('branch.view')) ?? false);
  const canCreateCinemaBranches = hasPermission('branch.view') && hasPermission('branch.update');
  const canReadUsers = hasPermission('user.view');
  const canUpdateUsers = canReadUsers && hasPermission('user.update');
  const canReadManagers = hasPermission('staff.view') || (session?.branchAssignments?.some((assignment) => assignment.permissions?.includes('staff.view')) ?? false);
  const canUpdateManagers = hasPermission('staff.view') && hasPermission('staff.update');
  const canReadPromotions = hasPermission('promotion.view') || (session?.branchAssignments?.some((assignment) => assignment.permissions?.includes('promotion.view')) ?? false);
  const canReadReports = hasPermission('report.view') || (session?.branchAssignments?.some((assignment) => assignment.permissions?.includes('report.view')) ?? false);
  const canReadSettings = hasPermission('setting.view');
  const canUpdateSettings = canReadSettings && hasPermission('setting.update');
  const canWritePromotions = hasPermission('promotion.view') && hasPermission('promotion.create') && hasPermission('promotion.update');
  const canManageCinemaBranch = useCallback((branchId) => {
    return ['branch.view', 'branch.update'].every((permission) => hasPermission(permission) || session?.branchAssignments?.some((assignment) => assignment.branchId === String(branchId) && assignment.permissions?.includes(permission)));
  }, [hasPermission, session]);
  const canAccessAdmin = canReadMovies || canCreateShowtimes || canReadBookings || canReadUsers || canReadPromotions || canReadReports;
  const canEnterAdmin = canAccessAdmin || canReadCinemas || canReadSettings;
  const isGlobalScope = canReadMovies || hasPermission('booking.view') || hasPermission('branch.view');
  const adminProfile = session ? {
    ...session.customer,
    roleCodes: session.roles.map((role) => role.code),
    role: session.roles.map((role) => role.code).join(', '),
    isGlobalScope,
    branchScope: isGlobalScope
      ? 'Global'
      : (session.branchAssignments || []).filter((assignment) => assignment.permissions?.includes('booking.view') || assignment.permissions?.includes('branch.view')).map((assignment) => assignment.branchId).join(', '),
  } : null;
  const [movies, setMovies] = useState([]);
  const [showtimes, setShowtimes] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [toasts, setToasts] = useState([]);
  const [globalSearch, setGlobalSearch] = useState('');
  const [catalogOptions, setCatalogOptions] = useState({ languages: [], formats: [], branches: [], auditoriums: [], showtimeStatuses: [] });
  const [loadErrors, setLoadErrors] = useState({ movies: '', showtimes: '', options: '' });
  const [loading, setLoading] = useState({ movies: false, showtimes: false, options: false });

  const pushToast = useCallback((message, variant = 'success') => {
    const id = makeId('tst');
    setToasts((prev) => [...prev, { id, message, variant }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const restoreSession = useCallback(() => {
    adminSessionStore.restore();
  }, []);

  const login = useCallback(async (email, password) => {
    const data = await adminSessionStore.signIn(email, password);
    if (!data.globalPermissions?.some((permission) => ['movie.create', 'movie.update', 'showtime.create', 'booking.view', 'branch.view', 'user.view', 'staff.view', 'promotion.view', 'report.view', 'setting.view'].includes(permission)) && !data.branchAssignments?.some((assignment) => assignment.permissions?.includes('booking.view') || assignment.permissions?.includes('branch.view') || assignment.permissions?.includes('staff.view') || assignment.permissions?.includes('promotion.view') || assignment.permissions?.includes('report.view'))) {
      const error = new Error(translate('layout.noAdminAccess'));
      error.code = 'PERMISSION_DENIED';
      throw error;
    }
    return data;
  }, []);

  const logout = useCallback(async () => {
    await adminSessionStore.signOut();
    setMovies([]);
    setShowtimes([]);
    setGlobalSearch('');
  }, []);

  const expireSession = useCallback((error) => {
    if (error.status === 401 && adminSessionStore.getSnapshot().session === session) {
      adminSessionStore.expire();
      setMovies([]);
      setShowtimes([]);
    }
  }, [session]);

  const refreshMovies = useCallback(async () => {
    const currentGeneration = generation.current;
    dataRequests.current.movies?.abort();
    const controller = new AbortController();
    dataRequests.current.movies = controller;
    setLoading((previous) => ({ ...previous, movies: true }));
    setLoadErrors((previous) => ({ ...previous, movies: '' }));
    try {
      const records = await adminApi.movies.listAll({ signal: controller.signal });
      if (controller.signal.aborted || currentGeneration !== generation.current) return;
      setMovies(records);
    } catch (error) {
      if (controller.signal.aborted || currentGeneration !== generation.current) return;
      setMovies([]);
      setLoadErrors((previous) => ({ ...previous, movies: apiErrorMessage(error) }));
      expireSession(error);
    } finally {
      if (currentGeneration === generation.current && dataRequests.current.movies === controller) setLoading((previous) => ({ ...previous, movies: false }));
    }
  }, [expireSession]);

  const refreshShowtimes = useCallback(async () => {
    const currentGeneration = generation.current;
    dataRequests.current.showtimes?.abort();
    const controller = new AbortController();
    dataRequests.current.showtimes = controller;
    setLoading((previous) => ({ ...previous, showtimes: true }));
    setLoadErrors((previous) => ({ ...previous, showtimes: '' }));
    try {
      const records = await adminApi.showtimes.listAll({ signal: controller.signal });
      if (controller.signal.aborted || currentGeneration !== generation.current) return;
      setShowtimes(records);
    } catch (error) {
      if (controller.signal.aborted || currentGeneration !== generation.current) return;
      setShowtimes([]);
      setLoadErrors((previous) => ({ ...previous, showtimes: apiErrorMessage(error) }));
      expireSession(error);
    } finally {
      if (currentGeneration === generation.current && dataRequests.current.showtimes === controller) setLoading((previous) => ({ ...previous, showtimes: false }));
    }
  }, [expireSession]);

  const refreshOptions = useCallback(async () => {
    const currentGeneration = generation.current;
    dataRequests.current.options?.abort();
    const controller = new AbortController();
    dataRequests.current.options = controller;
    setLoading((previous) => ({ ...previous, options: true }));
    setLoadErrors((previous) => ({ ...previous, options: '' }));
    try {
      const options = await adminApi.options({ signal: controller.signal });
      if (controller.signal.aborted || currentGeneration !== generation.current) return;
      setCatalogOptions(options);
    } catch (error) {
      if (controller.signal.aborted || currentGeneration !== generation.current) return;
      setLoadErrors((previous) => ({ ...previous, options: apiErrorMessage(error) }));
      expireSession(error);
    } finally {
      if (currentGeneration === generation.current && dataRequests.current.options === controller) setLoading((previous) => ({ ...previous, options: false }));
    }
  }, [expireSession]);

  const bindAdminData = useCallback((node) => {
    if (!node) return undefined;
    if (sessionStatus !== 'authenticated') return undefined;
    generation.current += 1;
    setMovies([]);
    setShowtimes([]);
    setCatalogOptions({ languages: [], formats: [], branches: [], auditoriums: [], showtimeStatuses: [] });
    setLoadErrors({ movies: '', showtimes: '', options: '' });
    setLoading({ movies: false, showtimes: false, options: false });
    if (canReadMovies) refreshMovies();
    if (canCreateShowtimes) refreshShowtimes();
    if (canReadMovies) refreshOptions();
    return () => {
      generation.current += 1;
      Object.values(dataRequests.current).forEach((controller) => controller.abort());
    };
  }, [session, sessionStatus, canReadMovies, canCreateShowtimes, refreshMovies, refreshShowtimes, refreshOptions]);
  const saveMovie = useCallback(async (payload, editingId = null) => {
    const currentGeneration = generation.current;
    try {
      const result = editingId ? await adminApi.movies.update(editingId, payload) : await adminApi.movies.create(payload);
      if (currentGeneration !== generation.current) return result.movie;
      setMovies((previous) => editingId ? previous.map((movie) => movie.id === editingId ? result.movie : movie) : [result.movie, ...previous]);
      pushToast(translate(editingId ? 'movies.toastUpdated' : 'movies.toastCreated'));
      return result.movie;
    } catch (error) {
      if (currentGeneration === generation.current) expireSession(error);
      throw error;
    }
  }, [expireSession, pushToast]);

  const saveShowtime = useCallback(async (payload) => {
    const currentGeneration = generation.current;
    try {
      const result = await adminApi.showtimes.create(payload);
      if (currentGeneration !== generation.current) return result.showtime;
      await refreshShowtimes();
      if (currentGeneration !== generation.current) return result.showtime;
      pushToast(translate('showtimes.toastCreated'));
      return result.showtime;
    } catch (error) {
      if (currentGeneration === generation.current) expireSession(error);
      throw error;
    }
  }, [expireSession, refreshShowtimes, pushToast]);
  const markNotificationRead = useCallback((id) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, unread: false } : n)));
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
    pushToast(translate('header.allReadToast'));
  }, [pushToast]);

  const value = {
    adminProfile,
    session,
    sessionStatus,
    sessionError,
    sessionErrorObject,
    restoreSession,
    login,
    logout,
    hasPermission,
    canManageCinemaBranch,
    canReadMovies,
    canReadCinemas,
    canCreateCinemaBranches,
    canReadBookings,
    canReadUsers,
    canUpdateUsers,
    canReadManagers,
    canUpdateManagers,
    canReadPromotions,
    canReadReports,
    canReadSettings,
    canUpdateSettings,
    canWritePromotions,
    expireSession,
    canAccessAdmin,
    canEnterAdmin,
    canCreateShowtimes,
    catalogOptions,
    loadErrors,
    refreshOptions,
    movies,
    showtimes,
    notifications,
    toasts,
    globalSearch,
    setGlobalSearch,
    bindAdminData,
    loading,
    pushToast,
    dismissToast,
    saveMovie,
    saveShowtime,
    markNotificationRead,
    markAllNotificationsRead,
    refreshMovies,
    refreshShowtimes,
  };

  return <AdminStoreContext.Provider value={value}>{children}</AdminStoreContext.Provider>;
}

export function useAdminStore() {
  const ctx = useContext(AdminStoreContext);
  if (!ctx) {
    throw new Error('useAdminStore must be used within AdminStoreProvider');
  }
  return ctx;
}
