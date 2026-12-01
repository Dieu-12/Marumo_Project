import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateTicketPrice, PricingError, validatePricingRule } from '../src/services/ticketPricing.js';

const SHOWTIME = { id: '10', branchId: '1', formatId: 2, screeningTypeCode: 'REGULAR', startAt: '2026-12-01T12:00:00Z', baseTicketPrice: 70000 };
const STANDARD = { showtimeSeatId: '100', seatId: '1', code: 'A1', typeCode: 'STANDARD', unitCount: 1 };
const BASE = { id: 'base', basePrice: 70000, priority: 0 };

function price(options = {}) {
  return calculateTicketPrice({ showtime: SHOWTIME, seats: [STANDARD], ...options });
}

function errorCode(code) {
  return (error) => error instanceof PricingError && error.code === code;
}

function surcharge(type, value, extra = {}) {
  return { id: `seat-${type}`, seatTypeCode: type, adjustmentType: 'FIXED_AMOUNT', adjustmentValue: value, ...extra };
}

function couple(extra = {}) {
  return { ...STANDARD, typeCode: 'COUPLE', unitCount: 2, ...extra };
}

test('standard inherits the explicit showtime base without a frontend price', () => {
  const result = price({ seats: [{ ...STANDARD, price: 1, finalPrice: 1 }] });
  assert.equal(result.totalAmount, 70000);
  assert.deepEqual(result.items[0].pricing, { basePrice: 70000, screenFormatAdjustment: 0, seatAdjustment: 0, movieOrEventAdjustment: 0, discountAmount: 0, finalPrice: 70000 });
  assert.deepEqual(result.ruleReferences, [{ kind: 'SHOWTIME_BASE_PRICE', id: '10', code: null }]);
});

test('branch specificity outranks a global rule even when global priority is greater', () => {
  const result = price({ pricingRules: [{ ...BASE, priority: 100 }, { ...BASE, id: 'branch', branchId: '1', basePrice: 80000 }] });
  assert.equal(result.totalAmount, 80000);
  assert.ok(result.items[0].ruleIds.includes('branch'));
});

test('format, screening type, ticket type and weekday conditions match only their configured values', () => {
  const rules = [BASE, { ...BASE, id: 'scoped', formatId: 2, screeningTypeCode: 'REGULAR', ticketTypeId: 'ADULT', dayOfWeek: 2, basePrice: 81000 }];
  assert.equal(price({ pricingRules: rules, ticketTypeId: 'ADULT' }).totalAmount, 81000);
  assert.equal(price({ pricingRules: rules, ticketTypeId: 'CHILD' }).totalAmount, 70000);
});

test('same specificity uses priority and rejects a tied configuration', () => {
  assert.equal(price({ pricingRules: [BASE, { ...BASE, id: 'higher', basePrice: 80000, priority: 1 }] }).totalAmount, 80000);
  assert.throws(() => price({ pricingRules: [BASE, { ...BASE, id: 'tie', basePrice: 80000 }] }), errorCode('PRICING_RULE_CONFLICT'));
});

test('showtime weekday and time use Vietnam local time across the UTC date boundary', () => {
  const rules = [BASE, { ...BASE, id: 'wednesday', dayOfWeek: 3, startTime: '00:00', endTime: '02:00', basePrice: 90000 }];
  const result = price({ showtime: { ...SHOWTIME, startAt: '2026-12-01T18:00:00Z' }, pricingRules: rules });
  assert.equal(result.totalAmount, 90000);
});

test('clock windows are start-inclusive, end-exclusive and support overnight ranges', () => {
  const rules = [BASE, { ...BASE, id: 'evening', startTime: '19:00', endTime: '23:00', basePrice: 80000 }];
  assert.equal(price({ pricingRules: rules }).totalAmount, 80000);
  assert.equal(price({ showtime: { ...SHOWTIME, startAt: '2026-12-01T16:00:00Z' }, pricingRules: rules }).totalAmount, 70000);
  assert.equal(price({ pricingRules: [BASE, { ...BASE, id: 'overnight', startTime: '18:00', endTime: '06:00', basePrice: 85000 }] }).totalAmount, 85000);
});

