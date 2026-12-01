const MONEY_LIMIT = 999999999999;
const DIMENSIONS = ['branchId', 'formatId', 'screeningTypeCode', 'ticketTypeId'];
const SEAT_ALIASES = { PREMIUM: 'VIP', WHEELCHAIR: 'WHEELCHAIR_SPACE', SWEETBOX: 'COUPLE' };
const ADJUSTMENT_TYPES = new Set(['FIXED_AMOUNT', 'FIXED_ADD', 'ADD_ADJUSTMENT', 'PERCENTAGE', 'PERCENT_ADD', 'PERCENT_DISCOUNT', 'OVERRIDE', 'FIXED_OVERRIDE', 'REPLACE_BASE_PRICE']);
const REPLACEMENT_TYPES = new Set(['OVERRIDE', 'FIXED_OVERRIDE', 'REPLACE_BASE_PRICE']);

export class PricingError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'PricingError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details) {
  throw new PricingError(code, message, details);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function scaledDecimal(value, { signed = false, code = 'INVALID_AMOUNT' } = {}) {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string' || !(signed ? /^-?\d+(?:\.\d+)?$/ : /^\d+(?:\.\d+)?$/).test(text)) {
    fail(code, 'Amount must be a valid decimal.');
  }
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.');
  let result = BigInt(whole) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'));
  if (Number(fraction[2] ?? 0) >= 5) result += 1n;
  if (result > BigInt(MONEY_LIMIT)) fail(code, 'Amount is outside the supported range.');
  return Number(negative ? -result : result);
}

function percentage(value) {
  const result = scaledDecimal(value, { code: 'INVALID_PERCENTAGE' });
  if (result > 10000) fail('INVALID_PERCENTAGE', 'Percentage must be between 0 and 100.');
  return result;
}

function percentOf(amount, rate) {
  return Number((BigInt(amount) * BigInt(rate) + 5000n) / 10000n);
}

function sum(values) {
  const result = values.reduce((total, value) => total + value, 0);
  if (!Number.isSafeInteger(result)) fail('INVALID_AMOUNT', 'Price total is outside the supported range.');
  return result;
}

function sameValue(left, right) {
  return left !== undefined && left !== null && right !== undefined && right !== null && String(left) === String(right);
}

function seatType(value) {
  const type = String(value).toUpperCase();
  return SEAT_ALIASES[type] ?? type;
}

function ruleId(rule) {
  const id = rule.id ?? rule.ruleId ?? rule.priceRuleId ?? rule.ruleCode ?? rule.code;
  return id === undefined || id === null ? null : String(id);
}

function ruleReference(rule, kind) {
  return { kind, id: ruleId(rule), code: rule.ruleCode ?? rule.code ?? null, version: rule.updatedAt ?? rule.version ?? null, configuration: Object.fromEntries(Object.entries(rule).filter(([key]) => !['reason', 'ruleName', 'createdAt', 'updatedByUserId'].includes(key))) };
}

function parseDate(value, label) {
  if (!(value instanceof Date) && typeof value !== 'string') fail('INVALID_DATE', `${label} must be a valid date.`);
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) fail('INVALID_DATE', `${label} must be a valid date.`);
  return date;
}

function businessTime(value) {
  const date = parseDate(value, 'showtime.startAt');
  const local = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return { date, dateStamp: local.toISOString().slice(0, 10), dayOfWeek: local.getUTCDay(), minutes: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

function timeMinutes(value, label) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) fail('INVALID_RULE', `${label} must use HH:mm format.`);
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

function dateBoundary(value, label) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = parseDate(`${value}T00:00:00Z`, label);
    if (date.toISOString().slice(0, 10) !== value) fail('INVALID_DATE', `${label} must be a valid calendar date.`);
    return { day: value, instant: null };
  }
  return { day: null, instant: parseDate(value, label) };
}

