import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import express from 'express';
import sql from 'mssql';
import { createSqlRepository } from '../src/repositories/repository.js';
import { createBookingRouter } from '../src/routes/bookingRoutes.js';
import { createAdminPricingRouter } from '../src/routes/adminPricingRoutes.js';
import { createAdminReportRouter } from '../src/routes/adminReportRoutes.js';
import { createSessionTokens } from '../src/middlewares/jwt.js';
import { hashToken } from '../src/utils/tokens.js';

const database = process.env.TICKET_PRICING_TEST_DATABASE;
if (!database || !/^MarumoPricing[A-Za-z0-9]*Test_[A-Za-z0-9_]+$/.test(database)) {
  throw new Error('Set TICKET_PRICING_TEST_DATABASE to an isolated MarumoPricing...Test_ database.');
}

const envFile = process.env.TICKET_PRICING_TEST_ENV_FILE ?? fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

async function openPool() {
  const pool = new sql.ConnectionPool({
    server: process.env.DATABASE_SERVER ?? 'localhost',
    port: Number(process.env.DATABASE_PORT ?? 1433),
    database,
    user: process.env.DATABASE_USER,
    password: process.env.DATABASE_PASSWORD,
    connectionTimeout: 15000,
    requestTimeout: 15000,
    pool: { min: 0, max: 8, idleTimeoutMillis: 30000 },
    options: { encrypt: process.env.DATABASE_ENCRYPT === 'true', trustServerCertificate: true, enableArithAbort: true },
  });
  try {
    await pool.connect();
  } catch {
    await pool.close().catch(() => {});
    throw new Error('Could not connect to the isolated pricing test database.');
  }
  const connected = await pool.request().query('SELECT DB_NAME() AS name;');
  assert.equal(connected.recordset[0].name, database);
  return pool;
}

