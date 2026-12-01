import { createHash } from 'node:crypto';
import sql from 'mssql';
import { HttpError } from '../utils/validation.js';
import { calculateTicketPrice, PricingError } from '../services/ticketPricing.js';
import { bookableShowtimeSql } from './showtimeEligibility.js';

const DAY_MS = 7 * 60 * 60 * 1000;
const money = (value) => Math.round(value * 100) / 100;
const fail = (code, message) => new HttpError(409, code, message);

export function ticketQuoteToken(quote) {
  const { quoteToken, calculatedAt, ...price } = quote;
  return createHash('sha256').update(JSON.stringify(price)).digest('hex');
}

export async function readTicketPricingContext(run, showtimeId, at, { lock = false } = {}) {
  const locking = lock ? 'WITH (UPDLOCK, HOLDLOCK)' : '';
  const showtime = (await run().input('showtimeId', sql.BigInt, showtimeId)
    .input('at', sql.DateTime2, new Date(at)).query(`SELECT CONVERT(varchar(20), s.showtime_id) AS id,
      CONVERT(varchar(20), s.branch_id) AS branchId, CONVERT(varchar(20), s.auditorium_id) AS auditoriumId,
      mv.format_id AS formatId, s.screening_type_code AS screeningTypeCode, s.start_at AS startAt,
      s.base_ticket_price AS baseTicketPrice, CASE WHEN ${bookableShowtimeSql('@at')} THEN 1 ELSE 0 END AS bookable
    FROM dbo.showtimes s ${locking}
    JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
    JOIN dbo.movie_versions mv ON mv.movie_version_id = s.movie_version_id
    WHERE s.showtime_id = @showtimeId;`)).recordset[0];
  if (!showtime) throw new HttpError(404, 'SHOWTIME_NOT_FOUND', 'Showtime not found.');
  showtime.startAt = showtime.startAt.toISOString();
  showtime.baseTicketPrice = Number(showtime.baseTicketPrice);
  const seats = (await run().input('showtimeId', sql.BigInt, showtimeId).query(`SELECT
      CONVERT(varchar(20), ss.showtime_seat_id) AS showtimeSeatId, CONVERT(varchar(20), s.seat_id) AS seatId,
      s.seat_code AS code, t.type_code AS typeCode, t.seat_unit_count AS unitCount,
      s.pair_group_id AS pairGroupId, CONVERT(varchar(20), s.required_seat_id) AS requiredSeatId,
      CASE WHEN s.seat_status = 'ACTIVE' AND t.is_active = 1 AND EXISTS (
        SELECT 1 FROM dbo.seat_layout_versions lv JOIN dbo.seat_layout_version_seats ls
          ON ls.layout_version_id = lv.layout_version_id AND ls.seat_id = s.seat_id AND ls.is_enabled = 1
        WHERE lv.auditorium_id = s.auditorium_id AND lv.version_status = 'PUBLISHED'
      ) AND NOT EXISTS (SELECT 1 FROM dbo.seat_unavailability u WHERE u.seat_id = s.seat_id
        AND u.status = 'ACTIVE' AND u.start_at < sh.end_at AND (u.end_at IS NULL OR u.end_at > sh.start_at))
        THEN ss.seat_status ELSE 'UNAVAILABLE' END AS status
    FROM dbo.showtime_seats ss ${locking}
    JOIN dbo.seats s ON s.seat_id = ss.seat_id AND s.auditorium_id = ss.auditorium_id
    JOIN dbo.seat_types t ON t.seat_type_id = s.seat_type_id
    JOIN dbo.showtimes sh ON sh.showtime_id = ss.showtime_id
    WHERE ss.showtime_id = @showtimeId ORDER BY ss.showtime_seat_id;`)).recordset;
  const pricingRules = (await run().query(`SELECT CONVERT(varchar(20), price_rule_id) AS id, rule_name AS ruleName,
      CONVERT(varchar(20), branch_id) AS branchId, format_id AS formatId, screening_type_code AS screeningTypeCode,
      ticket_type_id AS ticketTypeId, day_of_week AS dayOfWeek, start_time AS startTime, end_time AS endTime,
      base_price AS basePrice, currency_code AS currencyCode, CONVERT(char(10), effective_from, 23) AS effectiveFrom,
      CONVERT(char(10), effective_to, 23) AS effectiveTo, priority, is_active AS isActive,
      includes_seat_adjustment AS includesSeatAdjustment, updated_at AS updatedAt
    FROM dbo.ticket_pricing_rules ${locking} WHERE is_active = 1 ORDER BY price_rule_id;`)).recordset;
  const surchargeRules = (await run().query(`SELECT CONVERT(varchar(20), surcharge_rule_id) AS id, rule_name AS ruleName,
      CONVERT(varchar(20), branch_id) AS branchId, format_id AS formatId, screening_type_code AS screeningTypeCode,
      seat_type_code AS seatTypeCode, adjustment_type AS adjustmentType, adjustment_value AS adjustmentValue,
      pair_pricing_mode AS pairPricingMode, CONVERT(char(10), effective_from, 23) AS effectiveFrom,
      CONVERT(char(10), effective_to, 23) AS effectiveTo, priority, is_active AS isActive, updated_at AS updatedAt
    FROM dbo.seat_surcharge_rules ${locking} WHERE is_active = 1 ORDER BY surcharge_rule_id;`)).recordset;
  const overrides = (await run().input('showtimeId', sql.BigInt, showtimeId).query(`SELECT
      CONVERT(varchar(20), price_rule_id) AS id, adjustment_type AS adjustmentType,
      adjustment_value AS adjustmentValue, priority, is_active AS isActive, reason, updated_at AS updatedAt
    FROM dbo.showtime_price_rules ${locking} WHERE showtime_id = @showtimeId AND is_active = 1 ORDER BY price_rule_id;`)).recordset;
  for (const rule of [...pricingRules, ...surchargeRules, ...overrides]) {
    rule.isActive = Boolean(rule.isActive);
    if ('includesSeatAdjustment' in rule) rule.includesSeatAdjustment = Boolean(rule.includesSeatAdjustment);
    if ('basePrice' in rule) rule.basePrice = Number(rule.basePrice);
    if ('adjustmentValue' in rule) rule.adjustmentValue = Number(rule.adjustmentValue);
  }
  return { showtime, seats, pricingRules, surchargeRules, overrides };
}

