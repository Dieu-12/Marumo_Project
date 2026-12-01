import sql from 'mssql';
import { HttpError } from '../utils/validation.js';
import { assertPricingRule } from '../utils/pricingValidation.js';
import { readTicketPricingContext } from './ticketPricingRepository.js';

const COMMON_COLUMNS = {
  ruleName: ['rule_name', sql.NVarChar(150)], branchId: ['branch_id', sql.BigInt],
  formatId: ['format_id', sql.Int], screeningTypeCode: ['screening_type_code', sql.VarChar(30)],
  effectiveFrom: ['effective_from', sql.Date], effectiveTo: ['effective_to', sql.Date],
  priority: ['priority', sql.SmallInt], isActive: ['is_active', sql.Bit],
};
const RULES = {
  base: { table: 'ticket_pricing_rules', id: 'price_rule_id', entity: 'TICKET_PRICING_RULE', columns: {
    ...COMMON_COLUMNS, ticketTypeId: ['ticket_type_id', sql.VarChar(30)], dayOfWeek: ['day_of_week', sql.TinyInt],
    startTime: ['start_time', sql.Char(5)], endTime: ['end_time', sql.Char(5)], basePrice: ['base_price', sql.Decimal(12, 2)],
    currencyCode: ['currency_code', sql.Char(3)], includesSeatAdjustment: ['includes_seat_adjustment', sql.Bit],
  } },
  surcharge: { table: 'seat_surcharge_rules', id: 'surcharge_rule_id', entity: 'SEAT_SURCHARGE_RULE', columns: {
    ...COMMON_COLUMNS, seatTypeCode: ['seat_type_code', sql.VarChar(30)], adjustmentType: ['adjustment_type', sql.VarChar(20)],
    adjustmentValue: ['adjustment_value', sql.Decimal(12, 2)], pairPricingMode: ['pair_pricing_mode', sql.VarChar(20)],
  } },
};
const READ_PERMISSIONS = ['showtime.view', 'showtime.create', 'showtime.update'];
const OVERRIDE_SELECT = `CONVERT(varchar(20), price_rule_id) AS id, CONVERT(varchar(20), showtime_id) AS showtimeId,
  rule_code AS ruleCode, rule_name AS ruleName, adjustment_type AS adjustmentType,
  adjustment_value AS amount, priority, is_active AS isActive, reason,
  CONVERT(varchar(20), updated_by_user_id) AS updatedByUserId, created_at AS createdAt, updated_at AS updatedAt`;

