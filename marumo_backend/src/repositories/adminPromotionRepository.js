import sql from 'mssql';
import { HttpError } from '../utils/validation.js';
import { assertPromotionWindow, assertPromotionPercent } from '../utils/promotionValidation.js';

const PROMOTION_SELECT = `CONVERT(varchar(20), pc.promo_code_id) AS id, pc.promo_code AS code,
  pc.display_title AS title, pc.display_description AS description, pc.display_image_url AS imageUrl,
  pc.discount_type AS discountType, CONVERT(varchar(30), pc.discount_value) AS discountValue,
  CONVERT(varchar(30), pc.max_discount_amount) AS maxDiscountAmount,
  CONVERT(varchar(30), pc.min_order_amount) AS minOrderAmount,
  pc.max_uses AS maxUses, pc.max_uses_per_user AS maxUsesPerUser,
  pc.starts_at AS startsAt, pc.expires_at AS expiresAt, pc.is_active AS isActive,
  CASE
    WHEN pc.is_active = 0 THEN 'INACTIVE'
    WHEN pc.starts_at IS NOT NULL AND pc.starts_at > SYSDATETIME() THEN 'SCHEDULED'
    WHEN pc.expires_at IS NOT NULL AND pc.expires_at <= SYSDATETIME() THEN 'EXPIRED'
    ELSE 'ACTIVE'
  END AS status,
  CONVERT(varchar(20), b.branch_id) AS branchId, b.branch_code AS branchCode, b.branch_name AS branchName,
  pc.created_at AS createdAt, pc.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM dbo.promotion_redemptions pr
    WHERE pr.promo_code_id = pc.promo_code_id AND pr.redemption_status = 'ACTIVE') AS redeemedCount`;

function viewScope(rowScoped = true) {
  const rowCondition = rowScoped
    ? `(pc.branch_id IS NULL OR EXISTS (
      SELECT 1 FROM dbo.user_branch_assignments ua WHERE ua.user_id = ur.user_id AND ua.role_id = ur.role_id
        AND ua.branch_id = pc.branch_id
        AND ua.status = 'ACTIVE' AND ua.starts_at <= @at AND (ua.ends_at IS NULL OR ua.ends_at > @at)))`
    : `EXISTS (
      SELECT 1 FROM dbo.user_branch_assignments ua WHERE ua.user_id = ur.user_id AND ua.role_id = ur.role_id
        AND ua.status = 'ACTIVE' AND ua.starts_at <= @at AND (ua.ends_at IS NULL OR ua.ends_at > @at))`;
  const assignment = `(r.scope_type = 'BRANCH' AND ${rowCondition})`;
  return `EXISTS (SELECT 1 FROM dbo.user_roles ur JOIN dbo.roles r ON r.role_id = ur.role_id
    JOIN dbo.role_permissions rp ON rp.role_id = ur.role_id JOIN dbo.permissions p ON p.permission_id = rp.permission_id
    WHERE ur.user_id = @actorUserId AND ur.revoked_at IS NULL AND r.is_active = 1
      AND p.permission_code = 'promotion.view' AND (r.scope_type = 'GLOBAL' OR ${assignment}))`;
}

function globalScope(permission) {
  return `EXISTS (SELECT 1 FROM dbo.user_roles ur JOIN dbo.roles r ON r.role_id = ur.role_id
    JOIN dbo.role_permissions rp ON rp.role_id = ur.role_id JOIN dbo.permissions p ON p.permission_id = rp.permission_id
    WHERE ur.user_id = @actorUserId AND ur.revoked_at IS NULL AND r.is_active = 1
      AND r.scope_type = 'GLOBAL' AND p.permission_code = '${permission}')`;
}

function searchPattern(q) {
  return `%${q.replaceAll('~', '~~').replaceAll('%', '~%').replaceAll('_', '~_').replaceAll('[', '~[')}%`;
}