export function priceTicketSelection(context, seatIds, { checkAvailability = true, checkRelations = true } = {}) {
  const ids = new Set(seatIds);
  const seats = context.seats.filter((seat) => ids.has(seat.showtimeSeatId));
  if (seats.length !== ids.size || ids.size !== seatIds.length) {
    throw new HttpError(400, 'INVALID_INPUT', 'seatIds must reference distinct seats of this showtime.');
  }
  for (const seat of seats) {
    if (checkAvailability && seat.status !== 'AVAILABLE') throw fail('SEAT_UNAVAILABLE', `Seat ${seat.code} is unavailable.`);
    if (seat.pairGroupId) {
      const group = context.seats.filter((other) => other.pairGroupId === seat.pairGroupId);
      if (group.some((other) => !ids.has(other.showtimeSeatId))) throw fail('SEAT_PAIR_INCOMPLETE', 'Select every position in the seat pair.');
      if (group.some((other) => other.typeCode !== seat.typeCode) || group.reduce((n, other) => n + other.unitCount, 0) !== 2) {
        throw fail('SEAT_PAIR_INVALID', 'The seat pair configuration is invalid.');
      }
    }
    if (checkRelations && seat.requiredSeatId && !seats.some((other) => other.seatId === seat.requiredSeatId)) {
      throw fail('REQUIRED_SEAT_MISSING', 'The accessible companion position requires its linked seat.');
    }
    if (checkRelations && seat.requiredSeatId && !context.seats.some((other) => other.seatId === seat.requiredSeatId)) {
      throw fail('SEAT_RELATION_INVALID', 'The linked seat does not belong to this auditorium.');
    }
  }
  try {
    return calculateTicketPrice({ ...context, seats: checkRelations ? seats : seats.map((seat) => ({ ...seat, requiredSeatId: null })) });
  } catch (error) {
    if (error instanceof PricingError) throw fail(error.code, error.message);
    throw error;
  }
}

