import { createContext, useContext, useSyncExternalStore, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { createStoredValue } from '../utils/storedValue.js';
import { authStore } from '../utils/authStore.js';
import { cinemaStore } from '../utils/cinemaStore.js';

const AppContext = createContext(null);

const STORAGE_KEYS = {
  CINEMA: 'marumo_preferred_cinema',
};

const AUTH_ROUTES = ['/dang-nhap', '/dang-ky', '/xac-thuc-email'];

export function AppProvider({ children }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [stores] = useState(() => ({
    preferredCinemaStore: createStoredValue(STORAGE_KEYS.CINEMA, () => ''),
  }));
  const { preferredCinemaStore } = stores;
  const storedCinemaId = useSyncExternalStore(preferredCinemaStore.subscribe, preferredCinemaStore.getSnapshot, preferredCinemaStore.getSnapshot);
  const cinemaState = useSyncExternalStore(cinemaStore.subscribe, cinemaStore.getSnapshot, cinemaStore.getSnapshot);
  const auth = useSyncExternalStore(authStore.subscribe, authStore.getSnapshot, authStore.getSnapshot);
  const user = auth.user;
  const preferredCinema = cinemaState.branches.branches.find((branch) => branch.id === storedCinemaId) || cinemaState.branches.branches[0] || null;
  const preferredCinemaId = preferredCinema?.id ?? storedCinemaId;
  const setPreferredCinemaId = preferredCinemaStore.set;
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [trailerMovie, setTrailerMovie] = useState(null);

  const openAuthPage = (mode = 'login') => {
    const target = mode === 'register' ? '/dang-ky' : '/dang-nhap';
    const from = AUTH_ROUTES.includes(location.pathname)
      ? ''
      : `${location.pathname}${location.search}`;
    navigate(target, from ? { state: { from } } : undefined);
  };

  const registerAccount = (input) => authStore.register(input);

  const signIn = (input) => authStore.signIn(input);

  const logoutUser = () => authStore.signOut();

  return (
    <AppContext.Provider
      value={{
        preferredCinemaId,
        preferredCinema,
        setPreferredCinemaId,
        user,
        authStatus: auth.status,
        authError: auth.error,
        refreshSession: authStore.refresh,
        signIn,
        registerAccount,
        logoutUser,
        openAuthPage,
        searchModalOpen,
        setSearchModalOpen,
        trailerMovie,
        setTrailerMovie,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
