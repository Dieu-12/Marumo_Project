import { HttpError } from './validation.js';
import { objectFields } from './catalogValidation.js';
import { MAX_BIGINT_ID } from '../constants/ids.js';

export const PROMOTION_STATUSES = ['ACTIVE', 'SCHEDULED', 'EXPIRED', 'INACTIVE'];
export const PROMOTION_DISCOUNT_TYPES = ['PERCENT', 'AMOUNT'];

const PROMO_CODE_PATTERN = /^[A-Z0-9_-]{1,40}$/;
const DECIMAL_PATTERN = /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/;
const INTEGER_PATTERN = /^(0|[1-9][0-9]*)$/;
const ISO_OFFSET_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const AMOUNT_LIMIT = 999999999999n;
const USES_LIMIT = 2147483647;
const PROMOTION_CREATE_REQUIRED = ['promoCode', 'title', 'discountType', 'discountValue'];
const PROMOTION_OPTIONAL_FIELDS = ['description', 'imageUrl', 'branchId', 'maxDiscountAmount', 'minOrderAmount', 'maxUses', 'maxUsesPerUser', 'startsAt', 'expiresAt', 'isActive'];

function invalid(message) {
  return new HttpError(400, 'INVALID_INPUT', message);
}

function canonicalDecimal(raw) {
  const [whole, fraction] = raw.split('.');
  if (fraction === undefined) return whole;
  const trimmed = fraction.replace(/0+$/, '');
  return trimmed ? `${whole}.${trimmed}` : whole;
}

function decimalScale100(canonical) {
  const [whole, fraction = ''] = canonical.split('.');
  return BigInt(whole) * 100n + BigInt(`${fraction}00`.slice(0, 2));
}

export function parsePromotionId(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value) > MAX_BIGINT_ID) {
    throw invalid('Promotion ID must be a positive decimal BIGINT string.');
  }
  return value;
}

function promoCodeField(value) {
  if (typeof value !== 'string') throw invalid('promoCode is required.');
  const code = value.trim().toUpperCase();
  if (!PROMO_CODE_PATTERN.test(code)) throw invalid('promoCode must contain 1 to 40 characters of A-Z, 0-9, underscore or hyphen.');
  return code;
}

function textField(value, key, max) {
  if (typeof value !== 'string') throw invalid(`${key} must be text.`);
  const parsed = value.trim();
  if (parsed.length > max) throw invalid(`${key} must contain at most ${max} characters.`);
  return parsed === '' ? null : parsed;
}

function optionalTextField(value, key, max) {
  if (value === null || value === undefined) return null;
  return textField(value, key, max);
}

function requiredTextField(value, key, max) {
  const parsed = textField(value, key, max);
  if (parsed === null) throw invalid(`${key} must contain 1 to ${max} characters after trimming.`);
  return parsed;
}

function amountField(value, key) {
  const raw = typeof value === 'number' ? String(value) : value;
  if (typeof raw !== 'string' || !DECIMAL_PATTERN.test(raw)) throw invalid(`${key} must be a positive number up to 10^12 with at most two decimals.`);
  const canonical = canonicalDecimal(raw);
  const scaled = decimalScale100(canonical);
  if (scaled <= 0n) throw invalid(`${key} must be greater than 0.`);
  if (scaled > AMOUNT_LIMIT * 100n) throw invalid(`${key} must stay below 10^12.`);
  return canonical;
}

function optionalAmountField(value, key) {
  if (value === null || value === undefined) return null;
  return amountField(value, key);
}

function integerField(value, key) {
  const raw = typeof value === 'number' ? String(value) : value;
  if (typeof raw !== 'string' || !INTEGER_PATTERN.test(raw)) throw invalid(`${key} must be an integer.`);
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) throw invalid(`${key} is out of range.`);
  return parsed;
}

function optionalUsesField(value, key) {
  if (value === null || value === undefined) return null;
  const parsed = integerField(value, key);
  if (parsed < 1 || parsed > USES_LIMIT) throw invalid(`${key} must be an integer from 1 to 2147483647.`);
  return parsed;
}

function orderAmountField(value, key) {
  if (value === null || value === undefined) return '0';
  const parsed = integerField(value, key);
  if (parsed < 0 || parsed > Number(AMOUNT_LIMIT)) throw invalid(`${key} must be an integer from 0 to 999999999999.`);
  return String(parsed);
}

function branchIdField(value) {
  if (value === null || value === undefined) return null;
  return parsePromotionId(value);
}

export function businessTimeField(value, key) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !ISO_OFFSET_PATTERN.test(value)) throw invalid(`${key} must be an ISO 8601 timestamp with an explicit UTC offset.`);
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw invalid(`${key} is not a real timestamp.`);
  const wall = new Date(parsed.getTime() + 7 * 60 * 60 * 1000).toISOString();
  return wall.slice(0, 19);
}

