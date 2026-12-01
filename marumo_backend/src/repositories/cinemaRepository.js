import sql from 'mssql';
import { HttpError } from '../utils/validation.js';
import { formatSeatCode } from '../utils/cinemaValidation.js';
import { bookableShowtimeSql } from './showtimeEligibility.js';

const BRANCH_COLUMNS = {
  code: ['branch_code', sql.VarChar(20)],
  name: ['branch_name', sql.NVarChar(150)],
  phone: ['phone', sql.VarChar(20)],
  email: ['email', sql.NVarChar(255)],
  description: ['description', sql.NVarChar(1000)],
  status: ['status', sql.VarChar(20)],
};
const AUDITORIUM_COLUMNS = {
  code: ['auditorium_code', sql.VarChar(30)],
  name: ['auditorium_name', sql.NVarChar(100)],
  roomTypeId: ['room_type_id', sql.Int],
  description: ['description', sql.NVarChar(500)],
  screenWidth: ['screen_width', sql.Decimal(8, 2)],
  screenHeight: ['screen_height', sql.Decimal(8, 2)],
  isActive: ['is_active', sql.Bit],
};
const BRANCH_SELECT = `CONVERT(varchar(20), b.branch_id) AS id, b.branch_code AS code,
  b.branch_name AS name, b.phone, b.email, b.description, address.street_address AS address,
  address.address_detail AS addressDetail, province.unit_name AS city, address.latitude, address.longitude`;
const BRANCH_ADDRESS = `OUTER APPLY (SELECT TOP (1) ba.street_address, ba.address_detail,
    ba.ward_unit_id, ba.latitude, ba.longitude FROM dbo.branch_addresses ba
    WHERE ba.branch_id = b.branch_id ORDER BY ba.is_primary DESC, ba.address_id) address
  LEFT JOIN dbo.administrative_units ward ON ward.unit_id = address.ward_unit_id
  LEFT JOIN dbo.administrative_units province ON province.unit_id = ward.parent_unit_id`;
const AUDITORIUM_SELECT = `CONVERT(varchar(20), a.auditorium_id) AS id,
  CONVERT(varchar(20), a.branch_id) AS branchId, a.auditorium_code AS code, a.auditorium_name AS name,
  a.room_type_id AS roomTypeId, rt.type_name AS roomTypeName, a.description,
  a.screen_width AS screenWidth, a.screen_height AS screenHeight, a.is_active AS isActive,
  a.created_at AS createdAt, a.updated_at AS updatedAt,
  (SELECT af.format_id AS id FROM dbo.auditorium_screening_formats af
    WHERE af.auditorium_id = a.auditorium_id AND af.is_active = 1 ORDER BY af.format_id FOR JSON PATH) AS formats,
  (SELECT COUNT(*) FROM dbo.seats se JOIN dbo.seat_types ty ON ty.seat_type_id = se.seat_type_id AND ty.is_active = 1
    JOIN dbo.seat_layout_versions lv ON lv.auditorium_id = se.auditorium_id AND lv.version_status = 'PUBLISHED'
    JOIN dbo.seat_layout_version_seats ls ON ls.layout_version_id = lv.layout_version_id AND ls.seat_id = se.seat_id AND ls.is_enabled = 1
    WHERE se.auditorium_id = a.auditorium_id AND se.seat_status = 'ACTIVE') AS capacity`;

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

function mapBranch(row, admin = false) {
  if (!row) return null;
  const branch = { ...row, latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude) };
  if (admin) {
    branch.createdAt = row.createdAt.toISOString();
    branch.updatedAt = row.updatedAt.toISOString();
  }
  return branch;
}