test('effective calendar dates include the last local day and inactive rules are skipped', () => {
  const rule = { ...BASE, id: 'active', effectiveFrom: '2026-12-01', effectiveTo: '2026-12-01', basePrice: 80000, priority: 1 };
  assert.equal(price({ pricingRules: [BASE, rule] }).totalAmount, 80000);
  assert.equal(price({ pricingRules: [BASE, { ...rule, isActive: false }] }).totalAmount, 70000);
  assert.equal(price({ showtime: { ...SHOWTIME, startAt: '2026-12-02T12:00:00Z' }, pricingRules: [BASE, rule] }).totalAmount, 70000);
});

test('Early Release replaces the regular tariff without adding it', () => {
  const rules = [BASE, { ...BASE, id: 'early', screeningTypeCode: 'EARLY_RELEASE', basePrice: 90000 }];
  const result = price({ showtime: { ...SHOWTIME, screeningTypeCode: 'EARLY_RELEASE' }, pricingRules: rules });
  assert.equal(result.items[0].pricing.basePrice, 90000);
  assert.equal(result.totalAmount, 90000);
});

test('re-release metadata never discounts a regular screening', () => {
  const result = price({ showtime: { ...SHOWTIME, isRerelease: true, movie: { isRerelease: true } }, pricingRules: [BASE] });
  assert.equal(result.totalAmount, 70000);
});

test('Special Event uses its configured tariff without a business-code change', () => {
  const result = price({ showtime: { ...SHOWTIME, screeningTypeCode: 'SPECIAL_EVENT' }, pricingRules: [BASE, { ...BASE, id: 'event', screeningTypeCode: 'SPECIAL_EVENT', basePrice: 85000 }] });
  assert.equal(result.totalAmount, 85000);
});

test('replacement and additive overrides apply once and preserve an additive breakdown', () => {
  const result = price({ overrides: [
    { id: 'replacement', showtimeId: '10', adjustmentType: 'FIXED_OVERRIDE', adjustmentValue: 90000 },
    { id: 'addition', showtimeId: '10', adjustmentType: 'FIXED_ADD', adjustmentValue: -10000 },
    { id: 'unrelated', showtimeId: '11', adjustmentType: 'FIXED_ADD', adjustmentValue: 500000 },
  ] });
  assert.equal(result.items[0].pricing.basePrice, 90000);
  assert.equal(result.items[0].pricing.movieOrEventAdjustment, -10000);
  assert.equal(result.totalAmount, 80000);
});

test('percentage override modes use the replaced base exactly once', () => {
  assert.equal(price({ overrides: [{ adjustmentType: 'PERCENT_ADD', adjustmentValue: 10 }] }).totalAmount, 77000);
  assert.equal(price({ overrides: [{ adjustmentType: 'PERCENT_DISCOUNT', adjustmentValue: 10 }] }).totalAmount, 63000);
});

test('standard and VIP surcharges come from the matching policy', () => {
  assert.equal(price({ surchargeRules: [surcharge('STANDARD', 2000)] }).totalAmount, 72000);
  const result = price({ seats: [{ ...STANDARD, typeCode: 'PREMIUM' }], surchargeRules: [surcharge('VIP', 10000)] });
  assert.equal(result.totalAmount, 80000);
  assert.equal(result.items[0].pricing.seatAdjustment, 10000);
});

test('seat policies match branch and format dimensions and record their rule references', () => {
  const result = price({ seats: [{ ...STANDARD, typeCode: 'VIP' }], surchargeRules: [surcharge('VIP', 10000), surcharge('VIP', 20000, { id: 'branch-vip', branchId: '1', formatId: 2 })] });
  assert.equal(result.totalAmount, 90000);
  assert.ok(result.ruleReferences.some((rule) => rule.kind === 'SEAT_ADJUSTMENT' && rule.id === 'branch-vip'));
});