function businessIso(value) {
  return value === null || value === undefined ? null : `${value.toISOString().slice(0, 19)}+07:00`;
}

function utcIso(value) {
  return value === null || value === undefined ? null : value.toISOString();
}

function mapPromotion(row) {
  if (!row) return null;
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    description: row.description,
    imageUrl: row.imageUrl,
    discountType: row.discountType,
    discountValue: Number(row.discountValue),
    maxDiscountAmount: row.maxDiscountAmount === null ? null : Number(row.maxDiscountAmount),
    minOrderAmount: Number(row.minOrderAmount),
    maxUses: row.maxUses,
    maxUsesPerUser: row.maxUsesPerUser,
    startsAt: businessIso(row.startsAt),
    expiresAt: businessIso(row.expiresAt),
    isActive: Boolean(row.isActive),
    status: row.status,
    redeemedCount: Number(row.redeemedCount),
    branch: row.branchId ? { id: row.branchId, code: row.branchCode, name: row.branchName } : null,
    createdAt: utcIso(row.createdAt),
    updatedAt: utcIso(row.updatedAt),
  };
}

function canonicalPromotion(promotion) {
  return {
    code: promotion.code,
    title: promotion.title,
    description: promotion.description,
    imageUrl: promotion.imageUrl,
    discountType: promotion.discountType,
    discountValue: promotion.discountValue,
    maxDiscountAmount: promotion.maxDiscountAmount,
    minOrderAmount: promotion.minOrderAmount,
    maxUses: promotion.maxUses,
    maxUsesPerUser: promotion.maxUsesPerUser,
    startsAt: promotion.startsAt,
    expiresAt: promotion.expiresAt,
    isActive: promotion.isActive,
    branchId: promotion.branch ? promotion.branch.id : null,
  };
}

function snapshot(promotion) {
  return JSON.stringify(canonicalPromotion(promotion));
}

function notFound() {
  return new HttpError(404, 'PROMOTION_NOT_FOUND', 'Promotion not found.');
}

function currentFromRow(row) {
  return {
    title: row.title,
    description: row.description,
    imageUrl: row.imageUrl,
    discountType: row.discountType,
    discountValue: canonical(row.discountValue),
    maxDiscountAmount: canonical(row.maxDiscountAmount),
    minOrderAmount: canonical(row.minOrderAmount),
    maxUses: row.maxUses,
    maxUsesPerUser: row.maxUsesPerUser,
    startsAt: row.startsAt === null ? null : row.startsAt.toISOString().slice(0, 19),
    expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString().slice(0, 19),
    isActive: Boolean(row.isActive),
    branchId: row.branchId,
  };
}