async function readFnbTotal(run, branchId, items, at) {
  let total = 0;
  for (const item of items) {
    const request = run().input('branchId', sql.BigInt, branchId).input('at', sql.DateTime2, new Date(at));
    const row = item.branchProductId
      ? (await request.input('id', sql.BigInt, item.branchProductId).query(`SELECT bp.selling_price AS price
          FROM dbo.fnb_branch_products bp JOIN dbo.fnb_product_variants v ON v.variant_id = bp.variant_id
          JOIN dbo.fnb_products p ON p.product_id = v.product_id
          WHERE bp.branch_product_id = @id AND bp.branch_id = @branchId AND bp.is_available = 1
            AND v.is_active = 1 AND p.is_active = 1 AND (bp.available_from IS NULL OR bp.available_from <= @at)
            AND (bp.available_until IS NULL OR bp.available_until > @at);`)).recordset[0]
      : (await request.input('id', sql.BigInt, item.comboId).query(`SELECT combo_price AS price FROM dbo.fnb_combos
          WHERE combo_id = @id AND branch_id = @branchId AND is_active = 1
            AND (valid_from IS NULL OR valid_from <= @at) AND (valid_until IS NULL OR valid_until > @at);`)).recordset[0];
    if (!row) throw fail('FNB_ITEM_UNAVAILABLE', 'A selected concession is unavailable.');
    total = money(total + Number(row.price) * item.quantity);
  }
  return total;
}