test('included seat adjustment does not add the VIP charge twice', () => {
  const result = price({ pricingRules: [{ ...BASE, basePrice: 80000, includesSeatAdjustment: true }], seats: [{ ...STANDARD, typeCode: 'VIP' }], surchargeRules: [surcharge('VIP', 10000)] });
  assert.equal(result.totalAmount, 80000);
  assert.equal(result.items[0].pricing.seatAdjustment, 0);
});

test('one inventory record representing a couple pair produces one pair-total item', () => {
  const result = price({ seats: [couple()], surchargeRules: [surcharge('COUPLE', 110000, { adjustmentType: 'OVERRIDE', pairPricingMode: 'PAIR_TOTAL' })] });
  assert.equal(result.items.length, 1);
  assert.deepEqual(result.items[0].seatIds, ['100']);
  assert.equal(result.totalAmount, 110000);
});

test('two physical positions in one couple group produce one booking price item', () => {
  const result = price({ seats: [couple({ unitCount: 1, pairGroupId: 'pair' }), couple({ showtimeSeatId: '101', seatId: '2', unitCount: 1, pairGroupId: 'pair' })], surchargeRules: [surcharge('COUPLE', 110000, { adjustmentType: 'OVERRIDE', pairPricingMode: 'PAIR_TOTAL' })] });
  assert.equal(result.items.length, 1);
  assert.deepEqual(result.items[0].seatIds, ['100', '101']);
  assert.equal(result.totalAmount, 110000);
});

test('a half couple selection is rejected and per-person pair pricing multiplies only once', () => {
  assert.throws(() => price({ seats: [couple({ unitCount: 1, pairGroupId: 'pair' })] }), errorCode('COUPLE_REQUIRES_PAIR'));
  const result = price({ seats: [couple()], surchargeRules: [surcharge('COUPLE', 55000, { adjustmentType: 'OVERRIDE', pairPricingMode: 'PER_PERSON' })] });
  assert.equal(result.totalAmount, 110000);
});

test('wheelchair and companion use independent configured prices including explicit zero', () => {
  const result = price({ seats: [{ ...STANDARD, typeCode: 'WHEELCHAIR' }, { ...STANDARD, showtimeSeatId: '101', seatId: '2', typeCode: 'ACCESSIBLE_COMPANION' }], surchargeRules: [surcharge('WHEELCHAIR_SPACE', 0, { adjustmentType: 'OVERRIDE' }), surcharge('ACCESSIBLE_COMPANION', 50000, { adjustmentType: 'OVERRIDE' })] });
  assert.equal(result.totalAmount, 50000);
  assert.deepEqual(result.items.map((item) => item.pricing.finalPrice), [0, 50000]);
});

test('nonstandard positions without a configured pricing policy fail closed', () => {
  for (const typeCode of ['VIP', 'WHEELCHAIR_SPACE', 'ACCESSIBLE_COMPANION', 'COUPLE']) {
    assert.throws(() => price({ seats: [{ ...STANDARD, typeCode, unitCount: typeCode === 'COUPLE' ? 2 : 1 }] }), errorCode('SEAT_PRICING_RULE_NOT_FOUND'));
  }
});

test('a configured accessible relationship must be included in selection', () => {
  const companion = { ...STANDARD, typeCode: 'ACCESSIBLE_COMPANION', requiredSeatId: '2' };
  assert.throws(() => price({ seats: [companion], surchargeRules: [surcharge('ACCESSIBLE_COMPANION', 0)] }), errorCode('ACCESSIBLE_COMPANION_REQUIRED'));
});

test('promotion eligibility is configurable for Early Release', () => {
  const options = { showtime: { ...SHOWTIME, screeningTypeCode: 'EARLY_RELEASE' }, promotion: { id: 'promo', discountType: 'PERCENT', discountValue: 10, screeningTypeCodes: ['REGULAR'] } };
  const excluded = price(options);
  assert.equal(excluded.totalAmount, 70000);
  assert.deepEqual(excluded.promotion, { applied: false, reason: 'NOT_APPLICABLE' });
  assert.equal(price({ ...options, promotion: { ...options.promotion, screeningTypeCodes: ['EARLY_RELEASE'] } }).totalAmount, 63000);
});

