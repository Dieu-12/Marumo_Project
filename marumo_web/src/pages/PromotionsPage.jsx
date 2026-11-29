import { useCallback, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import { promotionsStore } from '../utils/promotionsStore.js';
import { formatCurrency } from '../utils/bookingLogic.js';
import fallbackPromoImage from '../assets/images/promo_popcorn_combo_1794993134803.jpg';
import './PromotionsPage.css';

const dateFormatter = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });

function businessDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? dateFormatter.format(parsed) : null;
}

function discountText(promotion) {
  if (promotion.discountType === 'PERCENT') return `GIẢM ${Number(promotion.discountValue)}%`;
  return `GIẢM ${formatCurrency(promotion.discountValue)}`;
}

function windowText(promotion) {
  const start = businessDate(promotion.startsAt);
  const end = businessDate(promotion.expiresAt);
  let text;
  if (start && end) text = `Hiệu lực ${start} – ${end}`;
  else if (start) text = `Bắt đầu từ ${start}`;
  else if (end) text = `Đến hết ngày ${end}`;
  else text = 'Áp dụng mọi thời điểm';
  return `${text} · ${promotion.branch ? promotion.branch.name : 'Tất cả cụm rạp'}`;
}

function promoImage(promotion) {
  return promotion.imageUrl ?? fallbackPromoImage;
}

export default function PromotionsPage() {
  const [copiedId, setCopiedId] = useState('');
  const state = useSyncExternalStore(promotionsStore.subscribe, promotionsStore.getSnapshot, promotionsStore.getSnapshot);
  const bindPage = useCallback((node) => {
    if (!node) return undefined;
    promotionsStore.load(false);
    return undefined;
  }, []);

  const handleCopy = (promo) => {
    setCopiedId(promo.id);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(promo.code).catch(() => {});
    }
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === promo.id ? '' : prev));
    }, 2000);
  };

  return (
    <main ref={bindPage}>
      <section className="page-banner">
        <div className="container">
          <h1 className="page-banner-title">Khuyến mãi và ưu đãi</h1>
          <p className="page-banner-sub">
            Sao chép mã ưu đãi và áp dụng khi thanh toán vé xem phim.
          </p>
        </div>
      </section>

      <section className="section section-light">
        <div className="container">
          {state.status === 'loading' ? (
            <p role="status">Đang tải khuyến mãi…</p>
          ) : null}
          {state.status === 'error' ? (
            <div role="alert" className="promotions-error">
              <p>{state.error}</p>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => promotionsStore.load(true)}>
                Thử lại
              </button>
            </div>
          ) : null}
          {state.status === 'ready' && state.promotions.length === 0 ? (
            <p>Hiện chưa có khuyến mãi nào đang áp dụng.</p>
          ) : null}
          {state.status === 'ready' && state.promotions.length > 0 ? (
            <div className="promos-page-grid">
              {state.promotions.map((promo) => (
                <article key={promo.id} className="promo-card">
                  <div className="promo-card-media">
                    <img
                      src={promoImage(promo)}
                      alt={promo.title}
                      className="promo-card-img"
                      referrerPolicy="no-referrer"
                    />
                  </div>

                  <div className="promo-card-body">
                    <span className="promo-card-discount">{discountText(promo)}</span>
                    <h2 className="promo-card-title">{promo.title}</h2>
                    {promo.description ? <p className="promo-card-desc">{promo.description}</p> : null}
                    <p className="promo-card-window">{windowText(promo)}</p>

                    <div className="promo-card-footer">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => handleCopy(promo)}
                      >
                        {copiedId === promo.id ? (
                          <>
                            <Check size={14} aria-hidden="true" />
                            <span>Đã chép {promo.code}</span>
                          </>
                        ) : (
                          <>
                            <Copy size={14} aria-hidden="true" />
                            <span>Mã: {promo.code}</span>
                          </>
                        )}
                      </button>

                      <Link to="/movies?tab=all" className="btn btn-primary btn-sm">
                        Chọn phim để đặt vé
                      </Link>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : null}
        </div>
      </section>
    </main>
  );
}