async function fixtures(pool, prefix, now) {
  const result = await pool.request().input('prefix', sql.VarChar(12), prefix)
    .input('startAt', sql.DateTime2, new Date(now + 2 * 86400000))
    .query(`SET XACT_ABORT ON;
      BEGIN TRANSACTION;
      IF OBJECT_ID(N'dbo.TRG_booking_seats_pricing_snapshot_immutable',N'TR') IS NULL
        THROW 52970,N'Apply the ticket pricing migration before integration tests.',1;
      IF NOT EXISTS(SELECT 1 FROM dbo.seat_types WHERE type_code='SWEETBOX')
        INSERT dbo.seat_types(type_code,type_name,seat_unit_count) VALUES('SWEETBOX',N'Pair integration position',1);
      IF NOT EXISTS(SELECT 1 FROM dbo.seat_types WHERE type_code='SWEETBOX' AND seat_unit_count=1 AND is_active=1)
        THROW 52971,N'Grouped pair integration fixtures require SWEETBOX positions with one unit.',1;
      DECLARE @movieVersionId BIGINT,@formatId INT;
      SELECT TOP(1) @movieVersionId=mv.movie_version_id,@formatId=mv.format_id
        FROM dbo.movie_versions mv JOIN dbo.movies m ON m.movie_id=mv.movie_id
        JOIN dbo.screening_formats f ON f.format_id=mv.format_id AND f.is_active=1
        WHERE mv.is_active=1 AND m.status IN('NOW_SHOWING','COMING_SOON','PUBLISHED') ORDER BY mv.movie_version_id;
      IF @movieVersionId IS NULL THROW 52972,N'Seed an active public movie version before integration tests.',1;
      INSERT dbo.users(email,password_hash,full_name,status,email_verified_at)
        VALUES(CONCAT(@prefix,'-admin@example.invalid'),'integration-only',N'Pricing integration admin','ACTIVE',SYSUTCDATETIME());
      DECLARE @adminId BIGINT=SCOPE_IDENTITY();
      INSERT dbo.user_roles(user_id,role_id) SELECT @adminId,role_id FROM dbo.roles WHERE role_code='ADMIN' AND scope_type='GLOBAL';
      INSERT dbo.users(email,password_hash,full_name,status,email_verified_at)
        VALUES(CONCAT(@prefix,'-one@example.invalid'),'integration-only',N'Pricing integration customer one','ACTIVE',SYSUTCDATETIME());
      DECLARE @customerId BIGINT=SCOPE_IDENTITY();
      INSERT dbo.user_roles(user_id,role_id) SELECT @customerId,role_id FROM dbo.roles WHERE role_code='CUSTOMER';
      INSERT dbo.users(email,password_hash,full_name,status,email_verified_at)
        VALUES(CONCAT(@prefix,'-two@example.invalid'),'integration-only',N'Pricing integration customer two','ACTIVE',SYSUTCDATETIME());
      DECLARE @secondCustomerId BIGINT=SCOPE_IDENTITY();
      INSERT dbo.user_roles(user_id,role_id) SELECT @secondCustomerId,role_id FROM dbo.roles WHERE role_code='CUSTOMER';
      INSERT dbo.branches(branch_code,branch_name,status) VALUES(CONCAT('TP-',@prefix),N'Pricing integration branch','ACTIVE');
      DECLARE @branchId BIGINT=SCOPE_IDENTITY();
      INSERT dbo.auditoriums(branch_id,room_type_id,auditorium_code,auditorium_name)
        SELECT @branchId,MIN(room_type_id),'T1',N'Pricing integration auditorium' FROM dbo.room_types WHERE is_active=1;
      DECLARE @auditoriumId BIGINT=SCOPE_IDENTITY();
      INSERT dbo.auditorium_screening_formats(auditorium_id,format_id) VALUES(@auditoriumId,@formatId);
      INSERT dbo.seats(auditorium_id,seat_type_id,seat_code,row_label,seat_number)
        SELECT @auditoriumId,t.seat_type_id,v.code,v.rowLabel,v.number
        FROM(VALUES('A1','A',1,'STANDARD'),('A2','A',2,'STANDARD'),('A3','A',3,'STANDARD'),
          ('A4','A',4,'STANDARD'),('A5','A',5,'STANDARD'),('P1','P',1,'SWEETBOX'),('P2','P',2,'SWEETBOX'),
          ('W1','W',1,'WHEELCHAIR_SPACE'),('W2','W',2,'ACCESSIBLE_COMPANION'))v(code,rowLabel,number,typeCode)
        JOIN dbo.seat_types t ON t.type_code=v.typeCode AND t.is_active=1;
      UPDATE dbo.seats SET pair_group_id=CONCAT(@prefix,'-pair') WHERE auditorium_id=@auditoriumId AND seat_code IN('P1','P2');
      UPDATE dbo.seats SET required_seat_id=(SELECT seat_id FROM dbo.seats WHERE auditorium_id=@auditoriumId AND seat_code='W1')
        WHERE auditorium_id=@auditoriumId AND seat_code='W2';
      INSERT dbo.seat_layouts(auditorium_id,layout_name) VALUES(@auditoriumId,N'Pricing integration layout');
      DECLARE @layoutId BIGINT=SCOPE_IDENTITY();
      INSERT dbo.seat_layout_versions(layout_id,auditorium_id,version_number,version_status,total_seats,published_at)
        VALUES(@layoutId,@auditoriumId,1,'PUBLISHED',9,SYSUTCDATETIME());
      DECLARE @layoutVersionId BIGINT=SCOPE_IDENTITY();
      INSERT dbo.seat_layout_version_seats(layout_version_id,seat_id,auditorium_id,row_position,column_position)
        SELECT @layoutVersionId,seat_id,@auditoriumId,CASE row_label WHEN 'A' THEN 0 WHEN 'P' THEN 1 ELSE 2 END,seat_number-1
        FROM dbo.seats WHERE auditorium_id=@auditoriumId;
      INSERT dbo.showtimes(showtime_code,branch_id,auditorium_id,movie_version_id,status_id,start_at,end_at,
        base_ticket_price,created_by_user_id,screening_type_code)
        SELECT CONCAT(@prefix,'-',v.code),@branchId,@auditoriumId,@movieVersionId,
          (SELECT status_id FROM dbo.showtime_statuses WHERE status_code='OPEN_FOR_BOOKING'),
          DATEADD(DAY,v.dayOffset,@startAt),DATEADD(HOUR,4,DATEADD(DAY,v.dayOffset,@startAt)),70000,@adminId,v.screeningType
        FROM(VALUES('regular',0,'REGULAR'),('early',1,'EARLY_RELEASE'),('other',2,'REGULAR'))v(code,dayOffset,screeningType);
      INSERT dbo.showtime_seats(auditorium_id,showtime_id,seat_id,seat_status,base_price,final_price)
        SELECT @auditoriumId,sh.showtime_id,s.seat_id,'AVAILABLE',70000,70000
        FROM dbo.showtimes sh CROSS JOIN dbo.seats s WHERE sh.auditorium_id=@auditoriumId AND s.auditorium_id=@auditoriumId;
      INSERT dbo.promotion_codes(promo_code,branch_id,discount_type,discount_value)
        VALUES(CONCAT('TP-',@prefix),@branchId,'AMOUNT',5000);
      DECLARE @promoId BIGINT=SCOPE_IDENTITY();
      SELECT CONVERT(varchar(20),@branchId) AS branchId,CONVERT(varchar(20),@adminId) AS adminId,
        CONVERT(varchar(20),@customerId) AS customerId,CONVERT(varchar(20),@secondCustomerId) AS secondCustomerId,
        CONVERT(varchar(20),@promoId) AS promoId,CONCAT('TP-',@prefix) AS promoCode;
      SELECT RIGHT(sh.showtime_code,LEN(sh.showtime_code)-LEN(@prefix)-1) AS showtimeKey,
        CONVERT(varchar(20),sh.showtime_id) AS showtimeId,s.seat_code AS seatCode,
        CONVERT(varchar(20),ss.showtime_seat_id) AS seatId
        FROM dbo.showtimes sh JOIN dbo.showtime_seats ss ON ss.showtime_id=sh.showtime_id
        JOIN dbo.seats s ON s.seat_id=ss.seat_id WHERE sh.auditorium_id=@auditoriumId;
      COMMIT TRANSACTION;`);
  const fixture = { ...result.recordsets[0][0], showtimes: {} };
  for (const row of result.recordsets[1]) {
    fixture.showtimes[row.showtimeKey] ??= { id: row.showtimeId, seats: {} };
    fixture.showtimes[row.showtimeKey].seats[row.seatCode] = row.seatId;
  }
  assert.equal(Object.keys(fixture.showtimes.regular.seats).length, 9);
  return fixture;
}

