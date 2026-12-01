import { HttpError } from './validation.js';
import { objectFields } from './catalogValidation.js';
import { MAX_BIGINT_ID } from '../constants/ids.js';
import { MAX_BOOKING_SEATS } from '../constants/booking.js';

const SCREENING_TYPES = ['REGULAR', 'EARLY_RELEASE', 'SNEAK_SHOW', 'SPECIAL_EVENT'];
const COMMON_FIELDS = ['ruleName', 'branchId', 'formatId', 'screeningTypeCode', 'effectiveFrom', 'effectiveTo', 'priority', 'isActive'];
const BASE_FIELDS = [...COMMON_FIELDS, 'ticketTypeId', 'dayOfWeek', 'startTime', 'endTime', 'basePrice', 'currencyCode', 'includesSeatAdjustment'];
const SURCHARGE_FIELDS = [...COMMON_FIELDS, 'seatTypeCode', 'adjustmentType', 'adjustmentValue', 'pairPricingMode'];
const OVERRIDE_FIELDS = ['ruleCode', 'ruleName', 'overrideMode', 'amount', 'reason', 'priority', 'isActive'];

function invalid(message) {
  return new HttpError(400, 'INVALID_INPUT', message);
}

export function parsePricingId(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value) > MAX_BIGINT_ID) throw invalid('Pricing IDs must be positive decimal BIGINT strings.');
  return value;
}

function text(value, key, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw invalid(`${key} must contain 1 to ${max} characters.`);
  return value.trim();
}

function code(value, key, max) {
  const parsed = text(value, key, max).toUpperCase();
  if (!/^[A-Z0-9_][A-Z0-9_-]*$/.test(parsed)) throw invalid(`${key} must contain letters, digits, underscores or hyphens.`);
  return parsed;
}

function decimal(value, key, signed = false) {
  const raw = typeof value === 'number' ? String(value) : value;
  const pattern = signed ? /^-?(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$/ : /^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$/;
  if (typeof raw !== 'string' || !pattern.test(raw)) throw invalid(`${key} must be ${signed ? 'a' : 'a non-negative'} decimal with at most ten whole digits and two decimals.`);
  return Number(raw);
}

function integer(value, key, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw invalid(`${key} must be an integer from ${min} to ${max}.`);
  return value;
}

function date(value, key) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') throw invalid(`${key} must be an ISO calendar date.`);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw invalid(`${key} must be a real calendar date.`);
  return value;
}

function time(value, key) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw invalid(`${key} must use HH:mm.`);
  return value;
}

function boolean(value, key) {
  if (typeof value !== 'boolean') throw invalid(`${key} must be a boolean.`);
  return value;
}

export function assertPricingRule(input, kind) {
  if (input.effectiveTo !== null && input.effectiveTo < input.effectiveFrom) throw invalid('effectiveTo must not precede effectiveFrom.');
  if (kind === 'base') {
    if ((input.startTime === null) !== (input.endTime === null)) throw invalid('startTime and endTime must be set together.');
    if (input.startTime !== null && input.endTime <= input.startTime) throw invalid('endTime must be after startTime. Split overnight windows into separate rules.');
  } else {
    if (input.adjustmentType === 'PERCENTAGE' && input.adjustmentValue > 100) throw invalid('Percentage adjustment must be from 0 to 100.');
  }
}

export function parsePricingRule(body, kind, partial = false) {
  const keys = objectFields(body, kind === 'base' ? BASE_FIELDS : SURCHARGE_FIELDS);
  const required = kind === 'base' ? ['ruleName', 'basePrice', 'effectiveFrom'] : ['ruleName', 'seatTypeCode', 'adjustmentType', 'adjustmentValue', 'effectiveFrom'];
  if (!keys.length || (!partial && required.some(key => !keys.includes(key)))) throw invalid('Required pricing rule fields are missing.');
  const input = partial ? {} : {
    branchId: null, formatId: null, screeningTypeCode: null, effectiveTo: null, priority: 0, isActive: true,
    ...(kind === 'base' ? { ticketTypeId: null, dayOfWeek: null, startTime: null, endTime: null, currencyCode: 'VND', includesSeatAdjustment: false } : { pairPricingMode: null }),
  };
  for (const key of keys) {
    const value = body[key];
    if (key === 'ruleName') input[key] = text(value, key, 150);
    else if (key === 'branchId') input[key] = value === null ? null : parsePricingId(value);
    else if (key === 'formatId') input[key] = value === null ? null : integer(value, key, 1, 2147483647);
    else if (key === 'screeningTypeCode') {
      if (value !== null && !SCREENING_TYPES.includes(value)) throw invalid('screeningTypeCode is invalid.');
      input[key] = value;
    } else if (key === 'ticketTypeId') input[key] = value === null ? null : code(value, key, 30);
    else if (key === 'dayOfWeek') input[key] = value === null ? null : integer(value, key, 0, 6);
    else if (key === 'startTime' || key === 'endTime') input[key] = value === null ? null : time(value, key);
    else if (key === 'effectiveFrom') input[key] = date(value, key);
    else if (key === 'effectiveTo') input[key] = value === null ? null : date(value, key);
    else if (key === 'basePrice' || key === 'adjustmentValue') input[key] = decimal(value, key);
    else if (key === 'priority') input[key] = integer(value, key, 0, 32767);
    else if (key === 'isActive' || key === 'includesSeatAdjustment') input[key] = boolean(value, key);
    else if (key === 'currencyCode') {
      if (value !== 'VND') throw invalid('Only VND pricing is supported.');
      input[key] = value;
    } else if (key === 'seatTypeCode') input[key] = code(value, key, 30);
    else if (key === 'adjustmentType') {
      if (!['FIXED_AMOUNT', 'PERCENTAGE', 'OVERRIDE'].includes(value)) throw invalid('adjustmentType is invalid.');
      input[key] = value;
    } else if (key === 'pairPricingMode') {
      if (value !== null && !['PAIR_TOTAL', 'PER_PERSON'].includes(value)) throw invalid('pairPricingMode is invalid.');
      input[key] = value;
    }
  }
  if (!partial) assertPricingRule(input, kind);
  return input;
}

