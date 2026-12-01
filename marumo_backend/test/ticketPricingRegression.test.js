import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateTicketPrice } from '../src/services/ticketPricing.js';
import { readSqlTicketQuote, ticketQuoteToken } from '../src/repositories/ticketPricingRepository.js';

const SHOWTIME = { id: '1', branchId: '1', formatId: 1, screeningTypeCode: 'REGULAR', startAt: '2026-12-01T10:00:00Z', baseTicketPrice: 1 };

function seats(count, typeCode = 'STANDARD') {
  return Array.from({ length: count }, (_, index) => ({ showtimeSeatId: String(index + 1), seatId: String(index + 1), code: `A${index + 1}`, typeCode, unitCount: 1, status: 'AVAILABLE' }));
}

function assertValidAllocation(quote) {
  for (const item of quote.items) {
    assert.ok(item.pricing.finalPrice >= 0);
    const before = Math.round((item.pricing.finalPrice + item.pricing.discountAmount) * 100);
    assert.ok(Math.round(item.pricing.discountAmount * 100) <= before);
  }
  assert.equal(quote.items.reduce((total, item) => total + Math.round(item.pricing.discountAmount * 100), 0), Math.round(quote.totalDiscount * 100));
  assert.equal(quote.items.reduce((total, item) => total + Math.round(item.pricing.finalPrice * 100), 0), Math.round(quote.totalAmount * 100));
}

function fakeSqlPricing({ basePrice, selection, promoAmount, promoCode = 'SMALL' }) {
  return () => ({
    input() { return this; },
    async query(query) {
      if (query.includes('s.screening_type_code AS screeningTypeCode')) return { recordset: [{ ...SHOWTIME, startAt: new Date(SHOWTIME.startAt), baseTicketPrice: basePrice, bookable: 1 }] };
      if (query.includes('FROM dbo.showtime_seats ss')) return { recordset: selection };
      if (query.includes('FROM dbo.ticket_pricing_rules')) return { recordset: [] };
      if (query.includes('FROM dbo.seat_surcharge_rules')) return { recordset: [] };
      if (query.includes('FROM dbo.showtime_price_rules')) return { recordset: [] };
      if (query.includes('FROM dbo.fnb_branch_products bp')) return { recordset: [{ price: 45000 }] };
      if (query.includes('FROM dbo.promotion_codes p')) return { recordset: [{
        id: '7', code: promoCode, branchId: null, isActive: true, startsAt: null, expiresAt: null,
        minOrderAmount: 0, discountType: 'AMOUNT', discountValue: promoAmount, maxDiscountAmount: null,
        allowedScreeningTypes: '["REGULAR"]', allowedSeatTypes: null,
        maxUses: null, maxUsesPerUser: null, uses: 0, userUses: 0,
      }] };
      throw new Error(`Unexpected SQL query in pricing boundary: ${query}`);
    },
  });
}

test('engine discount allocation cannot overdraw a final low-price item', () => {
  const selected = [...seats(4), { showtimeSeatId: '5', seatId: '5', code: 'A5', typeCode: 'VIP', unitCount: 1, status: 'AVAILABLE' }];
  const quote = calculateTicketPrice({ showtime: SHOWTIME, seats: selected, surchargeRules: [{ seatTypeCode: 'VIP', adjustmentType: 'OVERRIDE', adjustmentValue: 0.01 }], promotion: { discountType: 'AMOUNT', discountValue: 2 } });
  assert.equal(quote.totalAmount, 2.01);
  assertValidAllocation(quote);
});

test('repository discount allocation preserves nonnegative prices for six cent-value tickets', async () => {
  const selected = seats(6);
  const result = await readSqlTicketQuote(fakeSqlPricing({ basePrice: 0.01, selection: selected, promoAmount: 0.02 }), { showtimeId: '1', seatIds: selected.map((seat) => seat.showtimeSeatId), promoCode: 'SMALL', items: [], userId: '1' }, Date.parse('2026-12-01T00:00:00Z'));
  assert.equal(result.quote.totalAmount, 0.04);
  assertValidAllocation(result.quote);
});

test('quote token excludes calculation time and changes when an audited price input changes', () => {
  const quote = { showtimeId: '1', seatIds: ['1'], currency: 'VND', totalAmount: 1, calculatedAt: '2026-12-01T00:00:00Z', ruleReferences: [{ id: '2', configuration: { basePrice: 1 } }] };
  assert.equal(ticketQuoteToken(quote), ticketQuoteToken({ ...quote, calculatedAt: '2026-12-01T00:00:01Z', quoteToken: 'ignored' }));
  assert.notEqual(ticketQuoteToken(quote), ticketQuoteToken({ ...quote, ruleReferences: [{ id: '2', configuration: { basePrice: 2 } }] }));
});

test('quote includes server-computed fnbSubtotal and binds it in quoteToken', async () => {
  const selected = seats(1);
  const withFnb = await readSqlTicketQuote(
    fakeSqlPricing({ basePrice: 70000, selection: selected, promoAmount: 0 }),
    { showtimeId: '1', seatIds: ['1'], items: [{ branchProductId: '10', comboId: null, quantity: 2 }], userId: '1' },
    Date.parse('2026-12-01T00:00:00Z'),
  );
  const withoutFnb = await readSqlTicketQuote(
    fakeSqlPricing({ basePrice: 70000, selection: selected, promoAmount: 0 }),
    { showtimeId: '1', seatIds: ['1'], items: [], userId: '1' },
    Date.parse('2026-12-01T00:00:00Z'),
  );
  assert.equal(withFnb.quote.fnbSubtotal, 90000);
  assert.equal(withoutFnb.quote.fnbSubtotal, 0);
  assert.notEqual(withFnb.quote.quoteToken, withoutFnb.quote.quoteToken);
});