test('fixed promotion honors seat eligibility, cap and exact item allocation', () => {
  const seats = [STANDARD, { ...STANDARD, showtimeSeatId: '101', seatId: '2', typeCode: 'VIP' }];
  const result = price({ seats, surchargeRules: [surcharge('VIP', 10000)], promotion: { id: 'promo', discountType: 'AMOUNT', discountValue: 20000, maxDiscountAmount: 10000, seatTypeCodes: ['VIP'] } });
  assert.equal(result.totalAmount, 140000);
  assert.deepEqual(result.items.map((item) => item.pricing.discountAmount), [0, 10000]);
  assert.equal(result.items.reduce((total, item) => total + item.pricing.finalPrice, 0), result.totalAmount);
});

test('decimal and percent rounding are half-up and allocation preserves total discount', () => {
  const result = price({ showtime: { ...SHOWTIME, baseTicketPrice: '0.105' }, seats: [STANDARD, { ...STANDARD, showtimeSeatId: '101' }], promotion: { discountType: 'PERCENT', discountValue: 50 } });
  assert.equal(result.totalBeforeDiscount, 0.22);
  assert.equal(result.totalDiscount, 0.11);
  assert.equal(result.totalAmount, 0.11);
  assert.equal(result.items.reduce((total, item) => total + Math.round(item.pricing.discountAmount * 100), 0), 11);
});

test('negative prices, out of range percentages, invalid windows and invalid pair modes are rejected', () => {
  assert.throws(() => price({ pricingRules: [{ ...BASE, basePrice: -1 }] }), errorCode('INVALID_AMOUNT'));
  assert.throws(() => price({ overrides: [{ adjustmentType: 'PERCENT_ADD', adjustmentValue: 101 }] }), errorCode('INVALID_PERCENTAGE'));
  assert.throws(() => validatePricingRule({ ...BASE, effectiveFrom: '2026-12-02', effectiveTo: '2026-12-01' }), errorCode('INVALID_RULE'));
  assert.throws(() => validatePricingRule({ ...BASE, startTime: '25:00' }), errorCode('INVALID_RULE'));
  assert.throws(() => validatePricingRule(surcharge('VIP', 0, { pairPricingMode: 'PAIR_TOTAL' }), 'surcharge'), errorCode('INVALID_RULE'));
  assert.throws(() => price({ overrides: [{ adjustmentType: 'FIXED_ADD', adjustmentValue: -80000 }] }), errorCode('INVALID_PRICE'));
});

test('identical input prices deterministically without mutating rules or seats', () => {
  const input = { showtime: { ...SHOWTIME }, seats: [{ ...STANDARD }], pricingRules: [{ ...BASE }], surchargeRules: [], overrides: [] };
  const before = structuredClone(input);
  const first = calculateTicketPrice(input);
  const second = calculateTicketPrice(input);
  assert.deepEqual(first, second);
  assert.deepEqual(input, before);
});

test('missing base configuration and repeated seats are rejected', () => {
  assert.throws(() => price({ showtime: { ...SHOWTIME, baseTicketPrice: null } }), errorCode('PRICING_RULE_NOT_FOUND'));
  assert.throws(() => price({ seats: [STANDARD, STANDARD] }), errorCode('DUPLICATE_SEAT'));
});

test('an explicit replacement can price without an ambiguous or missing base tariff', () => {
  const result = price({ showtime: { ...SHOWTIME, baseTicketPrice: null }, pricingRules: [BASE, { ...BASE, id: 'tie' }], overrides: [{ id: 'replace', adjustmentType: 'FIXED_OVERRIDE', adjustmentValue: 90000 }] });
  assert.equal(result.totalAmount, 90000);
});

test('replacement base inclusion determines whether seat adjustments are included', () => {
  const result = price({ pricingRules: [{ ...BASE, includesSeatAdjustment: true }], seats: [{ ...STANDARD, typeCode: 'VIP' }], surchargeRules: [surcharge('VIP', 10000)], overrides: [{ adjustmentType: 'FIXED_OVERRIDE', adjustmentValue: 90000 }] });
  assert.equal(result.totalAmount, 100000);
});