function isActive(rule, context) {
  if (rule.isActive === false || rule.isActive === 0) return false;
  const from = dateBoundary(rule.effectiveFrom ?? rule.startsAt, 'effectiveFrom');
  const to = dateBoundary(rule.effectiveTo ?? rule.expiresAt, 'effectiveTo');
  if (from?.day && context.dateStamp < from.day) return false;
  if (to?.day && context.dateStamp > to.day) return false;
  if (from?.instant && context.date < from.instant) return false;
  if (to?.instant && context.date >= to.instant) return false;
  return true;
}

function configured(value) {
  return value !== undefined && value !== null && value !== '';
}

function dimensionValue(rule, dimension) {
  if (dimension === 'formatId') return rule.formatId ?? rule.screenFormatId ?? rule.screenTypeId;
  if (dimension === 'screeningTypeCode') return rule.screeningTypeCode ?? rule.screeningType;
  return rule[dimension];
}

function ruleMatches(rule, context) {
  if (!isActive(rule, context)) return false;
  for (const dimension of DIMENSIONS) {
    const value = dimensionValue(rule, dimension);
    if (configured(value) && !sameValue(value, context[dimension])) return false;
  }
  if (configured(rule.dayOfWeek) && Number(rule.dayOfWeek) !== context.dayOfWeek) return false;
  const start = timeMinutes(rule.startTime, 'startTime');
  const end = timeMinutes(rule.endTime, 'endTime');
  if (start === null && end === null) return true;
  if (start === null) return context.minutes < end;
  if (end === null) return context.minutes >= start;
  return start < end ? context.minutes >= start && context.minutes < end : context.minutes >= start || context.minutes < end;
}

function rank(rule) {
  return [
    ...DIMENSIONS.map((dimension) => Number(configured(dimensionValue(rule, dimension)))),
    Number(configured(rule.dayOfWeek)),
    Number(configured(rule.startTime) || configured(rule.endTime)),
    Number(rule.priority ?? 0),
  ];
}

function compareRank(left, right) {
  const a = rank(left);
  const b = rank(right);
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return b[index] - a[index];
  }
  return 0;
}

function chooseRule(rules, context, kind) {
  const matching = rules.filter((rule) => ruleMatches(rule, context)).sort(compareRank);
  if (matching.length > 1 && compareRank(matching[0], matching[1]) === 0) {
    fail('PRICING_RULE_CONFLICT', `Multiple ${kind} rules match with the same specificity and priority.`, { ruleIds: matching.filter((rule) => compareRank(rule, matching[0]) === 0).map(ruleId) });
  }
  return matching[0] ?? null;
}

function adjustmentType(rule) {
  return String(rule.adjustmentType ?? rule.overrideMode ?? rule.type ?? '').toUpperCase();
}

function adjustmentValue(rule) {
  return rule.adjustmentValue ?? rule.amount ?? rule.value;
}

function adjustment(rule, base, signed = false) {
  const type = adjustmentType(rule);
  const value = adjustmentValue(rule);
  if (type === 'PERCENTAGE' || type === 'PERCENT_ADD') return percentOf(base, percentage(value));
  if (type === 'PERCENT_DISCOUNT') return -percentOf(base, percentage(value));
  if (REPLACEMENT_TYPES.has(type)) return scaledDecimal(value) - base;
  return scaledDecimal(value, { signed });
}