export function assertPromotionWindow(startsAt, expiresAt) {
  if (startsAt !== null && expiresAt !== null && expiresAt <= startsAt) throw invalid('expiresAt must be after startsAt.');
}

export function assertPromotionPercent(discountType, discountValue) {
  if (discountType === 'PERCENT' && decimalScale100(discountValue) > 10000n) {
    throw invalid('discountValue must not exceed 100 for PERCENT.');
  }
}

export function parseAdminPromotionQuery(query) {
  objectFields(query, ['limit', 'after', 'status', 'branchId', 'q']);
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  if (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(query.limit))) {
    throw invalid('limit must be an integer from 1 to 100.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('limit must be an integer from 1 to 100.');
  const result = { limit };
  if (query.after !== undefined) result.after = parsePromotionId(query.after);
  if (query.status !== undefined) {
    if (!PROMOTION_STATUSES.includes(query.status)) throw invalid('status is invalid.');
    result.status = query.status;
  }
  if (query.branchId !== undefined) result.branchId = parsePromotionId(query.branchId);
  if (query.q !== undefined) {
    if (typeof query.q !== 'string' || query.q.trim().length < 1 || query.q.trim().length > 120) {
      throw invalid('q must contain 1 to 120 characters after trimming.');
    }
    result.q = query.q.trim();
  }
  return result;
}

export function parsePublicPromotionQuery(query) {
  objectFields(query, ['limit', 'after']);
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  if (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(query.limit))) {
    throw invalid('limit must be an integer from 1 to 100.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('limit must be an integer from 1 to 100.');
  const result = { limit };
  if (query.after !== undefined) result.after = parsePromotionId(query.after);
  return result;
}

function parsePromotionFields(body) {
  const fields = {};
  if ('title' in body) fields.title = requiredTextField(body.title, 'title', 150);
  if ('description' in body) fields.description = optionalTextField(body.description, 'description', 1000);
  if ('imageUrl' in body) fields.imageUrl = optionalTextField(body.imageUrl, 'imageUrl', 500);
  if ('discountType' in body) {
    if (!PROMOTION_DISCOUNT_TYPES.includes(body.discountType)) throw invalid('discountType must be PERCENT or AMOUNT.');
    fields.discountType = body.discountType;
  }
  if ('discountValue' in body) fields.discountValue = amountField(body.discountValue, 'discountValue');
  if ('maxDiscountAmount' in body) fields.maxDiscountAmount = optionalAmountField(body.maxDiscountAmount, 'maxDiscountAmount');
  if ('minOrderAmount' in body) fields.minOrderAmount = orderAmountField(body.minOrderAmount, 'minOrderAmount');
  if ('maxUses' in body) fields.maxUses = optionalUsesField(body.maxUses, 'maxUses');
  if ('maxUsesPerUser' in body) fields.maxUsesPerUser = optionalUsesField(body.maxUsesPerUser, 'maxUsesPerUser');
  if ('startsAt' in body) fields.startsAt = businessTimeField(body.startsAt, 'startsAt');
  if ('expiresAt' in body) fields.expiresAt = businessTimeField(body.expiresAt, 'expiresAt');
  if ('isActive' in body) {
    if (typeof body.isActive !== 'boolean') throw invalid('isActive must be a boolean.');
    fields.isActive = body.isActive;
  }
  if ('branchId' in body) fields.branchId = branchIdField(body.branchId);
  return fields;
}

export function parsePromotionCreate(body) {
  objectFields(body, [...PROMOTION_CREATE_REQUIRED, ...PROMOTION_OPTIONAL_FIELDS]);
  const missing = PROMOTION_CREATE_REQUIRED.filter((key) => !Object.hasOwn(body, key));
  if (missing.length) throw invalid('promoCode, title, discountType and discountValue are required.');
  const input = { promoCode: promoCodeField(body.promoCode), ...parsePromotionFields(body) };
  if (input.discountType === 'PERCENT' && decimalScale100(input.discountValue) > 10000n) {
    throw invalid('discountValue must not exceed 100 for PERCENT.');
  }
  assertPromotionWindow(input.startsAt ?? null, input.expiresAt ?? null);
  if (!('isActive' in input)) input.isActive = true;
  if (!('minOrderAmount' in input)) input.minOrderAmount = '0';
  if (!('branchId' in input)) input.branchId = null;
  return input;
}

export function parsePromotionUpdate(body) {
  const keys = objectFields(body, ['title', 'discountType', 'discountValue', ...PROMOTION_OPTIONAL_FIELDS]);
  if (keys.length === 0) throw invalid('At least one promotion field is required.');
  const fields = parsePromotionFields(body);
  assertPromotionWindow(fields.startsAt ?? null, fields.expiresAt ?? null);
  return fields;
}
