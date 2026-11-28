import sql from 'mssql';
import { HttpError } from '../utils/validation.js';

const ASSIGNMENT_SELECT = `CONVERT(varchar(20), a.assignment_id) AS id, CONVERT(varchar(20), u.user_id) AS userId,
  u.full_name AS userName, u.email AS userEmail, u.phone AS userPhone,
  CONVERT(varchar(20), b.branch_id) AS branchId, b.branch_code AS branchCode, b.branch_name AS branchName,
  r.role_code AS roleCode, a.status, a.starts_at AS startsAt, a.ends_at AS endsAt, a.assigned_at AS assignedAt`;

function scope(permission, branch = null, globalOnly = false) {
  const assignment = globalOnly ? '' : `OR (r.scope_type = 'BRANCH' AND EXISTS (
    SELECT 1 FROM dbo.user_branch_assignments ua WHERE ua.user_id = ur.user_id AND ua.role_id = ur.role_id
      ${branch ? `AND ua.branch_id = ${branch}` : ''}
      AND ua.status = 'ACTIVE' AND ua.starts_at <= @at AND (ua.ends_at IS NULL OR ua.ends_at > @at)))`;
  return `EXISTS (SELECT 1 FROM dbo.user_roles ur JOIN dbo.roles r ON r.role_id = ur.role_id
    JOIN dbo.role_permissions rp ON rp.role_id = ur.role_id JOIN dbo.permissions p ON p.permission_id = rp.permission_id
    WHERE ur.user_id = @actorUserId AND ur.revoked_at IS NULL AND r.is_active = 1
      AND p.permission_code = '${permission}' AND (r.scope_type = 'GLOBAL' ${assignment}))`;
}

function mapAssignment(row) {
  if (!row) return null;
  return {
    id: row.id,
    user: { id: row.userId, name: row.userName, email: row.userEmail, phone: row.userPhone },
    branch: { id: row.branchId, code: row.branchCode, name: row.branchName },
    roleCode: row.roleCode,
    status: row.status,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt === null ? null : row.endsAt.toISOString(),
    assignedAt: row.assignedAt.toISOString(),
  };
}

function searchPattern(q) {
  return `%${q.replaceAll('~', '~~').replaceAll('%', '~%').replaceAll('_', '~_').replaceAll('[', '~[')}%`;
}