function mapAuditorium(row) {
  if (!row) return null;
  const { formats, ...auditorium } = row;
  return { ...auditorium, isActive: Boolean(row.isActive), formatIds: JSON.parse(formats).map((format) => format.id),
    screenWidth: row.screenWidth === null ? null : Number(row.screenWidth), screenHeight: row.screenHeight === null ? null : Number(row.screenHeight),
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

function notFound(entity) {
  const labels = { BRANCH: 'Branch', AUDITORIUM: 'Auditorium', SEAT: 'Seat' };
  return new HttpError(404, `${entity}_NOT_FOUND`, `${labels[entity] || entity} not found.`);
}

function bind(request, input, columns) {
  for (const [key, value] of Object.entries(input)) request.input(key, columns[key][1], value);
  return request;
}

function bindSeatIdParams(sqlRequest, seatIds) {
  return seatIds.map((id, index) => {
    sqlRequest.input(`seatId${index}`, sql.BigInt, id);
    return `@seatId${index}`;
  }).join(',');
}

function mapSeat(row) {
  return {
    id: row.id,
    auditoriumId: row.auditoriumId,
    code: row.code,
    rowLabel: row.rowLabel,
    seatNumber: row.seatNumber,
    seatTypeId: row.seatTypeId,
    seatTypeCode: row.seatTypeCode,
    seatTypeName: row.seatTypeName,
    unitCount: row.unitCount,
    seatStatus: row.seatStatus,
    rowPosition: row.rowPosition,
    columnPosition: row.columnPosition,
    isEnabled: Boolean(row.isEnabled),
    hasActiveBooking: Boolean(row.hasActiveBooking),
    hasHistory: Boolean(row.hasHistory),
  };
}

export function createSqlCinemaRepository(pool) {
  function request(userId, at, transaction = null) {
    return (transaction ? new sql.Request(transaction) : pool.request())
      .input('actorUserId', sql.BigInt, userId).input('at', sql.DateTime2, new Date(at));
  }

  async function write(entity, operation) {
    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const result = await operation(transaction);
      await transaction.commit();
      return result;
    } catch (error) {
      await transaction.rollback().catch(() => {});
      if ([2601, 2627].includes(error.number)) {
        throw new HttpError(409, `${entity}_CONFLICT`, entity === 'SEAT' ? 'A seat with the same code, row/number, or grid position already exists.' : 'The code already exists.');
      }
      if ([1205, 1222].includes(error.number)) throw new HttpError(409, 'CINEMA_BUSY', 'Cinema data is being updated. Reload and try again.');
      throw error;
    }
  }

  async function readBranch({ userId, branchId }, at, transaction = null, writable = false) {
    const row = (await request(userId, at, transaction).input('branchId', sql.BigInt, branchId)
      .query(`SELECT ${BRANCH_SELECT}, b.status, b.created_at AS createdAt, b.updated_at AS updatedAt
        FROM dbo.branches b ${writable ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} ${BRANCH_ADDRESS}
        WHERE b.branch_id = @branchId AND ${scope('branch.view', 'b.branch_id')}
          ${writable ? `AND ${scope('branch.update', 'b.branch_id')}` : ''};`)).recordset[0];
    return mapBranch(row, true);
  }

  async function readAuditorium({ userId, branchId, auditoriumId }, at, transaction = null) {
    const row = (await request(userId, at, transaction).input('branchId', sql.BigInt, branchId).input('auditoriumId', sql.BigInt, auditoriumId)
      .query(`SELECT ${AUDITORIUM_SELECT} FROM dbo.auditoriums a ${transaction ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
        JOIN dbo.room_types rt ON rt.room_type_id = a.room_type_id
        WHERE a.auditorium_id = @auditoriumId AND a.branch_id = @branchId AND ${scope('branch.view', 'a.branch_id')};`)).recordset[0];
    return mapAuditorium(row);
  }

  async function audit(transaction, userId, branchId, action, entity, oldValue, newValue) {
    await new sql.Request(transaction).input('actorUserId', sql.BigInt, userId).input('branchId', sql.BigInt, branchId)
      .input('action', sql.VarChar(50), action).input('entity', sql.VarChar(100), entity)
      .input('entityId', sql.NVarChar(100), newValue.id).input('oldValue', sql.NVarChar(sql.MAX), oldValue === null ? null : JSON.stringify(oldValue))
      .input('newValue', sql.NVarChar(sql.MAX), JSON.stringify(newValue))
      .query(`INSERT dbo.audit_logs (user_id, branch_id, action_code, entity_type, entity_id, old_values, new_values)
        VALUES (@actorUserId, @branchId, @action, @entity, @entityId, @oldValue, @newValue);`);
  }

  async function futureShowtimes(transaction, branchId, auditoriumId, at) {
    return (await new sql.Request(transaction).input('branchId', sql.BigInt, branchId)
      .input('auditoriumId', sql.BigInt, auditoriumId).input('at', sql.DateTime2, new Date(at))
      .query(`SELECT TOP (1) 1 AS found FROM dbo.showtimes s WITH (UPDLOCK, HOLDLOCK)
        JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
        WHERE s.branch_id = @branchId AND (@auditoriumId IS NULL OR s.auditorium_id = @auditoriumId)
          AND s.end_at > @at AND st.status_code NOT IN ('CANCELLED', 'COMPLETED');`)).recordset.length > 0;
  }

  async function validateRoomReferences(transaction, input) {
    if ('roomTypeId' in input) {
      const found = await new sql.Request(transaction).input('roomTypeId', sql.Int, input.roomTypeId)
        .query('SELECT room_type_id FROM dbo.room_types WHERE room_type_id = @roomTypeId AND is_active = 1;');
      if (!found.recordset.length) throw new HttpError(400, 'INVALID_INPUT', 'roomTypeId must reference an active room type.');
    }
    if ('formatIds' in input) {
      const query = new sql.Request(transaction);
      input.formatIds.forEach((id, index) => query.input(`format${index}`, sql.Int, id));
      const found = await query.query(`SELECT format_id FROM dbo.screening_formats
        WHERE format_id IN (${input.formatIds.map((_, index) => `@format${index}`).join(',')}) AND is_active = 1;`);
      if (found.recordset.length !== input.formatIds.length) throw new HttpError(400, 'INVALID_INPUT', 'formatIds must reference active formats.');
    }
  }

  async function saveFormats(transaction, auditoriumId, formatIds) {
    await new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId)
      .query('UPDATE dbo.auditorium_screening_formats SET is_active = 0 WHERE auditorium_id = @auditoriumId;');
    for (const formatId of formatIds) {
      await new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId).input('formatId', sql.Int, formatId)
        .query(`UPDATE dbo.auditorium_screening_formats SET is_active = 1 WHERE auditorium_id = @auditoriumId AND format_id = @formatId;
          IF @@ROWCOUNT = 0 INSERT dbo.auditorium_screening_formats (auditorium_id, format_id) VALUES (@auditoriumId, @formatId);`);
    }
  }

  async function ensurePublishedLayout(transaction, auditoriumId, auditoriumName, userId) {
    const existingLayout = (await new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId)
      .query('SELECT layout_id AS layoutId FROM dbo.seat_layouts WITH (UPDLOCK, HOLDLOCK) WHERE auditorium_id = @auditoriumId;')).recordset[0];
    const layoutId = existingLayout
      ? String(existingLayout.layoutId)
      : (await new sql.Request(transaction)
        .input('auditoriumId', sql.BigInt, auditoriumId)
        .input('layoutName', sql.NVarChar(150), `Layout ${auditoriumName}`)
        .query('INSERT dbo.seat_layouts (auditorium_id, layout_name) OUTPUT CONVERT(varchar(20), inserted.layout_id) AS layoutId VALUES (@auditoriumId, @layoutName);')).recordset[0].layoutId;
    const published = (await new sql.Request(transaction).input('layoutId', sql.BigInt, layoutId)
      .query(`SELECT TOP (1) CONVERT(varchar(20), layout_version_id) AS layoutVersionId
        FROM dbo.seat_layout_versions WITH (UPDLOCK, HOLDLOCK)
        WHERE layout_id = @layoutId AND version_status = 'PUBLISHED';`)).recordset[0];
    if (published) return { layoutId, layoutVersionId: published.layoutVersionId };
    const nextVersion = (await new sql.Request(transaction).input('layoutId', sql.BigInt, layoutId)
      .query('SELECT ISNULL(MAX(version_number), 0) + 1 AS nextVersion FROM dbo.seat_layout_versions WHERE layout_id = @layoutId;')).recordset[0].nextVersion;
    const insertedVersion = (await new sql.Request(transaction)
      .input('layoutId', sql.BigInt, layoutId)
      .input('auditoriumId', sql.BigInt, auditoriumId)
      .input('versionNumber', sql.Int, nextVersion)
      .input('createdBy', sql.BigInt, userId)
      .query(`INSERT dbo.seat_layout_versions (layout_id, auditorium_id, version_number, version_name, version_status, total_seats, effective_from, created_by, published_at)
        OUTPUT CONVERT(varchar(20), inserted.layout_version_id) AS layoutVersionId
        VALUES (@layoutId, @auditoriumId, @versionNumber, N'Layout chính', 'PUBLISHED', 0, SYSUTCDATETIME(), @createdBy, SYSUTCDATETIME());`)).recordset[0];
    return { layoutId, layoutVersionId: insertedVersion.layoutVersionId };
  }

  async function refreshLayoutTotalSeats(transaction, auditoriumId, layoutVersionId) {
    await new sql.Request(transaction)
      .input('auditoriumId', sql.BigInt, auditoriumId)
      .input('layoutVersionId', sql.BigInt, layoutVersionId)
      .query(`UPDATE dbo.seat_layout_versions
        SET total_seats = (
          SELECT COUNT(*) FROM dbo.seats s
          JOIN dbo.seat_types st ON st.seat_type_id = s.seat_type_id AND st.is_active = 1
          JOIN dbo.seat_layout_version_seats ls ON ls.layout_version_id = @layoutVersionId AND ls.seat_id = s.seat_id
          WHERE s.auditorium_id = @auditoriumId AND s.seat_status = 'ACTIVE' AND ls.is_enabled = 1
        )
        WHERE layout_version_id = @layoutVersionId;`);
  }

  async function assertValidSeatType(transaction, seatTypeId) {
    const row = (await new sql.Request(transaction).input('seatTypeId', sql.Int, seatTypeId)
      .query('SELECT seat_type_id AS id, type_code AS code, seat_unit_count AS unitCount FROM dbo.seat_types WHERE seat_type_id = @seatTypeId AND is_active = 1;')).recordset[0];
    if (!row) throw new HttpError(400, 'INVALID_INPUT', 'seatTypeId must reference an active seat type.');
    return row;
  }

  async function assertNoActiveSeatBookings(transaction, auditoriumId, seatIds, at) {
    const req = new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId).input('at', sql.DateTime2, new Date(at));
    const placeholders = bindSeatIdParams(req, seatIds);
    const row = (await req.query(`SELECT TOP (1) s.seat_code AS seatCode
      FROM dbo.seats s
      JOIN dbo.showtime_seats ss WITH (UPDLOCK, HOLDLOCK) ON ss.seat_id = s.seat_id
      JOIN dbo.showtimes sh ON sh.showtime_id = ss.showtime_id
      JOIN dbo.showtime_statuses st ON st.status_id = sh.status_id
      WHERE s.auditorium_id = @auditoriumId
        AND s.seat_id IN (${placeholders})
        AND sh.end_at > @at
        AND st.status_code NOT IN ('CANCELLED', 'COMPLETED')
        AND ss.seat_status IN ('HELD', 'BOOKED', 'SOLD');`)).recordset[0];
    if (row) throw new HttpError(409, 'SEAT_IN_USE', `Seat ${row.seatCode} has active holds or bookings in upcoming showtimes.`);
  }

  async function syncFutureShowtimeSeats(transaction, auditoriumId, layoutVersionId, seatIds, at) {
    if (!seatIds.length) return;
    const updateReq = new sql.Request(transaction)
      .input('auditoriumId', sql.BigInt, auditoriumId)
      .input('layoutVersionId', sql.BigInt, layoutVersionId)
      .input('at', sql.DateTime2, new Date(at));
    const updatePlaceholders = bindSeatIdParams(updateReq, seatIds);
    await updateReq.query(`UPDATE ss
      SET
        ss.seat_status = CASE
          WHEN s.seat_status <> 'ACTIVE' OR ISNULL(lvs.is_enabled, 0) = 0 OR stp.is_active = 0 THEN
            CASE WHEN ss.seat_status = 'AVAILABLE' THEN 'UNAVAILABLE' ELSE ss.seat_status END
          WHEN ss.seat_status = 'UNAVAILABLE' AND NOT EXISTS (
            SELECT 1 FROM dbo.seat_unavailability u
            WHERE u.seat_id = s.seat_id AND u.status = 'ACTIVE'
              AND u.start_at < sh.end_at AND (u.end_at IS NULL OR u.end_at > sh.start_at)
          ) THEN 'AVAILABLE'
          ELSE ss.seat_status
        END,
        ss.base_price = sh.base_ticket_price,
        ss.final_price = sh.base_ticket_price,
        ss.updated_at = SYSUTCDATETIME()
      FROM dbo.showtime_seats ss
      JOIN dbo.showtimes sh ON sh.showtime_id = ss.showtime_id
      JOIN dbo.showtime_statuses st ON st.status_id = sh.status_id
      JOIN dbo.seats s ON s.seat_id = ss.seat_id
      JOIN dbo.seat_types stp ON stp.seat_type_id = s.seat_type_id
      LEFT JOIN dbo.seat_layout_version_seats lvs ON lvs.layout_version_id = @layoutVersionId AND lvs.seat_id = s.seat_id
      WHERE ss.auditorium_id = @auditoriumId
        AND s.seat_id IN (${updatePlaceholders})
        AND sh.end_at > @at
        AND st.status_code NOT IN ('CANCELLED', 'COMPLETED')
        AND ss.seat_status IN ('AVAILABLE', 'UNAVAILABLE')
        AND NOT EXISTS (SELECT 1 FROM dbo.booking_seats bs WHERE bs.showtime_seat_id = ss.showtime_seat_id)
        AND NOT EXISTS (SELECT 1 FROM dbo.seat_holds shd WHERE shd.showtime_seat_id = ss.showtime_seat_id);`);
    const insertReq = new sql.Request(transaction)
      .input('auditoriumId', sql.BigInt, auditoriumId)
      .input('layoutVersionId', sql.BigInt, layoutVersionId)
      .input('at', sql.DateTime2, new Date(at));
    const insertPlaceholders = bindSeatIdParams(insertReq, seatIds);
    await insertReq.query(`INSERT INTO dbo.showtime_seats (auditorium_id, showtime_id, seat_id, seat_status, base_price, final_price)
      SELECT sh.auditorium_id, sh.showtime_id, s.seat_id,
        CASE WHEN EXISTS (
          SELECT 1 FROM dbo.seat_unavailability u
          WHERE u.seat_id = s.seat_id AND u.status = 'ACTIVE'
            AND u.start_at < sh.end_at AND (u.end_at IS NULL OR u.end_at > sh.start_at)
        ) THEN 'UNAVAILABLE' ELSE 'AVAILABLE' END,
        sh.base_ticket_price,
        sh.base_ticket_price
      FROM dbo.showtimes sh
      JOIN dbo.showtime_statuses st ON st.status_id = sh.status_id
      JOIN dbo.seats s ON s.auditorium_id = sh.auditorium_id
      JOIN dbo.seat_types stp ON stp.seat_type_id = s.seat_type_id AND stp.is_active = 1
      JOIN dbo.seat_layout_version_seats lvs ON lvs.layout_version_id = @layoutVersionId AND lvs.seat_id = s.seat_id AND lvs.is_enabled = 1
      WHERE sh.auditorium_id = @auditoriumId
        AND sh.end_at > @at
        AND st.status_code NOT IN ('CANCELLED', 'COMPLETED')
        AND s.seat_id IN (${insertPlaceholders})
        AND s.seat_status = 'ACTIVE'
        AND NOT EXISTS (
          SELECT 1 FROM dbo.showtime_seats ss
          WHERE ss.showtime_id = sh.showtime_id AND ss.seat_id = s.seat_id
        );`);
  }

  async function readAuditoriumSeatsData({ userId, branchId, auditoriumId }, at, transaction = null) {
    const auditorium = await readAuditorium({ userId, branchId, auditoriumId }, at, transaction);
    if (!auditorium) throw notFound('AUDITORIUM');
    const result = await request(userId, at, transaction)
      .input('auditoriumId', sql.BigInt, auditoriumId)
      .query(`SELECT seat_type_id AS id, type_code AS code, type_name AS name, description,
          seat_unit_count AS unitCount, display_order AS displayOrder
        FROM dbo.seat_types WHERE is_active = 1 ORDER BY display_order, seat_type_id;
        SELECT TOP (1)
          CONVERT(varchar(20), sl.layout_id) AS layoutId,
          sl.layout_name AS layoutName,
          CONVERT(varchar(20), lv.layout_version_id) AS layoutVersionId,
          lv.version_number AS versionNumber,
          lv.version_name AS versionName,
          lv.version_status AS versionStatus,
          lv.total_seats AS totalSeats
        FROM dbo.seat_layouts sl
        JOIN dbo.seat_layout_versions lv ON lv.layout_id = sl.layout_id
        WHERE sl.auditorium_id = @auditoriumId AND lv.version_status = 'PUBLISHED'
        ORDER BY lv.layout_version_id DESC;
        SELECT
          CONVERT(varchar(20), s.seat_id) AS id,
          CONVERT(varchar(20), s.auditorium_id) AS auditoriumId,
          s.seat_code AS code,
          s.row_label AS rowLabel,
          s.seat_number AS seatNumber,
          s.seat_type_id AS seatTypeId,
          st.type_code AS seatTypeCode,
          st.type_name AS seatTypeName,
          st.seat_unit_count AS unitCount,
          s.seat_status AS seatStatus,
          lvs.row_position AS rowPosition,
          lvs.column_position AS columnPosition,
          CONVERT(bit, COALESCE(lvs.is_enabled, CASE WHEN s.seat_status = 'ACTIVE' THEN 1 ELSE 0 END)) AS isEnabled,
          CONVERT(bit, CASE WHEN EXISTS (
            SELECT 1 FROM dbo.showtime_seats ss
            JOIN dbo.showtimes sh ON sh.showtime_id = ss.showtime_id
            JOIN dbo.showtime_statuses shs ON shs.status_id = sh.status_id
            WHERE ss.seat_id = s.seat_id
              AND sh.end_at > @at
              AND shs.status_code NOT IN ('CANCELLED', 'COMPLETED')
              AND ss.seat_status IN ('HELD', 'BOOKED', 'SOLD')
          ) THEN 1 ELSE 0 END) AS hasActiveBooking,
          CONVERT(bit, CASE WHEN EXISTS (
            SELECT 1 FROM dbo.showtime_seats ss
            JOIN dbo.showtimes sh ON sh.showtime_id = ss.showtime_id
            JOIN dbo.showtime_statuses shs ON shs.status_id = sh.status_id
            WHERE ss.seat_id = s.seat_id
              AND (
                sh.end_at <= @at
                OR shs.status_code IN ('CANCELLED', 'COMPLETED')
                OR ss.seat_status IN ('HELD', 'BOOKED', 'SOLD')
                OR EXISTS (SELECT 1 FROM dbo.booking_seats bs WHERE bs.showtime_seat_id = ss.showtime_seat_id)
                OR EXISTS (SELECT 1 FROM dbo.seat_holds shd WHERE shd.showtime_seat_id = ss.showtime_seat_id)
              )
          ) OR EXISTS (
            SELECT 1 FROM dbo.seat_unavailability su WHERE su.seat_id = s.seat_id
          ) THEN 1 ELSE 0 END) AS hasHistory
        FROM dbo.seats s
        JOIN dbo.seat_types st ON st.seat_type_id = s.seat_type_id
        LEFT JOIN dbo.seat_layout_versions lv
          ON lv.auditorium_id = s.auditorium_id AND lv.version_status = 'PUBLISHED'
        LEFT JOIN dbo.seat_layout_version_seats lvs
          ON lvs.layout_version_id = lv.layout_version_id AND lvs.seat_id = s.seat_id
        WHERE s.auditorium_id = @auditoriumId
        ORDER BY COALESCE(lvs.row_position, 2147483647), s.row_label,
          COALESCE(lvs.column_position, s.seat_number - 1), s.seat_number, s.seat_id;`);
    return {
      auditorium,
      seatTypes: result.recordsets[0],
      layout: result.recordsets[1][0] || null,
      seats: result.recordsets[2].map(mapSeat),
    };
  }

  function analyzeExistingSeatGrid(existingRows) {
    const rowPosByLabel = new Map();
    const rowGroups = new Map();
    const occupiedCells = new Set();
    let maxRowPos = -1;
    let baseCol = existingRows.length ? Number.MAX_SAFE_INTEGER : 0;

    for (const row of existingRows) {
      const col = row.columnPosition !== null && row.columnPosition !== undefined ? row.columnPosition : Math.max(0, row.seatNumber - 1);
      baseCol = Math.min(baseCol, col);
      if (row.rowPosition !== null && row.rowPosition !== undefined) {
        maxRowPos = Math.max(maxRowPos, row.rowPosition);
        if (!rowPosByLabel.has(row.rowLabel)) rowPosByLabel.set(row.rowLabel, row.rowPosition);
      }
      const groupKey = row.rowPosition !== null && row.rowPosition !== undefined ? `pos:${row.rowPosition}` : `label:${row.rowLabel}`;
      if (!rowGroups.has(groupKey)) {
        rowGroups.set(groupKey, { rowPosition: row.rowPosition, rowLabel: row.rowLabel, seats: [] });
      }
      rowGroups.get(groupKey).seats.push({
        seatId: row.seatId,
        seatNumber: row.seatNumber,
        col,
        span: Math.max(1, Number(row.unitCount) || (row.seatTypeCode === 'COUPLE' ? 2 : 1)),
      });
    }
    if (!Number.isFinite(baseCol)) baseCol = 0;

    const rowEndByPos = new Map();
    const widthCounts = new Map();

    const hasOverlap = (tracks, startCol, span) => {
      for (let offset = 0; offset < span; offset += 1) {
        if (tracks.has(startCol + offset)) return true;
      }
      return false;
    };

    for (const group of rowGroups.values()) {
      group.seats.sort((left, right) => left.col - right.col || left.seatNumber - right.seatNumber || Number(left.seatId) - Number(right.seatId));
      const rowTracks = new Set();
      let rowMaxEnd = baseCol;
      for (const seat of group.seats) {
        let startCol = Math.max(baseCol, seat.col);
        while (hasOverlap(rowTracks, startCol, seat.span)) {
          startCol += 1;
        }
        for (let offset = 0; offset < seat.span; offset += 1) {
          rowTracks.add(startCol + offset);
          if (group.rowPosition !== null && group.rowPosition !== undefined) {
            occupiedCells.add(`${group.rowPosition}:${startCol + offset}`);
          }
        }
        rowMaxEnd = Math.max(rowMaxEnd, startCol + seat.span);
      }
      if (group.rowPosition !== null && group.rowPosition !== undefined) {
        rowEndByPos.set(group.rowPosition, Math.max(rowEndByPos.get(group.rowPosition) ?? baseCol, rowMaxEnd));
      }
      if (group.seats.length >= 2) {
        const width = rowMaxEnd - baseCol;
        widthCounts.set(width, (widthCounts.get(width) ?? 0) + 1);
      }
    }

    let syncedColumnUnits = null;
    let bestFreq = 0;
    for (const [width, freq] of widthCounts.entries()) {
      if (freq > bestFreq || (freq === bestFreq && width > (syncedColumnUnits ?? 0))) {
        bestFreq = freq;
        syncedColumnUnits = width;
      }
    }

    const canPlaceTracks = (rowPos, startCol, span) => {
      for (let offset = 0; offset < span; offset += 1) {
        if (occupiedCells.has(`${rowPos}:${startCol + offset}`)) return false;
      }
      return true;
    };

    const reserveTracks = (rowPos, startCol, span) => {
      for (let offset = 0; offset < span; offset += 1) {
        occupiedCells.add(`${rowPos}:${startCol + offset}`);
      }
      rowEndByPos.set(rowPos, Math.max(rowEndByPos.get(rowPos) ?? baseCol, startCol + span));
    };

    return { baseCol, maxRowPos, rowPosByLabel, rowEndByPos, syncedColumnUnits, canPlaceTracks, reserveTracks };
  }

  async function computeSeatInsertSpecs(transaction, auditoriumId, layoutVersionId, input, targetSeatType) {
    const existingRows = (await new sql.Request(transaction)
      .input('auditoriumId', sql.BigInt, auditoriumId)
      .input('layoutVersionId', sql.BigInt, layoutVersionId)
      .query(`SELECT CONVERT(varchar(20), s.seat_id) AS seatId, s.seat_number AS seatNumber, s.row_label AS rowLabel,
          st.type_code AS seatTypeCode, st.seat_unit_count AS unitCount,
          lvs.row_position AS rowPosition, lvs.column_position AS columnPosition
        FROM dbo.seats s WITH (UPDLOCK, HOLDLOCK)
        JOIN dbo.seat_types st ON st.seat_type_id = s.seat_type_id
        LEFT JOIN dbo.seat_layout_version_seats lvs WITH (UPDLOCK, HOLDLOCK)
          ON lvs.layout_version_id = @layoutVersionId AND lvs.seat_id = s.seat_id
        WHERE s.auditorium_id = @auditoriumId;`)).recordset;

    const grid = analyzeExistingSeatGrid(existingRows);
    const unitSpan = Math.max(1, Number(targetSeatType.unitCount) || (targetSeatType.code === 'COUPLE' ? 2 : 1));
    const specs = [];

    if (input.mode === 'SINGLE') {
      const rowPos = input.rowPosition ?? (grid.rowPosByLabel.has(input.rowLabel) ? grid.rowPosByLabel.get(input.rowLabel) : grid.maxRowPos + 1);
      const rowEnd = grid.rowEndByPos.get(rowPos) ?? grid.baseCol;
      let colPos = input.columnPosition;
      if (colPos !== null && colPos !== undefined) {
        if (!grid.canPlaceTracks(rowPos, colPos, unitSpan)) {
          throw new HttpError(409, 'SEAT_CONFLICT', 'A seat already occupies that grid column position.');
        }
      } else {
        const preferred = grid.baseCol + (input.seatNumber - 1) * unitSpan;
        if (preferred <= rowEnd + unitSpan && grid.canPlaceTracks(rowPos, preferred, unitSpan)) {
          colPos = preferred;
        } else {
          colPos = rowEnd;
          while (!grid.canPlaceTracks(rowPos, colPos, unitSpan)) colPos += 1;
        }
      }
      specs.push({
        rowLabel: input.rowLabel,
        seatNumber: input.seatNumber,
        seatCode: input.seatCode,
        seatTypeId: input.seatTypeId,
        seatStatus: input.seatStatus,
        rowPosition: rowPos,
        columnPosition: colPos,
      });
      return specs;
    }

    if (input.mode === 'ROW') {
      const rowPos = input.rowPosition ?? (grid.rowPosByLabel.has(input.rowLabel) ? grid.rowPosByLabel.get(input.rowLabel) : grid.maxRowPos + 1);
      const existingEnd = grid.rowEndByPos.get(rowPos);
      const startCol = input.startColumnPosition ?? (existingEnd !== undefined ? existingEnd : grid.baseCol);
      const neededEnd = startCol + input.count * unitSpan;
      if (grid.syncedColumnUnits !== null && neededEnd > grid.baseCol + grid.syncedColumnUnits) {
        const availableUnits = Math.max(0, grid.baseCol + grid.syncedColumnUnits - startCol);
        const maxSeats = Math.floor(availableUnits / unitSpan);
        throw new HttpError(
          400,
          'SEAT_ROW_LIMIT_EXCEEDED',
          `Row ${input.rowLabel} is synced to ${grid.syncedColumnUnits} column units and can fit at most ${maxSeats} seat(s) of this type.`,
        );
      }
      if (!grid.canPlaceTracks(rowPos, startCol, input.count * unitSpan)) {
        throw new HttpError(409, 'SEAT_CONFLICT', 'One or more target grid column positions are already occupied.');
      }
      for (let index = 0; index < input.count; index += 1) {
        const seatNumber = input.startSeatNumber + index;
        specs.push({
          rowLabel: input.rowLabel,
          seatNumber,
          seatCode: formatSeatCode(input.rowLabel, seatNumber),
          seatTypeId: input.seatTypeId,
          seatStatus: input.seatStatus,
          rowPosition: rowPos,
          columnPosition: startCol + index * unitSpan,
        });
      }
      return specs;
    }

    if (grid.syncedColumnUnits !== null && input.seatsPerRow * unitSpan > grid.syncedColumnUnits) {
      const maxSeats = Math.floor(grid.syncedColumnUnits / unitSpan);
      throw new HttpError(
        400,
        'SEAT_ROW_LIMIT_EXCEEDED',
        `Rows are synced to ${grid.syncedColumnUnits} column units and can fit at most ${maxSeats} seat(s) per row of this type.`,
      );
    }

    let nextNewRowPos = grid.maxRowPos;
    for (let r = 0; r < input.rowCount; r += 1) {
      const rowLabel = String.fromCharCode(input.rowStart.charCodeAt(0) + r);
      const rowPos = grid.rowPosByLabel.has(rowLabel) ? grid.rowPosByLabel.get(rowLabel) : ++nextNewRowPos;
      grid.rowPosByLabel.set(rowLabel, rowPos);
      const rowStartCol = grid.rowEndByPos.get(rowPos) ?? grid.baseCol;
      if (grid.syncedColumnUnits !== null && rowStartCol + input.seatsPerRow * unitSpan > grid.baseCol + grid.syncedColumnUnits) {
        const maxSeats = Math.floor(Math.max(0, grid.baseCol + grid.syncedColumnUnits - rowStartCol) / unitSpan);
        throw new HttpError(
          400,
          'SEAT_ROW_LIMIT_EXCEEDED',
          `Row ${rowLabel} is synced to ${grid.syncedColumnUnits} column units and can fit at most ${maxSeats} more seat(s) of this type.`,
        );
      }
      if (!grid.canPlaceTracks(rowPos, rowStartCol, input.seatsPerRow * unitSpan)) {
        throw new HttpError(409, 'SEAT_CONFLICT', `One or more grid positions in row ${rowLabel} are already occupied.`);
      }
      grid.reserveTracks(rowPos, rowStartCol, input.seatsPerRow * unitSpan);
      for (let c = 0; c < input.seatsPerRow; c += 1) {
        const seatNumber = input.startSeatNumber + c;
        specs.push({
          rowLabel,
          seatNumber,
          seatCode: formatSeatCode(rowLabel, seatNumber),
          seatTypeId: input.seatTypeId,
          seatStatus: 'ACTIVE',
          rowPosition: rowPos,
          columnPosition: rowStartCol + c * unitSpan,
        });
      }
    }
    return specs;
  }

  return {
    async hasCinemaPermission(userId, permission, at) {
      if (!['branch.view', 'branch.update'].includes(permission)) return false;
      return (await request(userId, at).query(`SELECT 1 AS allowed WHERE ${scope(permission)};`)).recordset.length > 0;
    },
    async listPublicBranches({ limit, after }) {
      return (await pool.request().input('limit', sql.Int, limit).input('after', sql.BigInt, after)
        .query(`SELECT TOP (@limit) ${BRANCH_SELECT} FROM dbo.branches b ${BRANCH_ADDRESS}
          WHERE b.status = 'ACTIVE' AND b.branch_id > @after ORDER BY b.branch_id;`)).recordset.map((row) => mapBranch(row));
    },
    async findPublicBranch(code) {
      const row = (await pool.request().input('code', sql.VarChar(20), code)
        .query(`SELECT ${BRANCH_SELECT} FROM dbo.branches b ${BRANCH_ADDRESS}
          WHERE b.branch_code = @code AND b.status = 'ACTIVE';`)).recordset[0];
      return mapBranch(row);
    },
    async listBranchShowtimes({ branchId, limit, after, from, to, movieId = null }, at) {
      const result = await pool.request().input('branchId', sql.BigInt, branchId).input('limit', sql.Int, limit)
        .input('after', sql.BigInt, after).input('from', sql.DateTime2, from).input('to', sql.DateTime2, to)
        .input('movieId', sql.BigInt, movieId).input('at', sql.DateTime2, new Date(at))
        .query(`SELECT TOP (@limit) CONVERT(varchar(20), s.showtime_id) AS id,
          CONVERT(varchar(20), m.movie_id) AS movieId, m.title AS movieTitle, m.slug AS movieSlug,
          CONVERT(varchar(20), mv.movie_version_id) AS movieVersionId, mv.version_name AS versionName,
          CONVERT(varchar(20), b.branch_id) AS branchId, b.branch_code AS branchCode, b.branch_name AS branchName,
          CONVERT(varchar(20), a.auditorium_id) AS auditoriumId, a.auditorium_name AS auditoriumName,
          f.format_code AS formatCode, f.format_name AS formatName, s.start_at AS startAt, s.end_at AS endAt,
          s.base_ticket_price AS baseTicketPrice, st.status_code AS status,
          (SELECT COUNT(*) FROM dbo.showtime_seats available_seat
            WHERE available_seat.showtime_id = s.showtime_id AND available_seat.seat_status = 'AVAILABLE') AS availableSeats,
          (SELECT COUNT(*) FROM dbo.showtime_seats inventory_seat
            WHERE inventory_seat.showtime_id = s.showtime_id) AS totalSeats,
          CONVERT(bit, 1) AS isBookable
          FROM dbo.showtimes s JOIN dbo.branches b ON b.branch_id = s.branch_id AND b.status = 'ACTIVE'
          JOIN dbo.auditoriums a ON a.auditorium_id = s.auditorium_id AND a.branch_id = s.branch_id AND a.is_active = 1
          JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
          JOIN dbo.movie_versions mv ON mv.movie_version_id = s.movie_version_id AND mv.is_active = 1
          JOIN dbo.movies m ON m.movie_id = mv.movie_id AND m.status IN ('NOW_SHOWING', 'COMING_SOON', 'PUBLISHED')
          JOIN dbo.screening_formats f ON f.format_id = mv.format_id AND f.is_active = 1
          WHERE s.branch_id = @branchId AND s.showtime_id > @after AND s.start_at >= @from AND s.start_at < @to
            AND ${bookableShowtimeSql('@at')}
            AND (@movieId IS NULL OR m.movie_id = @movieId) ORDER BY s.showtime_id;`);
      return result.recordset.map((row) => ({ ...row, startAt: row.startAt.toISOString(), endAt: row.endAt.toISOString(),
        baseTicketPrice: Number(row.baseTicketPrice), availableSeats: Number(row.availableSeats),
        totalSeats: Number(row.totalSeats), isBookable: Boolean(row.isBookable) }));
    },
    async cinemaOptions() {
      const result = await pool.request().query(`SELECT room_type_id AS id, type_code AS code, type_name AS name
        FROM dbo.room_types WHERE is_active = 1 ORDER BY room_type_id;
        SELECT format_id AS id, format_code AS code, format_name AS name
        FROM dbo.screening_formats WHERE is_active = 1 ORDER BY format_id;`);
      return { roomTypes: result.recordsets[0], formats: result.recordsets[1] };
    },
    async listAdminBranches({ userId, limit, after, status = null, branchId = null }, at) {
      const result = await request(userId, at).input('limit', sql.Int, limit).input('after', sql.BigInt, after)
        .input('status', sql.VarChar(20), status).input('branchId', sql.BigInt, branchId)
        .query(`SELECT TOP (@limit) ${BRANCH_SELECT}, b.status, b.created_at AS createdAt, b.updated_at AS updatedAt
          FROM dbo.branches b ${BRANCH_ADDRESS} WHERE ${scope('branch.view', 'b.branch_id')}
            AND b.branch_id > @after AND (@status IS NULL OR b.status = @status)
            AND (@branchId IS NULL OR b.branch_id = @branchId) ORDER BY b.branch_id;`);
      return result.recordset.map((row) => mapBranch(row, true));
    },
    findAdminBranch: readBranch,
    async listAdminAuditoriums({ userId, branchId, limit, after, isActive = null }, at) {
      const result = await request(userId, at).input('branchId', sql.BigInt, branchId).input('limit', sql.Int, limit)
        .input('after', sql.BigInt, after).input('isActive', sql.Bit, isActive)
        .query(`SELECT TOP (@limit) ${AUDITORIUM_SELECT} FROM dbo.auditoriums a
          JOIN dbo.room_types rt ON rt.room_type_id = a.room_type_id
          WHERE a.branch_id = @branchId AND ${scope('branch.view', 'a.branch_id')}
            AND a.auditorium_id > @after AND (@isActive IS NULL OR a.is_active = @isActive) ORDER BY a.auditorium_id;`);
      return result.recordset.map(mapAuditorium);
    },
    findAdminAuditorium: readAuditorium,
    createBranch({ userId, input }, at) {
      return write('BRANCH', async (transaction) => {
        const permission = await request(userId, at, transaction)
          .query(`SELECT 1 AS allowed WHERE ${scope('branch.view', null, true)} AND ${scope('branch.update', null, true)};`);
        if (!permission.recordset.length) throw new HttpError(403, 'PERMISSION_DENIED', 'Global branch.view and branch.update are required.');
        const keys = Object.keys(input);
        const inserted = await bind(request(userId, at, transaction), input, BRANCH_COLUMNS)
          .query(`INSERT dbo.branches (${keys.map((key) => BRANCH_COLUMNS[key][0]).join(',')})
            OUTPUT CONVERT(varchar(20), inserted.branch_id) AS id VALUES (${keys.map((key) => `@${key}`).join(',')});`);
        const branchId = inserted.recordset[0].id;
        const branch = await readBranch({ userId, branchId }, at, transaction);
        await audit(transaction, userId, branchId, 'BRANCH_CREATE', 'branches', null, branch);
        return branch;
      });
    },
    updateBranch({ userId, branchId, input }, at) {
      return write('BRANCH', async (transaction) => {
        const previous = await readBranch({ userId, branchId }, at, transaction, true);
        if (!previous) throw notFound('BRANCH');
        if (previous.status === 'ACTIVE' && 'status' in input && input.status !== 'ACTIVE' && await futureShowtimes(transaction, branchId, null, at)) {
          throw new HttpError(409, 'BRANCH_IN_USE', 'The branch has unfinished showtimes.');
        }
        const keys = Object.keys(input);
        await bind(request(userId, at, transaction).input('branchId', sql.BigInt, branchId), input, BRANCH_COLUMNS)
          .query(`UPDATE dbo.branches SET ${keys.map((key) => `${BRANCH_COLUMNS[key][0]} = @${key}`).join(',')},
            updated_at = SYSUTCDATETIME() WHERE branch_id = @branchId;`);
        const branch = await readBranch({ userId, branchId }, at, transaction);
        await audit(transaction, userId, branchId, 'BRANCH_UPDATE', 'branches', previous, branch);
        return branch;
      });
    },
    createAuditorium({ userId, branchId, input }, at) {
      return write('AUDITORIUM', async (transaction) => {
        if (!await readBranch({ userId, branchId }, at, transaction, true)) throw notFound('BRANCH');
        await validateRoomReferences(transaction, input);
        const { formatIds, ...columns } = input;
        const keys = Object.keys(columns);
        const inserted = await bind(request(userId, at, transaction).input('branchId', sql.BigInt, branchId), columns, AUDITORIUM_COLUMNS)
          .query(`INSERT dbo.auditoriums (branch_id, ${keys.map((key) => AUDITORIUM_COLUMNS[key][0]).join(',')})
            OUTPUT CONVERT(varchar(20), inserted.auditorium_id) AS id VALUES (@branchId, ${keys.map((key) => `@${key}`).join(',')});`);
        const auditoriumId = inserted.recordset[0].id;
        await saveFormats(transaction, auditoriumId, formatIds);
        const auditorium = await readAuditorium({ userId, branchId, auditoriumId }, at, transaction);
        await audit(transaction, userId, branchId, 'AUDITORIUM_CREATE', 'auditoriums', null, auditorium);
        return auditorium;
      });
    },
    updateAuditorium({ userId, branchId, auditoriumId, input }, at) {
      return write('AUDITORIUM', async (transaction) => {
        if (!await readBranch({ userId, branchId }, at, transaction, true)) throw notFound('BRANCH');
        const previous = await readAuditorium({ userId, branchId, auditoriumId }, at, transaction);
        if (!previous) throw notFound('AUDITORIUM');
        if (previous.isActive && input.isActive === false && await futureShowtimes(transaction, branchId, auditoriumId, at)) {
          throw new HttpError(409, 'AUDITORIUM_IN_USE', 'The auditorium has unfinished showtimes.');
        }
        const changesConfiguration = ('roomTypeId' in input && input.roomTypeId !== previous.roomTypeId)
          || ('formatIds' in input && JSON.stringify(input.formatIds) !== JSON.stringify(previous.formatIds));
        if (changesConfiguration) {
          const shows = await new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId)
            .query('SELECT TOP (1) showtime_id FROM dbo.showtimes WITH (UPDLOCK, HOLDLOCK) WHERE auditorium_id = @auditoriumId;');
          if (shows.recordset.length) throw new HttpError(409, 'AUDITORIUM_IN_USE', 'Room type and formats cannot change after showtimes exist.');
        }
        await validateRoomReferences(transaction, input);
        const { formatIds, ...columns } = input;
        const keys = Object.keys(columns);
        await bind(request(userId, at, transaction).input('auditoriumId', sql.BigInt, auditoriumId), columns, AUDITORIUM_COLUMNS)
          .query(`UPDATE dbo.auditoriums SET ${keys.map((key) => `${AUDITORIUM_COLUMNS[key][0]} = @${key},`).join('')}
            updated_at = SYSUTCDATETIME() WHERE auditorium_id = @auditoriumId;`);
        if (formatIds) await saveFormats(transaction, auditoriumId, formatIds);
        const auditorium = await readAuditorium({ userId, branchId, auditoriumId }, at, transaction);
        await audit(transaction, userId, branchId, 'AUDITORIUM_UPDATE', 'auditoriums', previous, auditorium);
        return auditorium;
      });
    },
    readAuditoriumSeats({ userId, branchId, auditoriumId }, at) {
      return readAuditoriumSeatsData({ userId, branchId, auditoriumId }, at);
    },
    updateAuditoriumSeats({ userId, branchId, auditoriumId, input }, at) {
      return write('SEAT', async (transaction) => {
        if (!await readBranch({ userId, branchId }, at, transaction, true)) throw notFound('BRANCH');
        const auditorium = await readAuditorium({ userId, branchId, auditoriumId }, at, transaction);
        if (!auditorium) throw notFound('AUDITORIUM');
        const { seatIds, updates } = input;
        const targetReq = new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId);
        const targetPlaceholders = bindSeatIdParams(targetReq, seatIds);
        const targetRows = (await targetReq.query(`SELECT CONVERT(varchar(20), seat_id) AS id, seat_type_id AS seatTypeId,
            seat_code AS code, row_label AS rowLabel, seat_number AS seatNumber, seat_status AS seatStatus
          FROM dbo.seats WITH (UPDLOCK, HOLDLOCK)
          WHERE auditorium_id = @auditoriumId AND seat_id IN (${targetPlaceholders});`)).recordset;
        if (targetRows.length !== seatIds.length) throw notFound('SEAT');
        if ('seatTypeId' in updates) await assertValidSeatType(transaction, updates.seatTypeId);
        const restrictsSaleOrMutatesIdentity = (updates.seatStatus && updates.seatStatus !== 'ACTIVE')
          || 'seatTypeId' in updates || 'seatCode' in updates || 'rowLabel' in updates || 'seatNumber' in updates;
        if (restrictsSaleOrMutatesIdentity) {
          await assertNoActiveSeatBookings(transaction, auditoriumId, seatIds, at);
        }
        const { layoutVersionId } = await ensurePublishedLayout(transaction, auditoriumId, auditorium.name, userId);
        const seatAssignments = [];
        const updateReq = new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId);
        bindSeatIdParams(updateReq, seatIds);
        if ('seatTypeId' in updates) {
          updateReq.input('seatTypeId', sql.Int, updates.seatTypeId);
          seatAssignments.push('seat_type_id = @seatTypeId');
        }
        if ('seatStatus' in updates) {
          updateReq.input('seatStatus', sql.VarChar(20), updates.seatStatus);
          seatAssignments.push('seat_status = @seatStatus');
        }
        if ('seatCode' in updates) {
          updateReq.input('seatCode', sql.VarChar(20), updates.seatCode);
          seatAssignments.push('seat_code = @seatCode');
        }
        if ('rowLabel' in updates) {
          updateReq.input('rowLabel', sql.NVarChar(10), updates.rowLabel);
          seatAssignments.push('row_label = @rowLabel');
        }
        if ('seatNumber' in updates) {
          updateReq.input('seatNumber', sql.Int, updates.seatNumber);
          seatAssignments.push('seat_number = @seatNumber');
        }
        if (seatAssignments.length) {
          await updateReq.query(`UPDATE dbo.seats SET ${seatAssignments.join(', ')}, updated_at = SYSUTCDATETIME()
            WHERE auditorium_id = @auditoriumId AND seat_id IN (${targetPlaceholders});`);
        }
        const layoutReq = new sql.Request(transaction)
          .input('auditoriumId', sql.BigInt, auditoriumId)
          .input('layoutVersionId', sql.BigInt, layoutVersionId);
        bindSeatIdParams(layoutReq, seatIds);
        const layoutAssignments = [];
        if ('seatStatus' in updates) {
          layoutReq.input('isEnabled', sql.Bit, updates.seatStatus === 'ACTIVE' ? 1 : 0);
          layoutAssignments.push('is_enabled = @isEnabled');
        }
        if ('rowPosition' in updates) {
          layoutReq.input('rowPosition', sql.Int, updates.rowPosition);
          layoutReq.input('yPosition', sql.Decimal(10, 2), updates.rowPosition * 36);
          layoutAssignments.push('row_position = @rowPosition, y_position = @yPosition');
        }
        if ('columnPosition' in updates) {
          layoutReq.input('columnPosition', sql.Int, updates.columnPosition);
          layoutReq.input('xPosition', sql.Decimal(10, 2), updates.columnPosition * 40);
          layoutAssignments.push('column_position = @columnPosition, x_position = @xPosition');
        }
        if (layoutAssignments.length) {
          await layoutReq.query(`UPDATE dbo.seat_layout_version_seats SET ${layoutAssignments.join(', ')}
            WHERE layout_version_id = @layoutVersionId AND seat_id IN (${targetPlaceholders});`);
        }
        await syncFutureShowtimeSeats(transaction, auditoriumId, layoutVersionId, seatIds, at);
        await refreshLayoutTotalSeats(transaction, auditoriumId, layoutVersionId);
        await audit(transaction, userId, branchId, 'SEAT_UPDATE', 'seats', { id: auditoriumId, seats: targetRows }, { id: auditoriumId, updates });
        return readAuditoriumSeatsData({ userId, branchId, auditoriumId }, at, transaction);
      });
    },
    createAuditoriumSeats({ userId, branchId, auditoriumId, input }, at) {
      return write('SEAT', async (transaction) => {
        if (!await readBranch({ userId, branchId }, at, transaction, true)) throw notFound('BRANCH');
        const auditorium = await readAuditorium({ userId, branchId, auditoriumId }, at, transaction);
        if (!auditorium) throw notFound('AUDITORIUM');
        const targetSeatType = await assertValidSeatType(transaction, input.seatTypeId);
        const { layoutVersionId } = await ensurePublishedLayout(transaction, auditoriumId, auditorium.name, userId);
        const specs = await computeSeatInsertSpecs(transaction, auditoriumId, layoutVersionId, input, targetSeatType);
        const createdIds = [];
        const batchSize = 100;
        for (let offset = 0; offset < specs.length; offset += batchSize) {
          const chunk = specs.slice(offset, offset + batchSize);
          const seatInsertReq = new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId);
          const seatTuples = chunk.map((spec, idx) => {
            seatInsertReq.input(`t${idx}`, sql.Int, spec.seatTypeId);
            seatInsertReq.input(`c${idx}`, sql.VarChar(20), spec.seatCode);
            seatInsertReq.input(`r${idx}`, sql.NVarChar(10), spec.rowLabel);
            seatInsertReq.input(`n${idx}`, sql.Int, spec.seatNumber);
            seatInsertReq.input(`s${idx}`, sql.VarChar(20), spec.seatStatus);
            return `(@auditoriumId, @t${idx}, @c${idx}, @r${idx}, @n${idx}, @s${idx})`;
          });
          const inserted = (await seatInsertReq.query(`INSERT dbo.seats (auditorium_id, seat_type_id, seat_code, row_label, seat_number, seat_status)
            OUTPUT CONVERT(varchar(20), inserted.seat_id) AS id, inserted.seat_code AS seatCode
            VALUES ${seatTuples.join(',')};`)).recordset;
          const byCode = new Map(inserted.map((row) => [row.seatCode, row.id]));
          const lvsInsertReq = new sql.Request(transaction)
            .input('layoutVersionId', sql.BigInt, layoutVersionId)
            .input('auditoriumId', sql.BigInt, auditoriumId);
          const lvsTuples = chunk.map((spec, idx) => {
            const seatId = byCode.get(spec.seatCode);
            createdIds.push(seatId);
            lvsInsertReq.input(`sid${idx}`, sql.BigInt, seatId);
            lvsInsertReq.input(`rp${idx}`, sql.Int, spec.rowPosition);
            lvsInsertReq.input(`cp${idx}`, sql.Int, spec.columnPosition);
            lvsInsertReq.input(`xp${idx}`, sql.Decimal(10, 2), spec.columnPosition * 40);
            lvsInsertReq.input(`yp${idx}`, sql.Decimal(10, 2), spec.rowPosition * 36);
            lvsInsertReq.input(`en${idx}`, sql.Bit, spec.seatStatus === 'ACTIVE' ? 1 : 0);
            return `(@layoutVersionId, @sid${idx}, @auditoriumId, @rp${idx}, @cp${idx}, @xp${idx}, @yp${idx}, @en${idx})`;
          });
          await lvsInsertReq.query(`INSERT dbo.seat_layout_version_seats (layout_version_id, seat_id, auditorium_id, row_position, column_position, x_position, y_position, is_enabled)
            VALUES ${lvsTuples.join(',')};`);
        }
        await syncFutureShowtimeSeats(transaction, auditoriumId, layoutVersionId, createdIds, at);
        await refreshLayoutTotalSeats(transaction, auditoriumId, layoutVersionId);
        await audit(transaction, userId, branchId, 'SEAT_CREATE', 'seats', null, { id: auditoriumId, count: createdIds.length, mode: input.mode });
        return readAuditoriumSeatsData({ userId, branchId, auditoriumId }, at, transaction);
      });
    },
    deleteAuditoriumSeats({ userId, branchId, auditoriumId, input }, at) {
      return write('SEAT', async (transaction) => {
        if (!await readBranch({ userId, branchId }, at, transaction, true)) throw notFound('BRANCH');
        const auditorium = await readAuditorium({ userId, branchId, auditoriumId }, at, transaction);
        if (!auditorium) throw notFound('AUDITORIUM');
        const { seatIds } = input;
        const targetReq = new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId);
        const placeholders = bindSeatIdParams(targetReq, seatIds);
        const targetRows = (await targetReq.query(`SELECT CONVERT(varchar(20), seat_id) AS id, seat_code AS code
          FROM dbo.seats WITH (UPDLOCK, HOLDLOCK)
          WHERE auditorium_id = @auditoriumId AND seat_id IN (${placeholders});`)).recordset;
        if (targetRows.length !== seatIds.length) throw notFound('SEAT');
        const refReq = new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId).input('at', sql.DateTime2, new Date(at));
        bindSeatIdParams(refReq, seatIds);
        const protectedRow = (await refReq.query(`SELECT TOP (1) s.seat_code AS seatCode
          FROM dbo.seats s
          WHERE s.auditorium_id = @auditoriumId
            AND s.seat_id IN (${placeholders})
            AND (
              EXISTS (
                SELECT 1 FROM dbo.showtime_seats ss WITH (UPDLOCK, HOLDLOCK)
                JOIN dbo.showtimes sh ON sh.showtime_id = ss.showtime_id
                JOIN dbo.showtime_statuses shs ON shs.status_id = sh.status_id
                WHERE ss.seat_id = s.seat_id
                  AND (
                    sh.end_at <= @at
                    OR shs.status_code IN ('CANCELLED', 'COMPLETED')
                    OR ss.seat_status IN ('HELD', 'BOOKED', 'SOLD')
                    OR EXISTS (SELECT 1 FROM dbo.booking_seats bs WHERE bs.showtime_seat_id = ss.showtime_seat_id)
                    OR EXISTS (SELECT 1 FROM dbo.seat_holds shd WHERE shd.showtime_seat_id = ss.showtime_seat_id)
                  )
              )
              OR EXISTS (SELECT 1 FROM dbo.seat_unavailability su WHERE su.seat_id = s.seat_id)
            );`)).recordset[0];
        if (protectedRow) {
          throw new HttpError(409, 'SEAT_IN_USE', `Seat ${protectedRow.seatCode} has showtime bookings or history and cannot be permanently deleted. Set status to DISABLED or REMOVED instead.`);
        }
        const delShowtimeReq = new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId);
        bindSeatIdParams(delShowtimeReq, seatIds);
        await delShowtimeReq.query(`DELETE FROM dbo.showtime_seats WHERE auditorium_id = @auditoriumId AND seat_id IN (${placeholders});`);
        const delLayoutReq = new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId);
        bindSeatIdParams(delLayoutReq, seatIds);
        await delLayoutReq.query(`DELETE FROM dbo.seat_layout_version_seats WHERE auditorium_id = @auditoriumId AND seat_id IN (${placeholders});`);
        const delSeatReq = new sql.Request(transaction).input('auditoriumId', sql.BigInt, auditoriumId);
        bindSeatIdParams(delSeatReq, seatIds);
        await delSeatReq.query(`DELETE FROM dbo.seats WHERE auditorium_id = @auditoriumId AND seat_id IN (${placeholders});`);
        const { layoutVersionId } = await ensurePublishedLayout(transaction, auditoriumId, auditorium.name, userId);
        await refreshLayoutTotalSeats(transaction, auditoriumId, layoutVersionId);
        await audit(transaction, userId, branchId, 'SEAT_DELETE', 'seats', { id: auditoriumId, deleted: targetRows }, { id: auditoriumId, count: seatIds.length });
        return readAuditoriumSeatsData({ userId, branchId, auditoriumId }, at, transaction);
      });
    },
  };
}
