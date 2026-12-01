import { adminLocaleStore } from './adminLocaleStore.js';

function intlLocaleFor(locale = adminLocaleStore.getSnapshot()) {
  return locale === 'vi' ? 'vi-VN' : 'en-US';
}

export function formatCurrency(amount, currency = 'VND') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '0 ₫';
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency,
    maximumFractionDigits: num % 1 === 0 ? 0 : 2,
  }).format(num);
}

export function formatCompactCurrency(amount, locale = adminLocaleStore.getSnapshot()) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '0 ₫';
  const intl = intlLocaleFor(locale);
  if (Math.abs(num) >= 1_000_000) {
    const formatted = new Intl.NumberFormat(intl, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num / 1_000_000);
    return `${formatted}${locale === 'vi' ? ' tr ₫' : 'M ₫'}`;
  }
  if (Math.abs(num) >= 1_000) {
    const formatted = new Intl.NumberFormat(intl, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(num / 1_000);
    return `${formatted}K ₫`;
  }
  return formatCurrency(num);
}

export function formatNumber(value, locale = adminLocaleStore.getSnapshot()) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return new Intl.NumberFormat(intlLocaleFor(locale)).format(num);
}

export function formatDuration(minutes, locale = adminLocaleStore.getSnapshot()) {
  const mins = Number(minutes);
  const hourUnit = locale === 'vi' ? 'g' : 'h';
  const minUnit = locale === 'vi' ? 'p' : 'm';
  if (!Number.isFinite(mins) || mins <= 0) return `0${minUnit}`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  if (h === 0) return `${m}${minUnit}`;
  if (m === 0) return `${h}${hourUnit}`;
  return `${h}${hourUnit} ${m}${minUnit}`;
}

export function calculateEndTime(startTime, durationMinutes) {
  if (!startTime || typeof startTime !== 'string') return '';
  const match = startTime.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return '';
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  const duration = Number(durationMinutes);
  if (!Number.isFinite(duration) || duration <= 0) return '';
  const totalMinutes = hours * 60 + mins + duration;
  const endHours = Math.floor(totalMinutes / 60) % 24;
  const endMins = totalMinutes % 60;
  return `${String(endHours).padStart(2, '0')}:${String(endMins).padStart(2, '0')}`;
}

export function formatDate(isoDate, locale = adminLocaleStore.getSnapshot()) {
  if (!isoDate) return '—';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  if (locale === 'vi') {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(parsed);
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(parsed);
}

export function formatDateTime(value, locale = adminLocaleStore.getSnapshot()) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(parsed);
}

export function formatPercentDelta(delta) {
  const num = Number(delta);
  if (!Number.isFinite(num)) return '0.0%';
  const prefix = num > 0 ? '+' : '';
  return `${prefix}${num.toFixed(1)}%`;
}
