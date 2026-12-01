import { formatCurrency } from '../utils/bookingLogic.js';
import './SeatMap.css';

export default function SeatMap({ seatRows, selectedSeatIds, onToggleSeat }) {
  return (
    <div className="seat-map-card">
      <div className="seat-screen-wrap">
        <div className="seat-screen-curve" aria-hidden="true" />
        <span className="seat-screen-label">Màn hình chiếu</span>
      </div>

      <div className="seat-grid-scroll" tabIndex={0} role="region" aria-label="Sơ đồ ghế có thể cuộn ngang">
        <div className="seat-grid" role="group" aria-label="Chọn ghế trong phòng chiếu">
          {seatRows.map((rowObj) => (
            <div key={rowObj.row} className="seat-row">
              <span className="seat-row-label" aria-hidden="true">
                {rowObj.row}
              </span>

              <div className="seat-row-seats">
                {rowObj.seats.map((seat) => {
                  const isSelected = selectedSeatIds.includes(seat.id);
                  const typeLabel =
                    seat.type === 'vip'
                      ? 'VIP'
                      : seat.type === 'couple'
                        ? 'Ghế đôi'
                        : seat.type === 'wheelchair' ? 'Vị trí xe lăn' : seat.type === 'companion' ? 'Ghế người đi cùng' : 'Ghế thường';
                  const priceLabel = seat.isUnavailable ? 'chưa có giá bán' : `${formatCurrency(seat.type === 'couple' ? seat.pairPrice ?? seat.price : seat.price)}${seat.type === 'couple' ? ' cho cả cặp' : ''}`;

                  return (
                      <button
                        key={seat.id}
                        type="button"
                        disabled={seat.isOccupied || seat.isUnavailable}
                        aria-pressed={isSelected}
                        title={`${typeLabel}: ${priceLabel}`}
                        aria-label={`Ghế ${seat.id}, ${typeLabel}, ${priceLabel}${seat.isOccupied ? ', đã có người đặt' : isSelected ? ', đang chọn' : ', còn trống'}`}
                        className={`seat-btn seat-btn--${seat.type} ${isSelected ? 'is-selected' : ''} ${seat.isOccupied || seat.isUnavailable ? 'is-occupied' : ''}`}
                        onClick={() => onToggleSeat(seat)}
                      >
                        {seat.id}
                      </button>
                  );
                })}
              </div>

              <span className="seat-row-label" aria-hidden="true">
                {rowObj.row}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="seat-entry-marker">
        <span aria-hidden="true">←</span>
        <span>Lối vào · phía sau bên trái</span>
      </div>

      <div className="seat-legend">
        <div className="seat-legend-item">
          <span className="seat-legend-swatch" aria-hidden="true" />
          <span>Ghế trống</span>
        </div>
        <div className="seat-legend-item">
          <span className="seat-legend-swatch seat-legend-swatch--couple" aria-hidden="true" />
          <span>Ghế đôi</span>
        </div>
        <div className="seat-legend-item">
          <span className="seat-legend-swatch seat-legend-swatch--selected" aria-hidden="true" />
          <span>Đang chọn</span>
        </div>
        <div className="seat-legend-item">
          <span className="seat-legend-swatch seat-legend-swatch--occupied" aria-hidden="true" />
          <span>Đã được đặt</span>
        </div>
      </div>
    </div>
  );
}