export function createSqlAdminStaffRepository(pool) {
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
      if ([2601, 2627].includes(error.number)) throw new HttpError(409, 'STAFF_ASSIGNMENT_CONFLICT', 'The assignment already exists.');
      if ([1205, 1222].includes(error.number)) throw new HttpError(409, 'STAFF_BUSY', 'Staff data is being updated. Reload and try again.');
      throw error;
    }
  }

  async function readAssignment({ userId, assignmentId }, at, transaction = null) {
    const row = (await request(userId, at, transaction).input('assignmentId', sql.BigInt, assignmentId)
      .query(`SELECT ${ASSIGNMENT_SELECT} FROM dbo.user_branch_assignments a
        JOIN dbo.users u ON u.user_id = a.user_id
        JOIN dbo.branches b ON b.branch_id = a.branch_id
        JOIN dbo.roles r ON r.role_id = a.role_id
        WHERE a.assignment_id = @assignmentId AND ${scope('staff.view', 'a.branch_id')};`)).recordset[0];
    return mapAssignment(row);
  }

  async function audit(transaction, userId, branchId, action, entityId, oldValue, newValue) {
    await new sql.Request(transaction).input('actorUserId', sql.BigInt, userId).input('branchId', sql.BigInt, branchId)
      .input('action', sql.VarChar(50), action).input('entityId', sql.NVarChar(100), entityId)
      .input('oldValue', sql.NVarChar(sql.MAX), oldValue === null ? null : JSON.stringify(oldValue))
      .input('newValue', sql.NVarChar(sql.MAX), JSON.stringify(newValue))
      .query(`INSERT dbo.audit_logs (user_id, branch_id, action_code, entity_type, entity_id, old_values, new_values)
        VALUES (@actorUserId, @branchId, @action, 'STAFF_ASSIGNMENT', @entityId, @oldValue, @newValue);`);
  }

  return {
    async hasStaffPermission(userId, permission, at) {
      if (permission !== 'staff.view') return false;
      return (await request(userId, at).query(`SELECT 1 AS allowed WHERE ${scope(permission)};`)).recordset.length > 0;
    },
    async staffOptions({ userId }, at) {
      const result = await request(userId, at).query(`SELECT r.role_code AS code, r.role_name AS name
        FROM dbo.roles r WHERE r.scope_type = 'BRANCH' AND r.is_active = 1 AND r.role_code IN ('MANAGER', 'STAFF') ORDER BY r.role_id;
        SELECT CONVERT(varchar(20), b.branch_id) AS id, b.branch_code AS code, b.branch_name AS name
        FROM dbo.branches b WHERE b.status = 'ACTIVE' AND ${scope('staff.view', 'b.branch_id')} ORDER BY b.branch_id;`);
      return { roles: result.recordsets[0], branches: result.recordsets[1] };
    },
    async listStaffAssignments({ userId, limit, after = null, branchId = null, status = null, roleCode = null, q = '' }, at) {
      const result = await request(userId, at).input('limit', sql.Int, limit).input('after', sql.BigInt, after)
        .input('branchId', sql.BigInt, branchId).input('status', sql.VarChar(20), status)
        .input('roleCode', sql.VarChar(30), roleCode).input('q', sql.NVarChar(250), q ? searchPattern(q) : null)
        .query(`SELECT TOP (@limit) ${ASSIGNMENT_SELECT}
          FROM dbo.user_branch_assignments a
          JOIN dbo.users u ON u.user_id = a.user_id
          JOIN dbo.branches b ON b.branch_id = a.branch_id
          JOIN dbo.roles r ON r.role_id = a.role_id
          WHERE ${scope('staff.view', 'a.branch_id')} AND (@after IS NULL OR a.assignment_id > @after)
            AND (@branchId IS NULL OR a.branch_id = @branchId)
            AND (@status IS NULL OR a.status = @status)
            AND (@roleCode IS NULL OR r.role_code = @roleCode)
            AND (@q IS NULL OR u.full_name LIKE @q ESCAPE '~' OR u.email LIKE @q ESCAPE '~' OR u.phone LIKE @q ESCAPE '~')
          ORDER BY a.assignment_id;`);
      return result.recordset.map(mapAssignment);
    },
    findStaffAssignmentById: readAssignment,
    createStaffAssignment({ userId, input: { email, branchId, roleCode, startsAt, endsAt } }, at) {
      return write(async (transaction) => {
        const permitted = await request(userId, at, transaction)
          .query(`SELECT 1 AS allowed WHERE ${scope('staff.view', null, true)} AND ${scope('staff.create', null, true)};`);
        if (!permitted.recordset.length) throw new HttpError(403, 'PERMISSION_DENIED', 'Global staff.view and staff.create are required.');
        const user = (await request(userId, at, transaction).input('email', sql.NVarChar(255), email)
          .query(`SELECT CONVERT(varchar(20), u.user_id) AS id, u.status FROM dbo.users u WITH (UPDLOCK, HOLDLOCK)
            WHERE u.email = @email;`)).recordset[0];
        if (!user) throw new HttpError(404, 'STAFF_USER_NOT_FOUND', 'No user account matches this email.');
        if (user.status !== 'ACTIVE') throw new HttpError(409, 'STAFF_USER_NOT_ELIGIBLE', 'The user account is not active.');
        const adminRole = await request(userId, at, transaction).input('targetUserId', sql.BigInt, user.id)
          .query(`SELECT TOP (1) 1 AS found FROM dbo.user_roles ur JOIN dbo.roles r ON r.role_id = ur.role_id
            WHERE ur.user_id = @targetUserId AND ur.revoked_at IS NULL AND r.is_active = 1 AND r.role_code = 'ADMIN';`);
        if (adminRole.recordset.length) throw new HttpError(409, 'STAFF_USER_NOT_ELIGIBLE', 'The user holds an active ADMIN role.');
        const role = (await request(userId, at, transaction).input('roleCode', sql.VarChar(30), roleCode)
          .query(`SELECT TOP (1) r.role_id FROM dbo.roles r
            WHERE r.role_code = @roleCode AND r.scope_type = 'BRANCH' AND r.is_active = 1;`)).recordset[0];
        if (!role) throw new HttpError(400, 'INVALID_INPUT', 'roleCode must reference an active branch role.');
        const conflictingRole = await request(userId, at, transaction).input('targetUserId', sql.BigInt, user.id)
          .input('roleId', sql.Int, role.role_id)
          .query(`SELECT TOP (1) 1 AS found FROM dbo.user_branch_assignments a JOIN dbo.roles r ON r.role_id = a.role_id
            WHERE a.user_id = @targetUserId AND a.status <> 'REVOKED' AND r.scope_type = 'BRANCH' AND r.role_id <> @roleId;`);
        if (conflictingRole.recordset.length) throw new HttpError(409, 'STAFF_ROLE_CONFLICT', 'The user already holds another branch role with a live assignment.');
        await request(userId, at, transaction).input('targetUserId', sql.BigInt, user.id).input('roleId', sql.Int, role.role_id)
          .query(`IF NOT EXISTS (SELECT 1 FROM dbo.user_roles ur WHERE ur.user_id = @targetUserId AND ur.role_id = @roleId AND ur.revoked_at IS NULL)
            INSERT dbo.user_roles (user_id, role_id, assigned_by) VALUES (@targetUserId, @roleId, @actorUserId);`);
        const branch = (await request(userId, at, transaction).input('branchId', sql.BigInt, branchId)
          .query(`SELECT TOP (1) b.status FROM dbo.branches b WHERE b.branch_id = @branchId;`)).recordset[0];
        if (!branch) throw new HttpError(404, 'BRANCH_NOT_FOUND', 'Branch not found.');
        if (branch.status !== 'ACTIVE') throw new HttpError(409, 'BRANCH_INACTIVE', 'The branch is not active.');
        const duplicate = await request(userId, at, transaction).input('targetUserId', sql.BigInt, user.id)
          .input('branchId', sql.BigInt, branchId)
          .query(`SELECT TOP (1) 1 AS found FROM dbo.user_branch_assignments WITH (UPDLOCK, HOLDLOCK)
            WHERE user_id = @targetUserId AND branch_id = @branchId AND status = 'ACTIVE';`);
        if (duplicate.recordset.length) throw new HttpError(409, 'STAFF_ASSIGNMENT_CONFLICT', 'The user already has an active assignment in this branch.');
        const inserted = await request(userId, at, transaction)
          .input('targetUserId', sql.BigInt, user.id).input('branchId', sql.BigInt, branchId).input('roleId', sql.Int, role.role_id)
          .input('startsAt', sql.DateTime2, new Date(startsAt)).input('endsAt', sql.DateTime2, endsAt === null ? null : new Date(endsAt))
          .query(`INSERT dbo.user_branch_assignments (user_id, branch_id, role_id, assigned_by, starts_at, ends_at, status)
            OUTPUT CONVERT(varchar(20), inserted.assignment_id) AS id
            VALUES (@targetUserId, @branchId, @roleId, @actorUserId, @startsAt, @endsAt, 'ACTIVE');`);
        const assignment = await readAssignment({ userId, assignmentId: inserted.recordset[0].id }, at, transaction);
        await audit(transaction, userId, branchId, 'STAFF_ASSIGNMENT_CREATE', assignment.id, null, assignment);
        return assignment;
      });
    },
    updateStaffAssignmentStatus({ userId, assignmentId, status }, at) {
      return write(async (transaction) => {
        const permitted = await request(userId, at, transaction)
          .query(`SELECT 1 AS allowed WHERE ${scope('staff.view', null, true)} AND ${scope('staff.update', null, true)};`);
        if (!permitted.recordset.length) throw new HttpError(403, 'PERMISSION_DENIED', 'Global staff.view and staff.update are required.');
        const locked = (await request(userId, at, transaction).input('assignmentId', sql.BigInt, assignmentId)
          .query(`SELECT TOP (1) a.status FROM dbo.user_branch_assignments a WITH (UPDLOCK, HOLDLOCK)
            WHERE a.assignment_id = @assignmentId AND ${scope('staff.view', 'a.branch_id')};`)).recordset[0];
        if (!locked) throw new HttpError(404, 'STAFF_ASSIGNMENT_NOT_FOUND', 'Staff assignment not found.');
        if (locked.status !== status) {
          if (locked.status === 'REVOKED') throw new HttpError(409, 'STAFF_ASSIGNMENT_INVALID', 'A revoked assignment cannot change status.');
          await request(userId, at, transaction).input('assignmentId', sql.BigInt, assignmentId).input('status', sql.VarChar(20), status)
            .query('UPDATE dbo.user_branch_assignments SET status = @status WHERE assignment_id = @assignmentId;');
          const assignment = await readAssignment({ userId, assignmentId }, at, transaction);
          await audit(transaction, userId, assignment.branch.id, 'STAFF_ASSIGNMENT_STATUS_UPDATE', assignment.id, { status: locked.status }, { status });
          return assignment;
        }
        return readAssignment({ userId, assignmentId }, at, transaction);
      });
    },
  };
}
