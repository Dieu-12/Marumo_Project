import sql from 'mssql';
import { HttpError } from '../utils/validation.js';

const CUSTOMER_SCOPE = `NOT EXISTS (SELECT 1 FROM dbo.user_roles ur
  JOIN dbo.roles r ON r.role_id = ur.role_id
  WHERE ur.user_id = u.user_id AND ur.revoked_at IS NULL AND r.is_active = 1
    AND r.role_code <> 'CUSTOMER')`;

const USER_SELECT = `CONVERT(varchar(20), u.user_id) AS id, u.full_name AS name, u.email, u.phone,
  u.status, u.email_verified_at AS emailVerifiedAt, u.locked_until AS lockedUntil,
  u.last_login_at AS lastLoginAt, u.created_at AS createdAt, u.updated_at AS updatedAt`;

function utc(value) {
  return value === null || value === undefined ? null : value.toISOString();
}

function mapUser(row) {
  if (!row) return null;
  return { ...row, emailVerifiedAt: utc(row.emailVerifiedAt), lockedUntil: utc(row.lockedUntil),
    lastLoginAt: utc(row.lastLoginAt), createdAt: utc(row.createdAt), updatedAt: utc(row.updatedAt) };
}

function notFound() {
  return new HttpError(404, 'USER_NOT_FOUND', 'Customer not found.');
}

export function createSqlAdminUserRepository(pool) {
  async function readCustomer(userId, transaction = null) {
    const row = (await (transaction ? new sql.Request(transaction) : pool.request())
      .input('userId', sql.BigInt, userId)
      .query(`SELECT ${USER_SELECT} FROM dbo.users u WHERE u.user_id = @userId AND ${CUSTOMER_SCOPE};`)).recordset[0];
    return mapUser(row);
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
      if ([1205, 1222].includes(error.number)) throw new HttpError(409, 'USER_BUSY', 'Customer data is being updated. Reload and try again.');
      throw error;
    }
  }

  async function audit(transaction, userId, targetId, oldStatus, newStatus) {
    await new sql.Request(transaction).input('actorUserId', sql.BigInt, userId)
      .input('entityId', sql.NVarChar(100), targetId).input('oldValue', sql.NVarChar(sql.MAX), JSON.stringify({ status: oldStatus }))
      .input('newValue', sql.NVarChar(sql.MAX), JSON.stringify({ status: newStatus }))
      .query(`INSERT dbo.audit_logs (user_id, action_code, entity_type, entity_id, old_values, new_values)
        VALUES (@actorUserId, 'USER_STATUS_UPDATE', 'USER', @entityId, @oldValue, @newValue);`);
  }

  return {
    async listCustomers({ limit, after = null, status = null, q = '' }) {
      const search = q ? `%${q.replaceAll('~', '~~').replaceAll('%', '~%').replaceAll('_', '~_').replaceAll('[', '~[')}%` : null;
      const result = await pool.request().input('limit', sql.Int, limit).input('after', sql.BigInt, after)
        .input('status', sql.VarChar(20), status).input('q', sql.NVarChar(250), search)
        .query(`SELECT TOP (@limit) ${USER_SELECT} FROM dbo.users u
          WHERE ${CUSTOMER_SCOPE} AND (@after IS NULL OR u.user_id > @after)
            AND (@status IS NULL OR u.status = @status)
            AND (@q IS NULL OR u.email LIKE @q ESCAPE '~' OR u.full_name LIKE @q ESCAPE '~'
              OR u.phone LIKE @q ESCAPE '~')
          ORDER BY u.user_id;`);
      return result.recordset.map(mapUser);
    },
    findCustomerById: readCustomer,
    updateCustomerStatus({ actorUserId, userId, status }, at) {
      return write(async (transaction) => {
        const locked = (await new sql.Request(transaction).input('userId', sql.BigInt, userId)
          .query(`SELECT u.status FROM dbo.users u WITH (UPDLOCK, HOLDLOCK)
            WHERE u.user_id = @userId AND ${CUSTOMER_SCOPE};`)).recordset[0];
        if (!locked) throw notFound();
        if (locked.status !== status) {
          if (locked.status === 'PENDING' && status === 'ACTIVE') {
            throw new HttpError(409, 'USER_STATUS_INVALID', 'A pending customer must verify the email before activation.');
          }
          await new sql.Request(transaction).input('userId', sql.BigInt, userId)
            .input('status', sql.VarChar(20), status).input('at', sql.DateTime2, new Date(at))
            .query(`UPDATE dbo.users SET status = @status, updated_at = @at WHERE user_id = @userId;`);
          await audit(transaction, actorUserId, String(userId), locked.status, status);
        }
        return readCustomer(userId, transaction);
      });
    },
  };
}