async function assertPricingPrerequisites(pool) {
  const result = await pool.request().query(`SELECT name, type FROM (VALUES
      (N'loyalty_ledger', N'U'),
      (N'usp_booking_apply_promo', N'P'),
      (N'usp_booking_release', N'P'),
      (N'usp_booking_pay_with_points', N'P'),
      (N'usp_booking_scan', N'P'),
      (N'IX_showtimes_screening_type_start', N'IX'),
      (N'IX_ticket_pricing_rules_lookup', N'IX'),
      (N'IX_seat_surcharge_rules_lookup', N'IX'),
      (N'IX_seats_required_seat', N'IX')
    ) expected(name, type)
    WHERE NOT EXISTS (
      SELECT 1 FROM sys.objects actual WHERE actual.name=expected.name AND actual.type=expected.type
    )
    AND NOT EXISTS (
      SELECT 1 FROM sys.indexes actual WHERE actual.name=expected.name
    );`);
  if (result.recordset.length) {
    throw new Error(`Isolated pricing database is missing prerequisites: ${result.recordset.map(row => row.name).join(', ')}. Initialize the database with SQL/MarumoDB.sql before running these scenarios.`);
  }
  const settings = await pool.request().query(`SELECT setting_key, setting_value FROM dbo.system_settings
    WHERE setting_key IN ('LOYALTY_CONVERSION_VERSION','LOYALTY_EARN_VND_PER_POINT','LOYALTY_REDEEM_VND_PER_POINT');`);
  const values = new Map(settings.recordset.map(row => [row.setting_key, row.setting_value]));
  if (values.get('LOYALTY_CONVERSION_VERSION') !== '2'
      || !values.get('LOYALTY_EARN_VND_PER_POINT')
      || !values.get('LOYALTY_REDEEM_VND_PER_POINT')) {
    throw new Error('Isolated pricing database requires the current loyalty points conversion settings.');
  }
}