export function validatePricingRule(rule, kind = 'base') {
  if (!isObject(rule)) fail('INVALID_RULE', `${kind} rule must be an object.`);
  if (configured(rule.priority) && (!Number.isInteger(Number(rule.priority)) || Number(rule.priority) < 0)) fail('INVALID_RULE', 'priority must be a non-negative integer.');
  if (configured(rule.dayOfWeek) && (!Number.isInteger(Number(rule.dayOfWeek)) || Number(rule.dayOfWeek) < 0 || Number(rule.dayOfWeek) > 6)) fail('INVALID_RULE', 'dayOfWeek must be from 0 to 6.');
  const start = timeMinutes(rule.startTime, 'startTime');
  const end = timeMinutes(rule.endTime, 'endTime');
  if (start !== null && end !== null && start === end) fail('INVALID_RULE', 'startTime and endTime must differ.');
  const from = dateBoundary(rule.effectiveFrom ?? rule.startsAt, 'effectiveFrom');
  const to = dateBoundary(rule.effectiveTo ?? rule.expiresAt, 'effectiveTo');
  if (from && to && (from.day && to.day ? from.day > to.day : (from.instant ?? parseDate(`${from.day}T00:00:00+07:00`, 'effectiveFrom')) >= (to.instant ?? parseDate(`${to.day}T23:59:59+07:00`, 'effectiveTo')))) fail('INVALID_RULE', 'effectiveTo must not precede effectiveFrom.');
  if (kind === 'base' || kind === 'pricing') {
    scaledDecimal(rule.basePrice ?? rule.price);
    if (configured(rule.includesSeatAdjustment) && typeof rule.includesSeatAdjustment !== 'boolean') fail('INVALID_RULE', 'includesSeatAdjustment must be boolean.');
  } else {
    const type = adjustmentType(rule);
    if (!ADJUSTMENT_TYPES.has(type)) fail('INVALID_RULE', `Unsupported adjustment type: ${type}.`);
    if (type.startsWith('PERCENT') || type === 'PERCENTAGE') percentage(adjustmentValue(rule));
    else scaledDecimal(adjustmentValue(rule), { signed: kind === 'override' && ['FIXED_ADD', 'ADD_ADJUSTMENT'].includes(type) });
    if (configured(rule.pairPricingMode)) {
      if (seatType(rule.seatTypeCode ?? rule.seatType) !== 'COUPLE') fail('INVALID_RULE', 'pairPricingMode only applies to COUPLE.');
      if (!['PAIR_TOTAL', 'PER_PERSON'].includes(rule.pairPricingMode)) fail('INVALID_RULE', 'pairPricingMode must be PAIR_TOTAL or PER_PERSON.');
    }
  }
  return true;
}

function validatedRules(value, kind) {
  if (!Array.isArray(value)) fail('INVALID_RULE', `${kind} rules must be an array.`);
  value.forEach((rule) => validatePricingRule(rule, kind));
  return value;
}

function seatGroups(seats) {
  if (!Array.isArray(seats) || seats.length === 0) fail('INVALID_SEATS', 'At least one seat is required.');
  const ids = new Set();
  const groups = new Map();
  for (const seat of seats) {
    if (!isObject(seat)) fail('INVALID_SEAT', 'Each seat must be an object.');
    const id = seat.showtimeSeatId ?? seat.seatId ?? seat.id;
    if (!configured(id) || !configured(seat.typeCode)) fail('INVALID_SEAT', 'Each seat requires an ID and typeCode.');
    if (ids.has(String(id))) fail('DUPLICATE_SEAT', 'A seat cannot be selected twice.');
    ids.add(String(id));
    const type = seatType(seat.typeCode);
    const units = seat.unitCount === undefined ? 1 : Number(seat.unitCount);
    if (!Number.isInteger(units) || units < 1) fail('INVALID_SEAT', 'unitCount must be a positive integer.');
    const key = type === 'COUPLE' && configured(seat.pairGroupId) ? `pair:${seat.pairGroupId}` : `seat:${id}`;
    const group = groups.get(key) ?? { seats: [], type, pairGroupId: seat.pairGroupId ?? null };
    if (group.type !== type) fail('INVALID_SEAT', 'A pair cannot mix seat types.');
    group.seats.push({ ...seat, id: String(id), units });
    groups.set(key, group);
  }
  const result = [...groups.values()];
  for (const group of result) {
    group.people = sum(group.seats.map((seat) => seat.units));
    if (group.type === 'COUPLE' && group.people !== 2) fail('COUPLE_REQUIRES_PAIR', 'A couple selection must contain exactly two positions.', { seatIds: group.seats.map((seat) => seat.id) });
    for (const seat of group.seats) {
      if (configured(seat.requiredSeatId) && !seats.some((candidate) => sameValue(candidate.seatId, seat.requiredSeatId))) fail('ACCESSIBLE_COMPANION_REQUIRED', 'The required accessible position must be selected.');
    }
  }
  return result;
}