export function parsePricingQuery(query) {
  objectFields(query, ['limit', 'after', 'branchId', 'isActive']);
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  if (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9]\d{0,2}$/.test(query.limit))) throw invalid('limit must be from 1 to 100.');
  if (limit < 1 || limit > 100) throw invalid('limit must be from 1 to 100.');
  const result = { limit, after: query.after === undefined ? null : parsePricingId(query.after), branchId: query.branchId === undefined ? null : parsePricingId(query.branchId) };
  if (query.isActive !== undefined) {
    if (!['true', 'false'].includes(query.isActive)) throw invalid('isActive must be true or false.');
    result.isActive = query.isActive === 'true';
  } else result.isActive = null;
  return result;
}

export function parsePricingOverride(body, partial = false) {
  const keys = objectFields(body, OVERRIDE_FIELDS);
  if (!keys.length || (!partial && ['ruleCode', 'ruleName', 'overrideMode', 'amount', 'reason'].some(key => !keys.includes(key)))) throw invalid('Required override fields are missing.');
  const input = partial ? {} : { priority: 0, isActive: true };
  for (const key of keys) {
    if (key === 'ruleCode') input[key] = code(body[key], key, 40);
    else if (key === 'ruleName') input[key] = text(body[key], key, 150);
    else if (key === 'reason') input[key] = text(body[key], key, 1000);
    else if (key === 'overrideMode') {
      if (!['REPLACE_BASE_PRICE', 'ADD_ADJUSTMENT'].includes(body[key])) throw invalid('overrideMode must be REPLACE_BASE_PRICE or ADD_ADJUSTMENT.');
      input[key] = body[key];
    } else if (key === 'amount') input[key] = decimal(body[key], key, true);
    else if (key === 'priority') input[key] = integer(body[key], key, 0, 32767);
    else if (key === 'isActive') input[key] = boolean(body[key], key);
  }
  if (input.overrideMode === 'REPLACE_BASE_PRICE' && input.amount < 0) throw invalid('Replacement base price must not be negative.');
  return input;
}

export function parsePricingPreview(body) {
  objectFields(body, ['showtimeId', 'seatIds', 'ticketTypeId']);
  const showtimeId = parsePricingId(body.showtimeId);
  if (!Array.isArray(body.seatIds) || !body.seatIds.length || body.seatIds.length > MAX_BOOKING_SEATS) throw invalid(`seatIds must contain 1 to ${MAX_BOOKING_SEATS} showtime seat IDs.`);
  const seatIds = body.seatIds.map(parsePricingId);
  if (new Set(seatIds).size !== seatIds.length) throw invalid('seatIds must be unique.');
  return { showtimeId, seatIds, ticketTypeId: body.ticketTypeId == null ? null : code(body.ticketTypeId, 'ticketTypeId', 30) };
}

export function parsePromotionPricingPolicy(body) {
  const keys = objectFields(body, ['allowedScreeningTypes', 'allowedSeatTypes']);
  if (!keys.length) throw invalid('At least one promotion pricing policy field is required.');
  const input = {};
  for (const key of keys) {
    const value = body[key];
    if (value === null) {
      input[key] = null;
      continue;
    }
    if (!Array.isArray(value) || value.length > 30 || new Set(value).size !== value.length) throw invalid(`${key} must be null or an array of unique codes.`);
    input[key] = value.map(item => code(item, key, 30));
    if (key === 'allowedScreeningTypes' && input[key].some(item => !SCREENING_TYPES.includes(item))) throw invalid('allowedScreeningTypes contains an invalid screening type.');
  }
  return input;
}