function mapRule(row, kind) {
  if (!row) return null;
  const result = { ...row, isActive: Boolean(row.isActive), effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
    effectiveTo: row.effectiveTo?.toISOString().slice(0, 10) ?? null,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
  if (kind === 'base') {
    result.basePrice = Number(row.basePrice);
    result.includesSeatAdjustment = Boolean(row.includesSeatAdjustment);
  } else result.adjustmentValue = Number(row.adjustmentValue);
  return result;
}

function mapOverride(row) {
  if (!row) return null;
  return { ...row, amount: Number(row.amount), isActive: Boolean(row.isActive),
    overrideMode: row.adjustmentType === 'FIXED_OVERRIDE' ? 'REPLACE_BASE_PRICE' : row.adjustmentType === 'FIXED_ADD' ? 'ADD_ADJUSTMENT' : null,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt?.toISOString() ?? row.createdAt.toISOString() };
}

function projection(kind) {
  const config = RULES[kind];
  return [`CONVERT(varchar(20), ${config.id}) AS id`, ...Object.entries(config.columns).map(([key, [column]]) =>
    key === 'branchId' ? `CONVERT(varchar(20), ${column}) AS ${key}` : `${column} AS ${key}`),
  'created_at AS createdAt', 'updated_at AS updatedAt'].join(', ');
}

function bindRule(request, input, kind) {
  for (const [key, [column, type]] of Object.entries(RULES[kind].columns)) {
    const value = input[key];
    request.input(key, type, (key === 'effectiveFrom' || key === 'effectiveTo') && value !== null ? new Date(`${value}T00:00:00.000Z`) : value);
  }
  return request;
}

function conflict(message = 'An active rule with the same scope and priority overlaps this rule.') {
  return new HttpError(409, 'PRICING_RULE_CONFLICT', message);
}

export function createSqlAdminPricingRepository(pool) {
  const request = (transaction = null) => transaction ? new sql.Request(transaction) : pool.request();

  async function requirePermission(userId, permissions, transaction = null) {
    const result = await request(transaction).input('actorUserId', sql.BigInt, userId)
      .input('permissions', sql.NVarChar(500), JSON.stringify(permissions))
      .query(`SELECT TOP (1) 1 AS allowed FROM dbo.user_roles ur
        JOIN dbo.roles r ON r.role_id = ur.role_id
        JOIN dbo.role_permissions rp ON rp.role_id = r.role_id
        JOIN dbo.permissions p ON p.permission_id = rp.permission_id
        WHERE ur.user_id = @actorUserId AND ur.revoked_at IS NULL AND r.is_active = 1 AND r.scope_type = 'GLOBAL'
          AND p.permission_code IN (SELECT value FROM OPENJSON(@permissions));`);
    if (!result.recordset.length) throw new HttpError(403, 'PERMISSION_DENIED', 'Global showtime permissions are required for pricing management.');
  }

  async function write(operation) {
    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const result = await operation(transaction);
      await transaction.commit();
      return result;
    } catch (error) {
      await transaction.rollback().catch(() => {});
      if ([2601, 2627].includes(error.number)) throw conflict('A pricing rule with this code already exists.');
      if ([1205, 1222].includes(error.number)) throw new HttpError(409, 'PRICING_BUSY', 'Pricing data is being updated. Reload and try again.');
      if (error.number === 547) throw new HttpError(400, 'INVALID_INPUT', 'Pricing data violates a reference or validation constraint.');
      throw error;
    }
  }

  async function audit(transaction, userId, branchId, entityType, id, oldValue, newValue, at) {
    await request(transaction).input('actorUserId', sql.BigInt, userId).input('branchId', sql.BigInt, branchId)
      .input('entityType', sql.VarChar(100), entityType).input('entityId', sql.NVarChar(100), id)
      .input('action', sql.VarChar(50), oldValue ? 'PRICING_UPDATE' : 'PRICING_CREATE')
      .input('oldValue', sql.NVarChar(sql.MAX), oldValue ? JSON.stringify(oldValue) : null)
      .input('newValue', sql.NVarChar(sql.MAX), JSON.stringify(newValue)).input('at', sql.DateTime2, new Date(at))
      .query(`INSERT dbo.audit_logs (user_id, branch_id, action_code, entity_type, entity_id, old_values, new_values, created_at)
        VALUES (@actorUserId, @branchId, @action, @entityType, @entityId, @oldValue, @newValue, @at);`);
  }

  async function validateReferences(transaction, input, kind) {
    if (input.branchId !== null) {
      const branch = (await request(transaction).input('id', sql.BigInt, input.branchId)
        .query(`SELECT 1 AS valid FROM dbo.branches WHERE branch_id = @id AND status = 'ACTIVE';`)).recordset[0];
      if (!branch) throw new HttpError(400, 'INVALID_INPUT', 'branchId must reference an active branch.');
    }
    if (input.formatId !== null) {
      const format = (await request(transaction).input('id', sql.Int, input.formatId)
        .query(`SELECT 1 AS valid FROM dbo.screening_formats WHERE format_id = @id AND is_active = 1;`)).recordset[0];
      if (!format) throw new HttpError(400, 'INVALID_INPUT', 'formatId must reference an active screening format.');
    }
    if (kind === 'surcharge') {
      const seatType = (await request(transaction).input('code', sql.VarChar(30), input.seatTypeCode)
        .query(`SELECT seat_unit_count AS unitCount FROM dbo.seat_types WHERE type_code = @code AND is_active = 1;`)).recordset[0];
      if (!seatType) throw new HttpError(400, 'INVALID_INPUT', 'seatTypeCode must reference an active seat type.');
      if (input.pairPricingMode !== null && seatType.unitCount !== 2 && !['COUPLE', 'SWEETBOX'].includes(input.seatTypeCode)) {
        throw new HttpError(400, 'INVALID_INPUT', 'pairPricingMode is only valid for couple seat types.');
      }
    }
  }

  async function readRule(kind, id, transaction = null, lock = false) {
    const config = RULES[kind];
    const row = (await request(transaction).input('id', sql.BigInt, id)
      .query(`SELECT ${projection(kind)} FROM dbo.${config.table} ${lock ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} WHERE ${config.id} = @id;`)).recordset[0];
    return mapRule(row, kind);
  }

  async function assertNoConflict(transaction, kind, input, id = null) {
    if (!input.isActive) return;
    const config = RULES[kind];
    const scopeKeys = kind === 'base' ? ['branchId', 'formatId', 'screeningTypeCode', 'ticketTypeId', 'dayOfWeek'] : ['branchId', 'formatId', 'screeningTypeCode', 'seatTypeCode'];
    const scope = scopeKeys.map(key => {
      const column = config.columns[key][0];
      return `((${column} IS NULL AND @${key} IS NULL) OR ${column} = @${key})`;
    }).join(' AND ');
    const time = kind === 'base' ? `AND ((start_time IS NULL AND @startTime IS NULL) OR
      (start_time IS NOT NULL AND @startTime IS NOT NULL AND start_time < @endTime AND end_time > @startTime))` : '';
    const rows = await bindRule(request(transaction), input, kind).input('id', sql.BigInt, id)
      .query(`SELECT TOP (1) ${config.id} FROM dbo.${config.table} WITH (UPDLOCK, HOLDLOCK)
        WHERE is_active = 1 AND (@id IS NULL OR ${config.id} <> @id) AND priority = @priority AND ${scope}
          AND effective_from <= COALESCE(@effectiveTo, CONVERT(date, '9999-12-31'))
          AND COALESCE(effective_to, CONVERT(date, '9999-12-31')) >= @effectiveFrom ${time};`);
    if (rows.recordset.length) throw conflict();
  }

  async function saveRule({ userId, kind, id = null, input }, at) {
    return write(async transaction => {
      await requirePermission(userId, id ? ['showtime.update', 'showtime.create'] : ['showtime.create'], transaction);
      const current = id === null ? null : await readRule(kind, id, transaction, true);
      if (id !== null && !current) throw new HttpError(404, 'PRICING_RULE_NOT_FOUND', 'Pricing rule not found.');
      const merged = { ...current, ...input };
      assertPricingRule(merged, kind);
      await validateReferences(transaction, merged, kind);
      await assertNoConflict(transaction, kind, merged, id);
      const config = RULES[kind];
      const bound = bindRule(request(transaction), merged, kind).input('at', sql.DateTime2, new Date(at));
      let savedId = id;
      if (id === null) {
        const keys = Object.keys(config.columns);
        const inserted = await bound.query(`INSERT dbo.${config.table} (${keys.map(key => config.columns[key][0]).join(', ')}, created_at, updated_at)
          OUTPUT CONVERT(varchar(20), inserted.${config.id}) AS id VALUES (${keys.map(key => `@${key}`).join(', ')}, @at, @at);`);
        savedId = inserted.recordset[0].id;
      } else {
        await bound.input('id', sql.BigInt, id).query(`UPDATE dbo.${config.table} SET
          ${Object.entries(config.columns).map(([key, [column]]) => `${column} = @${key}`).join(', ')}, updated_at = @at WHERE ${config.id} = @id;`);
      }
      const saved = await readRule(kind, savedId, transaction);
      await audit(transaction, userId, saved.branchId, config.entity, savedId, current, saved, at);
      return saved;
    });
  }

  async function readOverrides(showtimeId, transaction = null) {
    return (await request(transaction).input('showtimeId', sql.BigInt, showtimeId)
      .query(`SELECT ${OVERRIDE_SELECT} FROM dbo.showtime_price_rules WHERE showtime_id = @showtimeId ORDER BY priority DESC, price_rule_id;`)).recordset.map(mapOverride);
  }

  async function readPromotionPolicy(id, transaction = null, lock = false) {
    const row = (await request(transaction).input('id', sql.BigInt, id)
      .query(`SELECT CONVERT(varchar(20), promo_code_id) AS id, CONVERT(varchar(20), branch_id) AS branchId,
        allowed_screening_types AS allowedScreeningTypes, allowed_seat_types AS allowedSeatTypes
        FROM dbo.promotion_codes ${lock ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} WHERE promo_code_id = @id;`)).recordset[0];
    if (!row) throw new HttpError(404, 'PROMOTION_NOT_FOUND', 'Promotion not found.');
    return { ...row, allowedScreeningTypes: row.allowedScreeningTypes === null ? null : JSON.parse(row.allowedScreeningTypes),
      allowedSeatTypes: row.allowedSeatTypes === null ? null : JSON.parse(row.allowedSeatTypes) };
  }

  return {
    async pricingOptions({ userId }) {
      await requirePermission(userId, READ_PERMISSIONS);
      const result = await request().query(`SELECT CONVERT(varchar(20), branch_id) AS id, branch_name AS name
        FROM dbo.branches WHERE status = 'ACTIVE' ORDER BY branch_name;
        SELECT format_id AS id, format_code AS code, format_name AS name FROM dbo.screening_formats WHERE is_active = 1 ORDER BY format_id;
        SELECT seat_type_id AS id, type_code AS code, type_name AS name, seat_unit_count AS unitCount FROM dbo.seat_types WHERE is_active = 1 ORDER BY display_order, seat_type_id;`);
      return { branches: result.recordsets[0], formats: result.recordsets[1], seatTypes: result.recordsets[2] };
    },
    async hasPricingPermission(userId, permissions) {
      try {
        await requirePermission(userId, permissions);
        return true;
      } catch (error) {
        if (error instanceof HttpError && error.status === 403) return false;
        throw error;
      }
    },
    async listPricingRules({ userId, kind, limit, after = null, branchId = null, isActive = null }) {
      await requirePermission(userId, READ_PERMISSIONS);
      const config = RULES[kind];
      const rows = await request().input('limit', sql.Int, limit).input('after', sql.BigInt, after)
        .input('branchId', sql.BigInt, branchId).input('isActive', sql.Bit, isActive)
        .query(`SELECT TOP (@limit) ${projection(kind)} FROM dbo.${config.table}
          WHERE (@after IS NULL OR ${config.id} > @after) AND (@branchId IS NULL OR branch_id = @branchId)
            AND (@isActive IS NULL OR is_active = @isActive) ORDER BY ${config.id};`);
      return rows.recordset.map(row => mapRule(row, kind));
    },
    async findPricingRule({ userId, kind, id }) {
      await requirePermission(userId, READ_PERMISSIONS);
      return readRule(kind, id);
    },
    savePricingRule: saveRule,
    async listPricingOverrides({ userId, showtimeId }) {
      await requirePermission(userId, READ_PERMISSIONS);
      return readOverrides(showtimeId);
    },
    async listPricingShowtimeSeats({ userId, showtimeId }, at) {
      await requirePermission(userId, READ_PERMISSIONS);
      const context = await readTicketPricingContext(() => pool.request(), showtimeId, at);
      return context.seats.map(({ showtimeSeatId, ...seat }) => ({ id: showtimeSeatId, ...seat }));
    },
    async savePricingOverride({ userId, showtimeId, id = null, input }, at) {
      return write(async transaction => {
        await requirePermission(userId, id ? ['showtime.update', 'showtime.create'] : ['showtime.create'], transaction);
        const showtime = (await request(transaction).input('id', sql.BigInt, showtimeId)
          .query(`SELECT CONVERT(varchar(20), branch_id) AS branchId FROM dbo.showtimes WITH (UPDLOCK, HOLDLOCK) WHERE showtime_id = @id;`)).recordset[0];
        if (!showtime) throw new HttpError(404, 'SHOWTIME_NOT_FOUND', 'Showtime not found.');
        const overrides = await readOverrides(showtimeId, transaction);
        const current = id === null ? null : overrides.find(row => row.id === id);
        if (id !== null && !current) throw new HttpError(404, 'PRICING_RULE_NOT_FOUND', 'Showtime override not found.');
        const merged = { ...current, ...input };
        const adjustmentType = merged.overrideMode === 'REPLACE_BASE_PRICE' ? 'FIXED_OVERRIDE' : merged.overrideMode === 'ADD_ADJUSTMENT' ? 'FIXED_ADD' : merged.adjustmentType;
        if (adjustmentType === 'FIXED_OVERRIDE' && merged.amount < 0) throw new HttpError(400, 'INVALID_INPUT', 'Replacement base price must not be negative.');
        if (!merged.reason?.trim()) throw new HttpError(400, 'INVALID_INPUT', 'A reason is required for the override.');
        if (merged.isActive && overrides.some(row => row.id !== id && row.isActive && row.adjustmentType === adjustmentType && row.priority === merged.priority)) throw conflict('An active showtime override of the same mode and priority already exists.');
        const bound = request(transaction).input('showtimeId', sql.BigInt, showtimeId).input('ruleCode', sql.VarChar(40), merged.ruleCode)
          .input('ruleName', sql.NVarChar(150), merged.ruleName).input('adjustmentType', sql.VarChar(20), adjustmentType)
          .input('amount', sql.Decimal(12, 2), merged.amount).input('reason', sql.NVarChar(1000), merged.reason)
          .input('priority', sql.SmallInt, merged.priority).input('isActive', sql.Bit, merged.isActive)
          .input('actorUserId', sql.BigInt, userId).input('at', sql.DateTime2, new Date(at));
        let savedId = id;
        if (id === null) {
          const inserted = await bound.query(`INSERT dbo.showtime_price_rules
            (showtime_id, rule_code, rule_name, adjustment_type, adjustment_value, priority, is_active, reason, updated_by_user_id, created_at, updated_at)
            OUTPUT CONVERT(varchar(20), inserted.price_rule_id) AS id
            VALUES (@showtimeId, @ruleCode, @ruleName, @adjustmentType, @amount, @priority, @isActive, @reason, @actorUserId, @at, @at);`);
          savedId = inserted.recordset[0].id;
        } else {
          await bound.input('id', sql.BigInt, id).query(`UPDATE dbo.showtime_price_rules SET rule_code = @ruleCode,
            rule_name = @ruleName, adjustment_type = @adjustmentType, adjustment_value = @amount, priority = @priority,
            is_active = @isActive, reason = @reason, updated_by_user_id = @actorUserId, updated_at = @at
            WHERE price_rule_id = @id AND showtime_id = @showtimeId;`);
        }
        const saved = (await readOverrides(showtimeId, transaction)).find(row => row.id === savedId);
        await audit(transaction, userId, showtime.branchId, 'SHOWTIME_PRICE_RULE', savedId, current, saved, at);
        return saved;
      });
    },
    async listPricingHistory({ userId, limit, after = null, branchId = null }) {
      await requirePermission(userId, READ_PERMISSIONS);
      const rows = await request().input('limit', sql.Int, limit).input('after', sql.BigInt, after).input('branchId', sql.BigInt, branchId)
        .query(`SELECT TOP (@limit) CONVERT(varchar(20), a.audit_log_id) AS id, CONVERT(varchar(20), a.user_id) AS userId,
          u.full_name AS userName, CONVERT(varchar(20), a.branch_id) AS branchId, a.action_code AS action,
          a.entity_type AS entityType, a.entity_id AS entityId, a.old_values AS oldValues, a.new_values AS newValues, a.created_at AS createdAt
          FROM dbo.audit_logs a LEFT JOIN dbo.users u ON u.user_id = a.user_id
          WHERE a.entity_type IN ('TICKET_PRICING_RULE', 'SEAT_SURCHARGE_RULE', 'SHOWTIME_PRICE_RULE', 'PROMOTION_PRICING_POLICY')
            AND (@after IS NULL OR a.audit_log_id > @after) AND (@branchId IS NULL OR a.branch_id = @branchId)
          ORDER BY a.audit_log_id;`);
      return rows.recordset.map(row => ({ ...row, oldValues: row.oldValues === null ? null : JSON.parse(row.oldValues),
        newValues: row.newValues === null ? null : JSON.parse(row.newValues), createdAt: row.createdAt.toISOString() }));
    },
    async findPromotionPricingPolicy({ userId, id }) {
      await requirePermission(userId, ['promotion.view', 'promotion.create', 'promotion.update']);
      return readPromotionPolicy(id);
    },
    async updatePromotionPricingPolicy({ userId, id, input }, at) {
      return write(async transaction => {
        await requirePermission(userId, ['promotion.create', 'promotion.update'], transaction);
        const current = await readPromotionPolicy(id, transaction, true);
        const merged = { ...current, ...input };
        if (merged.allowedSeatTypes !== null) {
          const missing = await request(transaction).input('codes', sql.NVarChar(1000), JSON.stringify(merged.allowedSeatTypes))
            .query(`SELECT value FROM OPENJSON(@codes) selection WHERE NOT EXISTS
              (SELECT 1 FROM dbo.seat_types st WHERE st.type_code = selection.value AND st.is_active = 1);`);
          if (missing.recordset.length) throw new HttpError(400, 'INVALID_INPUT', 'allowedSeatTypes must reference active seat types.');
        }
        await request(transaction).input('id', sql.BigInt, id)
          .input('screeningTypes', sql.NVarChar(500), merged.allowedScreeningTypes === null ? null : JSON.stringify(merged.allowedScreeningTypes))
          .input('seatTypes', sql.NVarChar(1000), merged.allowedSeatTypes === null ? null : JSON.stringify(merged.allowedSeatTypes))
          .input('at', sql.DateTime2, new Date(at))
          .query(`UPDATE dbo.promotion_codes SET allowed_screening_types = @screeningTypes, allowed_seat_types = @seatTypes,
            updated_at = @at WHERE promo_code_id = @id;`);
        const saved = await readPromotionPolicy(id, transaction);
        await audit(transaction, userId, saved.branchId, 'PROMOTION_PRICING_POLICY', id, current, saved, at);
        return saved;
      });
    },
  };
}