function eligibleForPromotion(promotion, showtime, group, context) {
  if (!isActive(promotion, context)) return false;
  if (configured(promotion.branchId) && !sameValue(promotion.branchId, showtime.branchId)) return false;
  const screeningTypes = promotion.screeningTypeCodes ?? promotion.screeningTypes ?? promotion.allowedScreeningTypes;
  if (screeningTypes && (!Array.isArray(screeningTypes) || !screeningTypes.includes(showtime.screeningTypeCode))) return false;
  if (promotion.allowEarlyRelease === false && showtime.screeningTypeCode === 'EARLY_RELEASE') return false;
  const seatTypes = promotion.seatTypeCodes ?? promotion.seatTypes ?? promotion.allowedSeatTypes;
  if (seatTypes && (!Array.isArray(seatTypes) || !seatTypes.map(seatType).includes(group.type))) return false;
  if (promotion.allowCouple === false && group.type === 'COUPLE') return false;
  return true;
}

function applyPromotion(items, promotion, showtime, context) {
  if (!promotion) return { items, totalDiscount: 0, result: null };
  if (!isObject(promotion)) fail('INVALID_PROMOTION', 'promotion must be an object.');
  const eligible = items.filter((item) => eligibleForPromotion(promotion, showtime, item.group, context));
  const eligibleTotal = sum(eligible.map((item) => item.amount));
  if (eligibleTotal === 0) return { items, totalDiscount: 0, result: { applied: false, reason: 'NOT_APPLICABLE' } };
  if (configured(promotion.minOrderAmount) && eligibleTotal < scaledDecimal(promotion.minOrderAmount)) return { items, totalDiscount: 0, result: { applied: false, reason: 'MIN_ORDER' } };
  const type = String(promotion.discountType ?? '').toUpperCase();
  const value = promotion.discountValue;
  let totalDiscount;
  if (type === 'PERCENT' || type === 'PERCENTAGE') totalDiscount = percentOf(eligibleTotal, percentage(value));
  else if (type === 'AMOUNT' || type === 'FIXED_AMOUNT') totalDiscount = scaledDecimal(value);
  else fail('INVALID_PROMOTION', 'Unsupported promotion discountType.');
  if (configured(promotion.maxDiscountAmount)) totalDiscount = Math.min(totalDiscount, scaledDecimal(promotion.maxDiscountAmount));
  totalDiscount = Math.min(eligibleTotal, totalDiscount);
  let prefix = 0n;
  let allocated = 0n;
  const allocations = new Map();
  const ordered = [...eligible].sort((left, right) => left.group.seats[0].id.localeCompare(right.group.seats[0].id));
  ordered.forEach((item) => {
    prefix += BigInt(item.amount);
    const next = BigInt(totalDiscount) * prefix / BigInt(eligibleTotal);
    allocations.set(item, Number(next - allocated));
    allocated = next;
  });
  items.forEach((item) => { item.discount = allocations.get(item) ?? 0; });
  return { items, totalDiscount, result: { applied: totalDiscount > 0, reason: totalDiscount > 0 ? null : 'NO_DISCOUNT' } };
}

