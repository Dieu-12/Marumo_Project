import { translate } from '../i18n/translations.js';
import { adminLocaleStore } from './adminLocaleStore.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateCinemaForm(values, locale = adminLocaleStore.getSnapshot()) {
  const errors = {};
  if (!values.name?.trim()) errors.name = translate('validator.cinemaName', {}, locale);
  if (!values.city?.trim()) errors.city = translate('validator.city', {}, locale);
  if (!values.address?.trim()) errors.address = translate('validator.address', {}, locale);
  if (!values.phone?.trim()) errors.phone = translate('validator.phone', {}, locale);

  const screens = Number(values.screens);
  if (!Number.isInteger(screens) || screens < 1 || screens > 40) {
    errors.screens = translate('validator.screens', {}, locale);
  }

  const seats = Number(values.totalSeats);
  if (!Number.isInteger(seats) || seats < 40 || seats > 10000) {
    errors.totalSeats = translate('validator.totalSeats', {}, locale);
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateMovieForm(values, locale = adminLocaleStore.getSnapshot()) {
  const errors = {};
  if (!values.title?.trim()) errors.title = translate('validator.movieTitle', {}, locale);
  if (!values.genre?.trim()) errors.genre = translate('validator.genre', {}, locale);

  const duration = Number(values.durationMinutes);
  if (!Number.isInteger(duration) || duration < 30 || duration > 360) {
    errors.durationMinutes = translate('validator.duration', {}, locale);
  }

  if (!values.releaseDate?.trim()) errors.releaseDate = translate('validator.releaseDate', {}, locale);
  if (!values.ageRating?.trim()) errors.ageRating = translate('validator.ageRating', {}, locale);
  if (!values.director?.trim()) errors.director = translate('validator.director', {}, locale);

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateShowtimeForm(values, locale = adminLocaleStore.getSnapshot()) {
  const errors = {};
  if (!values.movieId) errors.movieId = translate('validator.movieSelect', {}, locale);
  if (!values.cinemaId) errors.cinemaId = translate('validator.cinemaSelect', {}, locale);
  if (!values.room?.trim()) errors.room = translate('validator.roomRequired', {}, locale);
  if (!values.date?.trim()) errors.date = translate('validator.dateRequired', {}, locale);
  if (!values.startTime?.trim()) errors.startTime = translate('validator.startTimeRequired', {}, locale);

  const price = Number(values.ticketPrice);
  if (!Number.isFinite(price) || price <= 0 || price > 250) {
    errors.ticketPrice = translate('validator.ticketPrice', {}, locale);
  }

  const capacity = Number(values.capacity);
  if (!Number.isInteger(capacity) || capacity < 20 || capacity > 600) {
    errors.capacity = translate('validator.capacity', {}, locale);
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateManagerForm(values, locale = adminLocaleStore.getSnapshot()) {
  const errors = {};
  if (!values.name?.trim()) errors.name = translate('validator.fullName', {}, locale);
  if (!values.email?.trim()) {
    errors.email = translate('validator.workEmail', {}, locale);
  } else if (!EMAIL_RE.test(values.email.trim())) {
    errors.email = translate('validator.validEmail', {}, locale);
  }
  if (!values.phone?.trim()) errors.phone = translate('validator.phone', {}, locale);
  if (!values.role?.trim()) errors.role = translate('validator.roleRequired', {}, locale);
  if (!values.cinemaId) errors.cinemaId = translate('validator.assignedBranch', {}, locale);

  return { valid: Object.keys(errors).length === 0, errors };
}
