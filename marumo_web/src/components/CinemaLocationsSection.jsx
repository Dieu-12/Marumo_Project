import { useCallback, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { Check, MapPin } from 'lucide-react';
import { getCinemaPresentation } from '../data/cinemaData.js';
import { useApp } from '../context/AppContext.jsx';
import { cinemaStore } from '../utils/cinemaStore.js';
import './CinemaLocationsSection.css';

export default function CinemaLocationsSection() {
  const { preferredCinemaId, setPreferredCinemaId } = useApp();
  const [cityFilter, setCityFilter] = useState('');
  const [showAllCinemas, setShowAllCinemas] = useState(false);
  const [failedImageCode, setFailedImageCode] = useState('');
  const cinemaState = useSyncExternalStore(
    cinemaStore.subscribe,
    cinemaStore.getSnapshot,
    cinemaStore.getSnapshot
  );
  const branchState = cinemaState.branches;
  const branches = branchState.branches;
  const preferredCinema = branches.find((branch) => branch.id === preferredCinemaId) ?? branches[0] ?? null;
  const presentation = getCinemaPresentation(preferredCinema?.code);
  const cities = [...new Set(branches.map((branch) => branch.city).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, 'vi'));
  const filteredCinemas = branches.filter((branch) => !cityFilter || branch.city === cityFilter);
  const visibleCinemas = showAllCinemas ? filteredCinemas : filteredCinemas.slice(0, 2);

  const bindCinemaLocations = useCallback((node) => {
    if (node) cinemaStore.ensureBranches();
  }, []);

  return (
    <section ref={bindCinemaLocations} className="section section-light" aria-labelledby="cinema-locations-heading">
      <div className="container">
        <div className="section-header">
          <div>
            <div className="section-heading-group">
              <span className="section-accent-bar" aria-hidden="true" />
              <h2 id="cinema-locations-heading" className="section-title">Rạp chiếu phim</h2>
            </div>
            <p className="section-subtitle">
              Chọn rạp quen thuộc để xem lịch chiếu và đặt chỗ.
            </p>
          </div>

          <Link to="/cinemas" className="btn btn-outline btn-sm">
            Xem tất cả rạp
          </Link>
        </div>

        {branchState.status === 'idle' || branchState.status === 'loading' ? (
          <p className="cinemas-showcase-meta" role="status">Đang tải danh sách rạp...</p>
        ) : null}

        {branchState.status === 'error' ? (
          <div className="cinemas-showcase-meta" role="alert">
            <p>{branchState.error || 'Không thể tải danh sách rạp.'}</p>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => cinemaStore.reloadBranches()}>
              Thử lại
            </button>
          </div>
        ) : null}

        {branchState.status === 'ready' && branches.length === 0 ? (
          <p className="cinemas-showcase-meta" role="status">Hiện chưa có rạp đang hoạt động.</p>
        ) : null}

        {branchState.status === 'ready' && preferredCinema ? (
          <div className="cinemas-layout">
            <div className="cinemas-showcase">
              {failedImageCode !== preferredCinema.code ? (
                <img
                  src={presentation.image}
                  srcSet="/src/assets/images/cinema-auditorium-720.webp 720w, /src/assets/images/cinema-auditorium-1376.webp 1376w"
                  sizes="(max-width: 767px) calc(100vw - 32px), (max-width: 1023px) calc(100vw - 40px), 560px"
                  alt={`Không gian bên trong ${preferredCinema.name}`}
                  className="cinemas-showcase-img"
                  referrerPolicy="no-referrer"
                  onError={() => setFailedImageCode(preferredCinema.code)}
                />
              ) : null}
              <div className="cinemas-showcase-scrim" />

              <div className="cinemas-showcase-content">
                <div className="cinemas-showcase-kicker">
                  Rạp đang chọn{preferredCinema.city ? ` · ${preferredCinema.city}` : ''}
                </div>
                <h3 className="cinemas-showcase-title">{preferredCinema.name}</h3>
                <p className="cinemas-showcase-meta">
                  {[preferredCinema.address, preferredCinema.addressDetail].filter(Boolean).join(', ') || 'Địa chỉ đang cập nhật'}
                  {preferredCinema.phone ? <><br /><span className="tabular-nums">{preferredCinema.phone}</span></> : null}
                </p>

                <div className="cinemas-showcase-actions">
                  <Link
                    to={`/cinemas?branch=${preferredCinema.id}`}
                    className="btn btn-primary btn-sm"
                  >
                    Xem lịch chiếu
                  </Link>
                  <Link
                    to={`/movies?cinema=${preferredCinema.id}`}
                    className="btn btn-outline btn-sm"
                  >
                    Chọn phim tại rạp này
                  </Link>
                </div>
              </div>
            </div>

            <div className="cinemas-list-panel">
              <div className="city-tabs" role="group" aria-label="Lọc rạp theo thành phố">
                <button
                  type="button"
                  aria-pressed={!cityFilter}
                  className={`city-tab ${!cityFilter ? 'is-active' : ''}`}
                  onClick={() => setCityFilter('')}
                >
                  Tất cả
                </button>
                {cities.map((city) => (
                  <button
                    key={city}
                    type="button"
                    aria-pressed={cityFilter === city}
                    className={`city-tab ${cityFilter === city ? 'is-active' : ''}`}
                    onClick={() => setCityFilter(city)}
                  >
                    {city}
                  </button>
                ))}
              </div>

              <div className="cinema-branch-list" id="home-cinema-branches">
                {visibleCinemas.map((cinema) => {
                  const isSelected = cinema.id === preferredCinemaId;
                  return (
                    <article
                      key={cinema.id}
                      className={`cinema-branch-item ${isSelected ? 'is-selected' : ''}`}
                    >
                      <div>
                        <h3 className="cinema-branch-name">{cinema.name}</h3>
                        <p className="cinema-branch-address">
                          <MapPin size={13} aria-hidden="true" />
                          {[cinema.address, cinema.city].filter(Boolean).join(' · ') || 'Địa chỉ đang cập nhật'}
                        </p>
                      </div>

                      <div className="cinema-branch-footer">
                        {isSelected ? (
                          <span className="cinema-selected-label">
                            <Check size={15} aria-hidden="true" />
                            <span>Rạp của bạn</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => setPreferredCinemaId(cinema.id)}
                          >
                            Chọn rạp
                          </button>
                        )}

                        <Link
                          to={`/cinemas?branch=${cinema.id}`}
                          className="btn btn-ghost btn-sm"
                        >
                          Lịch chiếu
                        </Link>
                      </div>
                    </article>
                  );
                })}
                {filteredCinemas.length > 2 ? (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm cinema-list-toggle"
                    aria-expanded={showAllCinemas}
                    aria-controls="home-cinema-branches"
                    onClick={() => setShowAllCinemas((show) => !show)}
                  >
                    {showAllCinemas ? 'Thu gọn danh sách rạp' : `Xem thêm ${filteredCinemas.length - 2} rạp`}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