export function calculateTicketPrice({ showtime, seats, pricingRules = [], surchargeRules = [], overrides = [], promotion = null, ticketTypeId = null } = {}) {
  if (!isObject(showtime) || !configured(showtime.id)) fail('INVALID_SHOWTIME', 'showtime.id is required.');
  const context = {
    ...businessTime(showtime.startAt),
    branchId: showtime.branchId,
    formatId: showtime.formatId ?? showtime.screenFormatId,
    screeningTypeCode: showtime.screeningTypeCode ?? 'REGULAR',
    ticketTypeId: ticketTypeId ?? showtime.ticketTypeId,
  };
  const baseRules = validatedRules(pricingRules, 'base');
  const applicableOverrides = validatedRules(overrides, 'override').filter((rule) => !configured(rule.showtimeId) || sameValue(rule.showtimeId, showtime.id));
  const replacement = chooseRule(applicableOverrides.filter((rule) => REPLACEMENT_TYPES.has(adjustmentType(rule))), context, 'replacement override');
  const addition = chooseRule(applicableOverrides.filter((rule) => !REPLACEMENT_TYPES.has(adjustmentType(rule))), context, 'additive override');
  const baseRule = replacement ? null : chooseRule(baseRules, context, 'base price');
  if (!baseRule && !replacement && !configured(showtime.baseTicketPrice)) fail('PRICING_RULE_NOT_FOUND', 'No configured base price matches this showtime.');
  const base = replacement ? scaledDecimal(adjustmentValue(replacement)) : scaledDecimal(baseRule ? baseRule.basePrice ?? baseRule.price : showtime.baseTicketPrice);
  const eventAdjustment = addition ? adjustment(addition, base, true) : 0;
  if (base + eventAdjustment < 0) fail('INVALID_PRICE', 'The adjusted base price cannot be negative.');
  const references = [
    ...(baseRule ? [ruleReference(baseRule, 'BASE_PRICE')] : replacement ? [] : [{ kind: 'SHOWTIME_BASE_PRICE', id: String(showtime.id), code: null }]),
    ...(replacement ? [ruleReference(replacement, 'REPLACE_BASE_PRICE')] : []),
    ...(addition ? [ruleReference(addition, 'ADD_ADJUSTMENT')] : []),
  ];
  const surcharges = validatedRules(surchargeRules, 'surcharge');
  const includesSeatAdjustment = (replacement ?? baseRule)?.includesSeatAdjustment === true;
  const items = seatGroups(seats).map((group) => {
    const rule = chooseRule(surcharges.filter((candidate) => seatType(candidate.seatTypeCode ?? candidate.seatType) === group.type), context, 'seat adjustment');
    if (!rule && group.type !== 'STANDARD' && !includesSeatAdjustment) fail('SEAT_PRICING_RULE_NOT_FOUND', 'No configured pricing policy matches this seat type.', { seatType: group.type });
    const multiplier = group.type === 'COUPLE' && rule?.pairPricingMode === 'PER_PERSON' ? group.people : 1;
    const seatAdjustment = rule && !includesSeatAdjustment ? adjustment(rule, base + eventAdjustment) * multiplier : 0;
    const baseTotal = base * multiplier;
    const eventTotal = eventAdjustment * multiplier;
    const amount = sum([baseTotal, eventTotal, seatAdjustment]);
    if (amount < 0 || amount > MONEY_LIMIT) fail('INVALID_PRICE', 'Calculated ticket price is outside the supported range.');
    const itemReferences = [...references, ...(rule ? [ruleReference(rule, 'SEAT_ADJUSTMENT')] : [])];
    return { group, base: baseTotal, event: eventTotal, seat: seatAdjustment, amount, discount: 0, references: itemReferences };
  });
  const totalBeforeDiscount = sum(items.map((item) => item.amount));
  const promoted = applyPromotion(items, promotion, context, context);
  const promotionReference = promotion && promoted.totalDiscount > 0 ? [ruleReference(promotion, 'PROMOTION')] : [];
  const allReferences = [...references, ...items.flatMap((item) => item.references.filter((reference) => reference.kind === 'SEAT_ADJUSTMENT')), ...promotionReference];
  const uniqueReferences = [...new Map(allReferences.map((reference) => [`${reference.kind}:${reference.id}:${reference.code}`, reference])).values()];
  return {
    currency: 'VND',
    items: promoted.items.map((item) => ({
      seatIds: item.group.seats.map((seat) => seat.id),
      seatType: item.group.seats[0].typeCode,
      pricing: { basePrice: item.base / 100, screenFormatAdjustment: 0, seatAdjustment: item.seat / 100, movieOrEventAdjustment: item.event / 100, discountAmount: item.discount / 100, finalPrice: (item.amount - item.discount) / 100 },
      ruleIds: [...item.references, ...promotionReference].map((reference) => reference.id).filter((id) => id !== null),
    })),
    totalBeforeDiscount: totalBeforeDiscount / 100,
    totalDiscount: promoted.totalDiscount / 100,
    totalAmount: (totalBeforeDiscount - promoted.totalDiscount) / 100,
    ruleReferences: uniqueReferences,
    promotion: promoted.result,
  };
}