async function applyPromotion(run, quote, context, { promoCode, userId, items = [] }, at) {
  if (!promoCode) return quote;
  const promo = (await run().input('code', sql.VarChar(40), promoCode.toUpperCase())
    .input('userId', sql.BigInt, userId ?? null).query(`SELECT CONVERT(varchar(20), p.promo_code_id) AS id,
      p.promo_code AS code, CONVERT(varchar(20), p.branch_id) AS branchId, p.is_active AS isActive, p.starts_at AS startsAt,
      p.expires_at AS expiresAt, p.min_order_amount AS minOrderAmount, p.discount_type AS discountType,
      p.discount_value AS discountValue, p.max_discount_amount AS maxDiscountAmount,
      p.allowed_screening_types AS allowedScreeningTypes, p.allowed_seat_types AS allowedSeatTypes,
      p.max_uses AS maxUses, p.max_uses_per_user AS maxUsesPerUser,
      (SELECT COUNT(*) FROM dbo.promotion_redemptions r WHERE r.promo_code_id=p.promo_code_id AND r.redemption_status='ACTIVE') AS uses,
      (SELECT COUNT(*) FROM dbo.promotion_redemptions r WHERE r.promo_code_id=p.promo_code_id AND r.user_id=@userId AND r.redemption_status='ACTIVE') AS userUses
    FROM dbo.promotion_codes p WITH (HOLDLOCK) WHERE p.promo_code=@code;`)).recordset[0];
  if (!promo?.isActive) throw fail('PROMO_NOT_FOUND', 'The promotion is unavailable.');
  if (promo.branchId !== null && String(promo.branchId) !== context.showtime.branchId) throw fail('PROMO_BRANCH_MISMATCH', 'The promotion does not apply to this branch.');
  const localNow = at + DAY_MS;
  if ((promo.startsAt && promo.startsAt.getTime() > localNow) || (promo.expiresAt && promo.expiresAt.getTime() <= localNow)) throw fail('PROMO_EXPIRED', 'The promotion is outside its validity window.');
  const screeningTypes = promo.allowedScreeningTypes ? JSON.parse(promo.allowedScreeningTypes) : ['REGULAR'];
  const seatTypes = promo.allowedSeatTypes ? JSON.parse(promo.allowedSeatTypes) : null;
  if (!Array.isArray(screeningTypes) || !screeningTypes.includes(context.showtime.screeningTypeCode)
    || (seatTypes && (!Array.isArray(seatTypes) || quote.items.some((item) => !seatTypes.includes(item.seatType))))) {
    throw fail('PROMO_NOT_APPLICABLE', 'The promotion excludes this screening or seat type.');
  }
  if (promo.maxUses !== null && promo.uses >= promo.maxUses) throw fail('PROMO_LIMIT_REACHED', 'The promotion usage limit was reached.');
  if (promo.maxUsesPerUser !== null && userId && promo.userUses >= promo.maxUsesPerUser) throw fail('PROMO_USER_LIMIT_REACHED', 'The customer promotion limit was reached.');
  const fnbTotal = await readFnbTotal(run, context.showtime.branchId, items, at);
  if (quote.totalBeforeDiscount + fnbTotal < Number(promo.minOrderAmount)) throw fail('PROMO_MIN_ORDER', 'The order is below the promotion minimum.');
  let discount = promo.discountType === 'PERCENT' ? money(quote.totalBeforeDiscount * Number(promo.discountValue) / 100) : Number(promo.discountValue);
  discount = Math.min(discount, Number(promo.maxDiscountAmount ?? discount), quote.totalBeforeDiscount);
  if (discount <= 0) throw fail('PROMO_NOT_APPLICABLE', 'The promotion does not produce a discount.');
  let prefix = 0n;
  let allocated = 0n;
  const cents = BigInt(Math.round(discount * 100));
  const before = BigInt(Math.round(quote.totalBeforeDiscount * 100));
  const lines = quote.items.map((item) => {
    prefix += BigInt(Math.round(item.pricing.finalPrice * 100));
    const next = cents * prefix / before;
    const part = Number(next - allocated) / 100;
    allocated = next;
    return { ...item, pricing: { ...item.pricing, discountAmount: part, finalPrice: money(item.pricing.finalPrice - part) } };
  });
  return { ...quote, items: lines, totalDiscount: discount, totalAmount: money(quote.totalBeforeDiscount - discount), promotion: { id: promo.id, code: promo.code, discountType: promo.discountType, discountValue: Number(promo.discountValue), discountAmount: discount, maxDiscountAmount: promo.maxDiscountAmount === null ? null : Number(promo.maxDiscountAmount), minOrderAmount: Number(promo.minOrderAmount), startsAt: promo.startsAt?.toISOString() ?? null, expiresAt: promo.expiresAt?.toISOString() ?? null, allowedScreeningTypes: screeningTypes, allowedSeatTypes: seatTypes } };
}

export async function readSqlTicketQuote(run, input, at, options = {}) {
  const context = await readTicketPricingContext(run, input.showtimeId, at, options);
  if (!options.preview && context.showtime.bookable !== 1) throw fail('SHOWTIME_NOT_BOOKABLE', 'The showtime is no longer open for booking.');
  let quote = priceTicketSelection(context, input.seatIds, { checkAvailability: !options.preview });
  quote = await applyPromotion(run, quote, context, input, at);
  const fnbSubtotal = await readFnbTotal(run, context.showtime.branchId, input.items ?? [], at);
  const result = { showtimeId: input.showtimeId, seatIds: [...input.seatIds].sort(), ...quote,
    fnbSubtotal, selection: { items: input.items ?? [], promoCode: input.promoCode?.toUpperCase() ?? null } };
  return { quote: { ...result, quoteToken: ticketQuoteToken(result), calculatedAt: new Date(at).toISOString() }, context };
}