function canonical(value) {
  if (value === null || value === undefined) return null;
  const [whole, fraction] = String(value).split('.');
  if (fraction === undefined) return whole;
  const trimmed = fraction.replace(/0+$/, '');
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export function createSqlAdminPromotionRepository(pool) {
  function request(userId, at, transaction = null) {
    return (transaction ? new sql.Request(transaction) : pool.request())
      .input('actorUserId', sql.BigInt, userId).input('at', sql.DateTime2, new Date(at));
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
      if ([2601, 2627].includes(error.number)) throw new HttpError(409, 'PROMOTION_CODE_TAKEN', 'The promo code already exists.');
      if ([1205, 1222].includes(error.number)) throw new HttpError(409, 'PROMOTION_BUSY', 'Promotion data is being updated. Reload and try again.');
      throw error;
    }
  }

  async function readPromotion({ userId, promoCodeId }, at, transaction = null) {
    const row = (await request(userId, at, transaction).input('promoCodeId', sql.BigInt, promoCodeId)
      .query(`SELECT ${PROMOTION_SELECT} FROM dbo.promotion_codes pc
        LEFT JOIN dbo.branches b ON b.branch_id = pc.branch_id
        WHERE pc.promo_code_id = @promoCodeId AND ${viewScope()};`)).recordset[0];
    return mapPromotion(row);
  }

  async function audit(transaction, userId, branchId, action, entityId, oldValue, newValue) {
    await new sql.Request(transaction).input('actorUserId', sql.BigInt, userId)
      .input('branchId', sql.BigInt, branchId).input('action', sql.VarChar(50), action)
      .input('entityId', sql.NVarChar(100), entityId)
      .input('oldValue', sql.NVarChar(sql.MAX), oldValue)
      .input('newValue', sql.NVarChar(sql.MAX), newValue)
      .query(`INSERT dbo.audit_logs (user_id, branch_id, action_code, entity_type, entity_id, old_values, new_values)
        VALUES (@actorUserId, @branchId, @action, 'PROMOTION_CODE', @entityId, @oldValue, @newValue);`);
  }

  async function requireActiveBranch(transaction, branchId) {
    const branch = (await new sql.Request(transaction).input('branchId', sql.BigInt, branchId)
      .query(`SELECT TOP (1) b.status FROM dbo.branches b WHERE b.branch_id = @branchId;`)).recordset[0];
    if (!branch) throw new HttpError(404, 'BRANCH_NOT_FOUND', 'Branch not found.');
    if (branch.status !== 'ACTIVE') throw new HttpError(409, 'BRANCH_INACTIVE', 'The branch is not active.');
  }

  return {
    async hasPromotionPermission(userId, permission, at) {
      if (permission !== 'promotion.view') return false;
      return (await request(userId, at).query(`SELECT 1 AS allowed WHERE ${viewScope(false)};`)).recordset.length > 0;
    },
    async listPromotions({ userId, limit, after = null, status = null, branchId = null, q = '' }, at) {
      const result = await request(userId, at).input('limit', sql.Int, limit).input('after', sql.BigInt, after)
        .input('status', sql.VarChar(20), status).input('branchId', sql.BigInt, branchId)
        .input('q', sql.NVarChar(250), q ? searchPattern(q) : null)
        .query(`SELECT TOP (@limit) ${PROMOTION_SELECT} FROM dbo.promotion_codes pc
          LEFT JOIN dbo.branches b ON b.branch_id = pc.branch_id
          WHERE ${viewScope()} AND (@after IS NULL OR pc.promo_code_id > @after)
            AND (@branchId IS NULL OR pc.branch_id = @branchId)
            AND (@q IS NULL OR pc.promo_code LIKE @q ESCAPE '~' OR pc.display_title LIKE @q ESCAPE '~')
            AND (@status IS NULL OR
              (@status = 'ACTIVE' AND pc.is_active = 1 AND (pc.starts_at IS NULL OR pc.starts_at <= SYSDATETIME()) AND (pc.expires_at IS NULL OR pc.expires_at > SYSDATETIME()))
              OR (@status = 'SCHEDULED' AND pc.is_active = 1 AND pc.starts_at > SYSDATETIME())
              OR (@status = 'EXPIRED' AND pc.is_active = 1 AND pc.expires_at <= SYSDATETIME())
              OR (@status = 'INACTIVE' AND pc.is_active = 0))
          ORDER BY pc.promo_code_id;`);
      return result.recordset.map(mapPromotion);
    },
    findPromotionById: readPromotion,
    createPromotion({ userId, input }, at) {
      return write(async (transaction) => {
        const permitted = await request(userId, at, transaction)
          .query(`SELECT 1 AS allowed WHERE ${globalScope('promotion.view')} AND ${globalScope('promotion.create')};`);
        if (!permitted.recordset.length) throw new HttpError(403, 'PERMISSION_DENIED', 'Global promotion.view and promotion.create are required.');
        if (input.branchId !== null) await requireActiveBranch(transaction, input.branchId);
        const taken = await request(userId, at, transaction).input('code', sql.VarChar(40), input.promoCode)
          .query(`SELECT TOP (1) 1 AS found FROM dbo.promotion_codes WITH (UPDLOCK, HOLDLOCK) WHERE promo_code = @code;`);
        if (taken.recordset.length) throw new HttpError(409, 'PROMOTION_CODE_TAKEN', 'The promo code already exists.');
        const inserted = await request(userId, at, transaction)
          .input('code', sql.VarChar(40), input.promoCode)
          .input('branchId', sql.BigInt, input.branchId)
          .input('discountType', sql.VarChar(10), input.discountType)
          .input('discountValue', sql.Decimal(14, 2), input.discountValue)
          .input('maxDiscountAmount', sql.Decimal(14, 2), input.maxDiscountAmount)
          .input('minOrderAmount', sql.Decimal(14, 2), input.minOrderAmount)
          .input('maxUses', sql.Int, input.maxUses)
          .input('maxUsesPerUser', sql.Int, input.maxUsesPerUser)
          .input('startsAt', sql.VarChar(30), input.startsAt)
          .input('expiresAt', sql.VarChar(30), input.expiresAt)
          .input('isActive', sql.Bit, input.isActive)
          .input('title', sql.NVarChar(150), input.title)
          .input('description', sql.NVarChar(1000), input.description)
          .input('imageUrl', sql.NVarChar(500), input.imageUrl)
          .query(`INSERT dbo.promotion_codes (promo_code, branch_id, discount_type, discount_value, max_discount_amount,
              min_order_amount, max_uses, max_uses_per_user, starts_at, expires_at, is_active,
              display_title, display_description, display_image_url)
            OUTPUT CONVERT(varchar(20), inserted.promo_code_id) AS id
            VALUES (@code, @branchId, @discountType, @discountValue, @maxDiscountAmount, @minOrderAmount,
              @maxUses, @maxUsesPerUser, CAST(@startsAt AS datetime2(0)), CAST(@expiresAt AS datetime2(0)), @isActive,
              @title, @description, @imageUrl);`);
        const promotion = await readPromotion({ userId, promoCodeId: inserted.recordset[0].id }, at, transaction);
        await audit(transaction, userId, input.branchId, 'PROMOTION_CREATE', promotion.id, null, snapshot(promotion));
        return promotion;
      });
    },
    updatePromotion({ userId, promoCodeId, fields }, at) {
      return write(async (transaction) => {
        const permitted = await request(userId, at, transaction)
          .query(`SELECT 1 AS allowed WHERE ${globalScope('promotion.view')} AND ${globalScope('promotion.update')};`);
        if (!permitted.recordset.length) throw new HttpError(403, 'PERMISSION_DENIED', 'Global promotion.view and promotion.update are required.');
        const row = (await request(userId, at, transaction).input('promoCodeId', sql.BigInt, promoCodeId)
          .query(`SELECT TOP (1) ${PROMOTION_SELECT} FROM dbo.promotion_codes pc WITH (UPDLOCK, HOLDLOCK)
            LEFT JOIN dbo.branches b ON b.branch_id = pc.branch_id
            WHERE pc.promo_code_id = @promoCodeId AND ${viewScope()};`)).recordset[0];
        if (!row) throw notFound();
        const current = currentFromRow(row);
        const merged = { ...current, ...fields };
        const changed = Object.keys(fields).some((key) => merged[key] !== current[key]);
        if (!changed) return mapPromotion(row);
        if (fields.branchId !== undefined && merged.branchId !== null && fields.branchId !== current.branchId) {
          await requireActiveBranch(transaction, merged.branchId);
        }
        assertPromotionWindow(merged.startsAt, merged.expiresAt);
        assertPromotionPercent(merged.discountType, merged.discountValue);
        const oldPromotion = mapPromotion(row);
        await request(userId, at, transaction)
          .input('promoCodeId', sql.BigInt, promoCodeId)
          .input('branchId', sql.BigInt, merged.branchId)
          .input('title', sql.NVarChar(150), merged.title)
          .input('description', sql.NVarChar(1000), merged.description)
          .input('imageUrl', sql.NVarChar(500), merged.imageUrl)
          .input('discountType', sql.VarChar(10), merged.discountType)
          .input('discountValue', sql.Decimal(14, 2), merged.discountValue)
          .input('maxDiscountAmount', sql.Decimal(14, 2), merged.maxDiscountAmount)
          .input('minOrderAmount', sql.Decimal(14, 2), merged.minOrderAmount)
          .input('maxUses', sql.Int, merged.maxUses)
          .input('maxUsesPerUser', sql.Int, merged.maxUsesPerUser)
          .input('startsAt', sql.VarChar(30), merged.startsAt)
          .input('expiresAt', sql.VarChar(30), merged.expiresAt)
          .input('isActive', sql.Bit, merged.isActive)
          .input('utcAt', sql.DateTime2, new Date(at))
          .query(`UPDATE dbo.promotion_codes SET display_title = @title, display_description = @description,
              display_image_url = @imageUrl, discount_type = @discountType, discount_value = @discountValue,
              max_discount_amount = @maxDiscountAmount, min_order_amount = @minOrderAmount,
              max_uses = @maxUses, max_uses_per_user = @maxUsesPerUser, starts_at = CAST(@startsAt AS datetime2(0)),
              expires_at = CAST(@expiresAt AS datetime2(0)), is_active = @isActive, branch_id = @branchId,
              updated_at = @utcAt
            WHERE promo_code_id = @promoCodeId;`);
        const promotion = await readPromotion({ userId, promoCodeId }, at, transaction);
        await audit(transaction, userId, promotion.branch ? promotion.branch.id : null, 'PROMOTION_UPDATE', promotion.id, snapshot(oldPromotion), snapshot(promotion));
        return promotion;
      });
    },
  };
}

