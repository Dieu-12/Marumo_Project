import sql from 'mssql';
import { ADMIN_SETTING_DEFINITIONS } from '../utils/adminSettingsValidation.js';
import { HttpError } from '../utils/validation.js';

const SETTING_KEYS = Object.keys(ADMIN_SETTING_DEFINITIONS);

function utc(value) {
  return value === null || value === undefined ? null : value.toISOString();
}

function activeBranchNotFound() {
  return new HttpError(404, 'BRANCH_NOT_FOUND', 'Branch not found.');
}

export function createSqlAdminSettingsRepository(pool) {
  function queryRequest(transaction = null) {
    return transaction ? new sql.Request(transaction) : pool.request();
  }

  async function requireActiveBranch(branchId, transaction = null) {
    const branch = (await queryRequest(transaction).input('branchId', sql.BigInt, branchId)
      .query(`SELECT TOP (1) branch_id FROM dbo.branches WHERE branch_id = @branchId AND status = 'ACTIVE';`)).recordset[0];
    if (!branch) throw activeBranchNotFound();
  }

  async function hasCurrentGlobalPermission(transaction, actorUserId, permission) {
    const result = await queryRequest(transaction)
      .input('actorUserId', sql.BigInt, actorUserId)
      .input('permission', sql.VarChar(100), permission)
      .query(`SELECT TOP (1) 1 AS allowed FROM dbo.user_roles ur
        JOIN dbo.roles r ON r.role_id = ur.role_id
        JOIN dbo.role_permissions rp ON rp.role_id = r.role_id
        JOIN dbo.permissions p ON p.permission_id = rp.permission_id
        WHERE ur.user_id = @actorUserId AND ur.revoked_at IS NULL AND r.is_active = 1
          AND r.scope_type = 'GLOBAL' AND p.permission_code = @permission;`);
    return result.recordset.length > 0;
  }

  async function audit(transaction, actorUserId, branchId, key, actionCode, oldValue, newValue) {
    const entityType = branchId === null ? 'SYSTEM_SETTING' : 'BRANCH_SETTING';
    const entityId = branchId === null ? key : `${branchId}:${key}`;
    await queryRequest(transaction)
      .input('actorUserId', sql.BigInt, actorUserId)
      .input('branchId', sql.BigInt, branchId)
      .input('actionCode', sql.VarChar(50), actionCode)
      .input('entityType', sql.VarChar(100), entityType)
      .input('entityId', sql.NVarChar(100), entityId)
      .input('oldValue', sql.NVarChar(sql.MAX), JSON.stringify({ value: oldValue }))
      .input('newValue', sql.NVarChar(sql.MAX), JSON.stringify({ value: newValue }))
      .query(`INSERT dbo.audit_logs (user_id, branch_id, action_code, entity_type, entity_id, old_values, new_values)
        VALUES (@actorUserId, @branchId, @actionCode, @entityType, @entityId, @oldValue, @newValue);`);
  }

  async function readSettings(branchId, transaction = null) {
    const result = await queryRequest(transaction)
      .input('branchId', sql.BigInt, branchId)
      .input('holdKey', sql.VarChar(100), 'BOOKING_HOLD_MINUTES')
      .input('earnKey', sql.VarChar(100), 'LOYALTY_EARN_VND_PER_POINT')
      .input('redeemKey', sql.VarChar(100), 'LOYALTY_REDEEM_VND_PER_POINT')
      .query(`SELECT ss.setting_key AS [key],
          TRY_CONVERT(INT, CASE WHEN bs.branch_setting_id IS NULL THEN ss.setting_value ELSE bs.setting_value END) AS value,
          CASE WHEN bs.branch_setting_id IS NULL THEN ss.value_type ELSE bs.value_type END AS valueType,
          CASE WHEN bs.branch_setting_id IS NULL THEN 'SYSTEM' ELSE 'BRANCH' END AS source,
          CASE WHEN bs.branch_setting_id IS NULL THEN ss.updated_at ELSE bs.updated_at END AS updatedAt
        FROM dbo.system_settings ss
        LEFT JOIN dbo.branch_settings bs ON @branchId IS NOT NULL AND ss.setting_key = @holdKey
          AND bs.branch_id = @branchId AND bs.setting_key = ss.setting_key
        WHERE ss.setting_key IN (@holdKey, @earnKey, @redeemKey)
        ORDER BY ss.setting_key;`);
    if (result.recordset.length !== SETTING_KEYS.length) throw new Error('Required admin settings are missing.');
    const settings = result.recordset.map((row) => {
      const definition = ADMIN_SETTING_DEFINITIONS[row.key];
      const value = Number(row.value);
      if (!definition || row.valueType !== definition.valueType || !Number.isSafeInteger(value)
        || value < definition.minimum || value > definition.maximum) {
        throw new Error(`Stored ${row.key} value is invalid.`);
      }
      return {
        key: row.key,
        value,
        valueType: definition.valueType,
        source: row.source,
        updatedAt: utc(row.updatedAt),
      };
    });
    return { branchId, settings };
  }

  async function readSystemSetting(transaction, key) {
    const definition = ADMIN_SETTING_DEFINITIONS[key];
    const row = (await queryRequest(transaction)
      .input('key', sql.VarChar(100), key)
      .query(`SELECT TRY_CONVERT(INT, setting_value) AS value, value_type AS valueType FROM dbo.system_settings WITH (UPDLOCK, HOLDLOCK)
        WHERE setting_key = @key;`)).recordset[0];
    if (!row || row.valueType !== definition.valueType || !Number.isSafeInteger(Number(row.value))
      || Number(row.value) < definition.minimum || Number(row.value) > definition.maximum) {
      throw new Error(`Stored ${key} value is missing or invalid.`);
    }
    return Number(row.value);
  }

  async function readBranchSetting(transaction, branchId, key) {
    const definition = ADMIN_SETTING_DEFINITIONS[key];
    const row = (await queryRequest(transaction)
      .input('branchId', sql.BigInt, branchId)
      .input('key', sql.VarChar(100), key)
      .query(`SELECT TRY_CONVERT(INT, setting_value) AS value, value_type AS valueType FROM dbo.branch_settings WITH (UPDLOCK, HOLDLOCK)
        WHERE branch_id = @branchId AND setting_key = @key;`)).recordset[0];
    if (!row) return null;
    if (row.valueType !== definition.valueType || !Number.isSafeInteger(Number(row.value))
      || Number(row.value) < definition.minimum || Number(row.value) > definition.maximum) {
      throw new Error(`Stored branch ${key} value is invalid.`);
    }
    return Number(row.value);
  }

  async function updateSystemSetting(transaction, actorUserId, key, value, at) {
    const currentValue = await readSystemSetting(transaction, key);
    if (currentValue === value) return;
    const updated = await queryRequest(transaction)
      .input('key', sql.VarChar(100), key)
      .input('value', sql.NVarChar(100), String(value))
      .input('actorUserId', sql.BigInt, actorUserId)
      .input('at', sql.DateTime2, new Date(at))
      .query(`UPDATE dbo.system_settings SET setting_value = @value, updated_by = @actorUserId, updated_at = @at
        WHERE setting_key = @key AND value_type = 'INTEGER';`);
    if (updated.rowsAffected[0] !== 1) throw new Error(`Stored ${key} setting could not be updated.`);
    await audit(transaction, actorUserId, null, key, 'SYSTEM_SETTING_UPDATE', currentValue, value);
  }

  async function updateBranchSetting(transaction, actorUserId, branchId, key, value, at) {
    const currentValue = await readBranchSetting(transaction, branchId, key);
    if (currentValue === value) return;
    if (value === null) {
      if (currentValue === null) return;
      await queryRequest(transaction)
        .input('branchId', sql.BigInt, branchId)
        .input('key', sql.VarChar(100), key)
        .query(`DELETE dbo.branch_settings WHERE branch_id = @branchId AND setting_key = @key;`);
    } else if (currentValue === null) {
      const definition = ADMIN_SETTING_DEFINITIONS[key];
      await queryRequest(transaction)
        .input('branchId', sql.BigInt, branchId)
        .input('key', sql.VarChar(100), key)
        .input('value', sql.NVarChar(100), String(value))
        .input('description', sql.NVarChar(500), definition.label)
        .input('actorUserId', sql.BigInt, actorUserId)
        .input('at', sql.DateTime2, new Date(at))
        .query(`INSERT dbo.branch_settings (branch_id, setting_key, setting_value, value_type, description, updated_by, updated_at)
          VALUES (@branchId, @key, @value, 'INTEGER', @description, @actorUserId, @at);`);
    } else {
      const updated = await queryRequest(transaction)
        .input('branchId', sql.BigInt, branchId)
        .input('key', sql.VarChar(100), key)
        .input('value', sql.NVarChar(100), String(value))
        .input('actorUserId', sql.BigInt, actorUserId)
        .input('at', sql.DateTime2, new Date(at))
        .query(`UPDATE dbo.branch_settings SET setting_value = @value, value_type = 'INTEGER', updated_by = @actorUserId, updated_at = @at
          WHERE branch_id = @branchId AND setting_key = @key;`);
      if (updated.rowsAffected[0] !== 1) throw new Error(`Branch ${key} setting could not be updated.`);
    }
    await audit(transaction, actorUserId, branchId, key, 'BRANCH_SETTING_UPDATE', currentValue, value);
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
      if ([1205, 1222].includes(error.number)) throw new HttpError(409, 'SETTINGS_BUSY', 'Settings are being updated. Reload and try again.');
      throw error;
    }
  }

  return {
    async listAdminSettingBranches() {
      const result = await pool.request().query(`SELECT CONVERT(varchar(20), branch_id) AS id, branch_code AS code, branch_name AS name
        FROM dbo.branches WHERE status = 'ACTIVE' ORDER BY branch_id;`);
      return result.recordset;
    },
    async readAdminSettings({ branchId = null }) {
      if (branchId !== null) await requireActiveBranch(branchId);
      return readSettings(branchId);
    },
    updateAdminSettings({ actorUserId, branchId = null, settings }, at) {
      return write(async (transaction) => {
        const canView = await hasCurrentGlobalPermission(transaction, actorUserId, 'setting.view');
        const canUpdate = await hasCurrentGlobalPermission(transaction, actorUserId, 'setting.update');
        if (!canView || !canUpdate) throw new HttpError(403, 'PERMISSION_DENIED', 'You do not have permission for this action.');
        if (branchId !== null) await requireActiveBranch(branchId, transaction);
        for (const [key, value] of Object.entries(settings)) {
          if (branchId === null) await updateSystemSetting(transaction, actorUserId, key, value, at);
          else await updateBranchSetting(transaction, actorUserId, branchId, key, value, at);
        }
        return readSettings(branchId, transaction);
      });
    },
  };
}