test('SQL ticket pricing booking and administration integration', { timeout: 120000 }, async t => {
  const now = Date.now();
  const prefix = randomBytes(6).toString('hex');
  const pool = await openPool();
  let server;
  try {
    await assertPricingPrerequisites(pool);
    const fixture = await fixtures(pool, prefix, now);
    const repository = createSqlRepository(pool);
    const sessionOptions = { jwtSecret: randomBytes(32).toString('hex'), ttlSeconds: 3600,
      cookie: { httpOnly: true, secure: false, sameSite: 'Lax' } };
    const sessionTokens = createSessionTokens(sessionOptions);
    const app = express();
    app.use(express.json());
    app.use('/bookings', createBookingRouter(repository, { now: () => now, sessionTokens }));
    app.use('/admin/pricing', createAdminPricingRouter(repository, { now: () => now, sessionTokens }));
    app.use('/admin/reports', createAdminReportRouter(repository, { now: () => now, sessionTokens }));
    app.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ code: error.code ?? 'INTERNAL', message: error.message }));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    const clients = {};
    for (const [name, userId] of [['admin', fixture.adminId], ['customer', fixture.customerId], ['second', fixture.secondCustomerId]]) {
      const { token, expiresAt } = await sessionTokens.issue(userId, [], now);
      const { sessionId } = await repository.createSession({ userId, tokenHash: hashToken(token), expiresAt }, now);
      clients[name] = { userId, sessionId, csrf: randomBytes(16).toString('hex'), token };
    }
    async function api(clientName, method, pathname, body) {
      const client = clients[clientName];
      const response = await fetch(`${url}${pathname}`, { method,
        headers: { 'content-type': 'application/json', 'x-csrf-token': client.csrf,
          cookie: `marumo_session=${client.token}; marumo_csrf=${client.csrf}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    }
    const selection = (showtimeKey, codes, extra = {}) => ({ showtimeId: fixture.showtimes[showtimeKey].id,
      seatIds: codes.map(code => fixture.showtimes[showtimeKey].seats[code]), ...extra });
    async function quote(showtimeKey, codes, extra = {}, clientName = 'customer') {
      const response = await api(clientName, 'POST', '/bookings/quote', selection(showtimeKey, codes, extra));
      assert.equal(response.status, 200, JSON.stringify(response.body));
      return response.body.quote;
    }
    async function book(showtimeKey, codes, price, extra = {}, clientName = 'customer') {
      return api(clientName, 'POST', '/bookings', { ...selection(showtimeKey, codes, extra), quoteToken: price.quoteToken, requestId: randomUUID() });
    }
    const initialRule = await api('admin', 'POST', '/admin/pricing/rules', {
      ruleName: `Integration ${prefix}`, branchId: fixture.branchId, basePrice: 70000, effectiveFrom: '2020-01-01',
    });
    assert.equal(initialRule.status, 201, JSON.stringify(initialRule.body));
    const baseRuleId = initialRule.body.rule.id;
    for (const [seatTypeCode, pairPricingMode] of [['SWEETBOX', 'PAIR_TOTAL'], ['WHEELCHAIR_SPACE', null], ['ACCESSIBLE_COMPANION', null]]) {
      const response = await api('admin', 'POST', '/admin/pricing/surcharges', {
        ruleName: `Integration ${seatTypeCode} ${prefix}`, branchId: fixture.branchId, seatTypeCode,
        adjustmentType: 'FIXED_AMOUNT', adjustmentValue: 0, pairPricingMode, effectiveFrom: '2020-01-01',
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
    }

    await t.test('stale quote is rejected and reconfirmation stores the new price', async () => {
      const oldPrice = await quote('regular', ['A1']);
      assert.equal(oldPrice.totalAmount, 70000);
      const updated = await api('admin', 'PATCH', `/admin/pricing/rules/${baseRuleId}`, { basePrice: 80000 });
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      const stale = await book('regular', ['A1'], oldPrice);
      assert.equal(stale.status, 409);
      assert.equal(stale.body.code, 'PRICE_CHANGED');
      const freshPrice = await quote('regular', ['A1']);
      assert.equal(freshPrice.totalAmount, 80000);
      assert.notEqual(freshPrice.quoteToken, oldPrice.quoteToken);
      const created = await book('regular', ['A1'], freshPrice);
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.booking.totalAmount, 80000);
      const stored = created.body.booking;
      assert.ok(stored.seats[0].pricingSnapshot);
      const changed = await api('admin', 'PATCH', `/admin/pricing/rules/${baseRuleId}`, { basePrice: 90000 });
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
      const detail = await api('customer', 'GET', `/bookings/${stored.id}`);
      assert.equal(detail.status, 200, JSON.stringify(detail.body));
      assert.equal(detail.body.booking.totalAmount, 80000);
      assert.deepEqual(detail.body.booking.seats[0].pricingSnapshot, stored.seats[0].pricingSnapshot);
      assert.equal((await quote('regular', ['A5'])).totalAmount, 90000);
    });

    await t.test('concurrent confirmations allocate one physical seat once', async () => {
      const first = await quote('regular', ['A2']);
      const second = await quote('regular', ['A2'], {}, 'second');
      const outcomes = await Promise.all([book('regular', ['A2'], first), book('regular', ['A2'], second, {}, 'second')]);
      assert.deepEqual(outcomes.map(result => result.status).sort(), [201, 409], JSON.stringify(outcomes));
      assert.equal(outcomes.find(result => result.status === 409).body.code, 'SEAT_UNAVAILABLE');
      const count = await pool.request().input('seatId', sql.BigInt, fixture.showtimes.regular.seats.A2)
        .query('SELECT COUNT(*) AS total FROM dbo.booking_seats WHERE showtime_seat_id=@seatId AND released_at IS NULL;');
      assert.equal(count.recordset[0].total, 1);
    });

    await t.test('another showtime seat and an occupied seat are rejected', async () => {
      const wrong = await api('customer', 'POST', '/bookings/quote', {
        showtimeId: fixture.showtimes.regular.id, seatIds: [fixture.showtimes.other.seats.A1],
      });
      assert.equal(wrong.status, 400);
      assert.equal(wrong.body.code, 'INVALID_INPUT');
      const occupied = await api('customer', 'POST', '/bookings/quote', selection('regular', ['A1']));
      assert.equal(occupied.status, 409);
      assert.equal(occupied.body.code, 'SEAT_UNAVAILABLE');
    });

    await t.test('two grouped pair positions create one charge and two allocations', async () => {
      const incomplete = await api('customer', 'POST', '/bookings/quote', selection('regular', ['P1']));
      assert.equal(incomplete.status, 409);
      assert.equal(incomplete.body.code, 'SEAT_PAIR_INCOMPLETE');
      const price = await quote('regular', ['P1', 'P2']);
      assert.equal(price.items.length, 1);
      assert.equal(price.totalAmount, 90000);
      const created = await book('regular', ['P1', 'P2'], price);
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.booking.seats.length, 2);
      assert.equal(created.body.booking.seats.reduce((sum, seat) => sum + seat.finalPrice, 0), 90000);
      assert.equal(created.body.booking.seats.filter(seat => seat.pricingSnapshot.charged).length, 1);
      assert.equal(created.body.booking.pricing.items.length, 1);
    });

    await t.test('accessible companion requires its linked wheelchair position', async () => {
      const missing = await api('customer', 'POST', '/bookings/quote', selection('regular', ['W2']));
      assert.equal(missing.status, 409);
      assert.equal(missing.body.code, 'REQUIRED_SEAT_MISSING');
      const price = await quote('regular', ['W1', 'W2']);
      assert.equal(price.totalAmount, 180000);
      const created = await book('regular', ['W1', 'W2'], price);
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.deepEqual(created.body.booking.seats.map(seat => seat.typeCode).sort(), ['ACCESSIBLE_COMPANION', 'WHEELCHAIR_SPACE']);
    });

    await t.test('legacy promotion policy excludes early release until explicitly allowed', async () => {
      const regular = await quote('regular', ['A3'], { promoCode: fixture.promoCode });
      assert.equal(regular.totalDiscount, 5000);
      const excluded = await api('customer', 'POST', '/bookings/quote', selection('early', ['A3'], { promoCode: fixture.promoCode }));
      assert.equal(excluded.status, 409);
      assert.equal(excluded.body.code, 'PROMO_NOT_APPLICABLE');
      const policy = await api('admin', 'PATCH', `/admin/pricing/promotions/${fixture.promoId}/policy`, {
        allowedScreeningTypes: ['REGULAR', 'EARLY_RELEASE'], allowedSeatTypes: ['STANDARD'],
      });
      assert.equal(policy.status, 200, JSON.stringify(policy.body));
      const accepted = await quote('early', ['A3'], { promoCode: fixture.promoCode });
      assert.equal(accepted.totalAmount, 85000);
      assert.equal(accepted.totalDiscount, 5000);
      const created = await book('early', ['A3'], accepted, { promoCode: fixture.promoCode });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.booking.totalAmount, 85000);
      assert.equal(created.body.booking.seats[0].pricingSnapshot.promotion.code, fixture.promoCode);
    });

    await t.test('pricing permission denial writes nothing and override changes keep actor and reason audit', async () => {
      const denied = await api('customer', 'PATCH', `/admin/pricing/rules/${baseRuleId}`, { basePrice: 1 });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.code, 'PERMISSION_DENIED');
      const unchanged = await api('admin', 'GET', `/admin/pricing/rules/${baseRuleId}`);
      assert.equal(unchanged.body.rule.basePrice, 90000);
      const invalid = await api('admin', 'POST', `/admin/pricing/showtimes/${fixture.showtimes.other.id}/overrides`, {
        ruleCode: `TP-${prefix}`, ruleName: 'Integration override', overrideMode: 'ADD_ADJUSTMENT', amount: 5000, reason: '',
      });
      assert.equal(invalid.status, 400);
      const created = await api('admin', 'POST', `/admin/pricing/showtimes/${fixture.showtimes.other.id}/overrides`, {
        ruleCode: `TP-${prefix}`, ruleName: 'Integration override', overrideMode: 'ADD_ADJUSTMENT', amount: 5000,
        reason: 'Integration event adjustment',
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const changed = await api('admin', 'PATCH', `/admin/pricing/showtimes/${fixture.showtimes.other.id}/overrides/${created.body.override.id}`, {
        amount: 7000, reason: 'Integration revised event adjustment',
      });
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
      assert.equal(changed.body.override.updatedByUserId, fixture.adminId);
      assert.equal(changed.body.override.reason, 'Integration revised event adjustment');
      const changedAgain = await api('admin', 'PATCH', `/admin/pricing/showtimes/${fixture.showtimes.other.id}/overrides/${created.body.override.id}`, {
        amount: 8000, reason: 'Integration second revision same timestamp',
      });
      assert.equal(changedAgain.status, 200, JSON.stringify(changedAgain.body));
      const audit = await api('admin', 'GET', `/admin/pricing/history?branchId=${fixture.branchId}&limit=100`);
      assert.equal(audit.status, 200, JSON.stringify(audit.body));
      const entries = audit.body.history.filter(row => row.entityType === 'SHOWTIME_PRICE_RULE' && row.entityId === created.body.override.id);
      assert.equal(entries.length, 3);
      assert.ok(entries.every(row => row.userId === fixture.adminId));
      assert.equal(entries[0].oldValues, null);
      assert.equal(entries[1].oldValues.amount, 5000);
      assert.equal(entries[1].newValues.amount, 7000);
      assert.equal(entries[1].newValues.reason, 'Integration revised event adjustment');
      assert.equal(entries[2].newValues.amount, 8000);
      assert.equal(audit.body.history.some(row => row.userId === fixture.customerId), false);
      const summary = await api('admin', 'GET', `/admin/reports/summary?window=month&branchId=${fixture.branchId}`);
      assert.equal(summary.status, 200, JSON.stringify(summary.body));
      const activityIds = summary.body.activities.map(row => row.id);
      assert.ok(activityIds.every(id => typeof id === 'string' && /^[1-9]\d*$/.test(id)), JSON.stringify(summary.body.activities));
      assert.equal(new Set(activityIds).size, activityIds.length);
    });

    await t.test('admin pricing seats and preview endpoints price active seats without creating bookings', async () => {
      const deniedSeats = await api('customer', 'GET', `/admin/pricing/showtimes/${fixture.showtimes.other.id}/seats`);
      assert.equal(deniedSeats.status, 403);
      const seatsResponse = await api('admin', 'GET', `/admin/pricing/showtimes/${fixture.showtimes.other.id}/seats`);
      assert.equal(seatsResponse.status, 200, JSON.stringify(seatsResponse.body));
      const seatA1 = seatsResponse.body.seats.find(seat => seat.code === 'A1');
      assert.ok(seatA1);
      const preview = await api('admin', 'POST', '/admin/pricing/preview', {
        showtimeId: fixture.showtimes.other.id,
        seatIds: [seatA1.id],
      });
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      assert.equal(preview.body.quote.totalAmount, 98000);
    });
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
    await pool.close();
  }
});