const PUBLIC_PROMOTION_SELECT = `CONVERT(varchar(20), pc.promo_code_id) AS id, pc.promo_code AS code,
  pc.display_title AS title, pc.display_description AS description, pc.display_image_url AS imageUrl,
  pc.discount_type AS discountType, CONVERT(varchar(30), pc.discount_value) AS discountValue,
  CONVERT(varchar(30), pc.max_discount_amount) AS maxDiscountAmount,
  CONVERT(varchar(30), pc.min_order_amount) AS minOrderAmount,
  pc.starts_at AS startsAt, pc.expires_at AS expiresAt,
  CONVERT(varchar(20), b.branch_id) AS branchId, b.branch_code AS branchCode, b.branch_name AS branchName`;

function mapPublicPromotion(row) {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    description: row.description,
    imageUrl: row.imageUrl,
    discountType: row.discountType,
    discountValue: Number(row.discountValue),
    maxDiscountAmount: row.maxDiscountAmount === null ? null : Number(row.maxDiscountAmount),
    minOrderAmount: Number(row.minOrderAmount),
    startsAt: businessIso(row.startsAt),
    expiresAt: businessIso(row.expiresAt),
    branch: row.branchId ? { id: row.branchId, code: row.branchCode, name: row.branchName } : null,
  };
}

export function createSqlPublicPromotionRepository(pool) {
  return {
    async listPublicPromotions({ limit, after = null }) {
      const result = await pool.request().input('limit', sql.Int, limit).input('after', sql.BigInt, after)
        .query(`SELECT TOP (@limit) ${PUBLIC_PROMOTION_SELECT}
          FROM dbo.promotion_codes pc
          LEFT JOIN dbo.branches b ON b.branch_id = pc.branch_id
          WHERE pc.is_active = 1 AND pc.display_title <> N''
            AND (pc.starts_at IS NULL OR pc.starts_at <= SYSDATETIME())
            AND (pc.expires_at IS NULL OR pc.expires_at > SYSDATETIME())
            AND (@after IS NULL OR pc.promo_code_id > @after)
          ORDER BY pc.promo_code_id;`);
      return result.recordset.map(mapPublicPromotion);
    },
  };
}
