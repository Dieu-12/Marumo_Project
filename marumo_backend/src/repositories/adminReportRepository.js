import sql from 'mssql';

const SAIGON = `'SE Asia Standard Time'`;

function localExpr(column) {
  return `${column} AT TIME ZONE 'UTC' AT TIME ZONE ${SAIGON}`;
}

function windowStartLocalExpr() {
  return `CAST(@from AT TIME ZONE 'UTC' AT TIME ZONE ${SAIGON} AS datetime2(0))`;
}

function bucketExpr(column, bucketKind) {
  const local = localExpr(column);
  if (bucketKind === 'hour') return `DATEPART(HOUR, ${local})`;
  if (bucketKind === 'month') return `DATEDIFF(MONTH, ${windowStartLocalExpr()}, ${local})`;
  return `DATEDIFF(DAY, ${windowStartLocalExpr()}, ${local})`;
}

function scopeFilter(branchExpr) {
  return `(@isGlobal = 1 OR ${branchExpr} IN (SELECT ua.branch_id FROM dbo.user_branch_assignments ua
    WHERE ua.user_id = @actorUserId AND ua.status = 'ACTIVE' AND ua.starts_at <= @at
      AND (ua.ends_at IS NULL OR ua.ends_at > @at)
      AND EXISTS (SELECT 1 FROM dbo.user_roles ur JOIN dbo.roles r ON r.role_id = ua.role_id
        JOIN dbo.role_permissions rp ON rp.role_id = ur.role_id
        JOIN dbo.permissions p ON p.permission_id = rp.permission_id
        WHERE ur.user_id = @actorUserId AND ur.role_id = ua.role_id AND ur.revoked_at IS NULL
          AND r.is_active = 1 AND p.permission_code = 'report.view')))`;
}

const ASSIGNMENT_SCOPE_INNER = `ua.user_id = @actorUserId AND ua.status = 'ACTIVE' AND ua.starts_at <= @at
      AND (ua.ends_at IS NULL OR ua.ends_at > @at)
      AND EXISTS (SELECT 1 FROM dbo.user_roles ur JOIN dbo.roles r ON r.role_id = ua.role_id
        JOIN dbo.role_permissions rp ON rp.role_id = ur.role_id
        JOIN dbo.permissions p ON p.permission_id = rp.permission_id
        WHERE ur.user_id = @actorUserId AND ur.role_id = ua.role_id AND ur.revoked_at IS NULL
          AND r.is_active = 1 AND p.permission_code = 'report.view')`;

export function createSqlAdminReportRepository(pool) {
  function request(userId, at) {
    return pool.request()
      .input('actorUserId', sql.BigInt, userId)
      .input('at', sql.DateTime2, new Date(at));
  }

  async function readViewScope(userId, at) {
    const req = request(userId, at);
    const isGlobal = (await req.query(`SELECT 1 AS allowed WHERE EXISTS (
      SELECT 1 FROM dbo.user_roles ur JOIN dbo.roles r ON r.role_id = ur.role_id
        JOIN dbo.role_permissions rp ON rp.role_id = ur.role_id
        JOIN dbo.permissions p ON p.permission_id = rp.permission_id
      WHERE ur.user_id = @actorUserId AND ur.revoked_at IS NULL AND r.is_active = 1
        AND r.scope_type = 'GLOBAL' AND p.permission_code = 'report.view');`)).recordset.length > 0;
    if (isGlobal) return { isGlobal: true, branches: null };
    const branches = (await req.query(`SELECT id, code, name FROM (
        SELECT DISTINCT CONVERT(varchar(20), ua.branch_id) AS id, b.branch_code AS code,
          b.branch_name AS name, b.branch_id AS orderId
        FROM dbo.user_branch_assignments ua
        JOIN dbo.branches b ON b.branch_id = ua.branch_id
        WHERE ${ASSIGNMENT_SCOPE_INNER}
      ) t ORDER BY CONVERT(int, t.orderId);`)).recordset;
    return { isGlobal: false, branches: branches.map((row) => ({ id: row.id, code: row.code, name: row.name })) };
  }

  function withScope(from, to, branchId, isGlobal) {
    return (request) => request
      .input('isGlobal', sql.Bit, isGlobal)
      .input('branchId', sql.BigInt, branchId)
      .input('from', sql.DateTime2, from)
      .input('to', sql.DateTime2, to);
  }

  async function readRevenue(userId, at, { bucketed, bucketKind, from, to, branchId, isGlobal }) {
    const bucket = bucketed ? `${bucketExpr('pt.paid_at', bucketKind)} AS bucket, ` : '';
    const group = bucketed ? `GROUP BY ${bucketExpr('pt.paid_at', bucketKind)}` : '';
    const req = withScope(from, to, branchId, isGlobal)(request(userId, at));
    const result = await req.query(`SELECT ${bucket}
        SUM(CASE WHEN pt.booking_id IS NOT NULL THEN pt.amount ELSE 0 END) AS bookingRevenue,
        SUM(CASE WHEN pt.fnb_order_id IS NOT NULL AND pt.booking_id IS NULL THEN pt.amount ELSE 0 END) AS fnbRevenue
      FROM dbo.payment_transactions pt
      LEFT JOIN dbo.bookings b ON b.booking_id = pt.booking_id
      LEFT JOIN dbo.fnb_orders f ON f.fnb_order_id = pt.fnb_order_id
      WHERE pt.status = 'SUCCESS' AND pt.paid_at >= @from AND pt.paid_at < @to
        AND (@branchId IS NULL OR COALESCE(b.branch_id, f.branch_id) = @branchId)
        AND ${scopeFilter('COALESCE(b.branch_id, f.branch_id)')}
      ${group};`);
    return result.recordset.map((row) => ({
      bucket: bucketed ? row.bucket : null,
      bookingRevenue: Number(row.bookingRevenue || 0),
      fnbRevenue: Number(row.fnbRevenue || 0),
    }));
  }

  async function readConfirmedBookings(userId, at, { bucketed, bucketKind, from, to, branchId, isGlobal }) {
    const bucket = bucketed ? `${bucketExpr('b.confirmed_at', bucketKind)} AS bucket, ` : '';
    const group = bucketed ? `GROUP BY ${bucketExpr('b.confirmed_at', bucketKind)}` : '';
    const req = withScope(from, to, branchId, isGlobal)(request(userId, at));
    const result = await req.query(`SELECT ${bucket}COUNT(*) AS count
      FROM dbo.bookings b
      JOIN dbo.booking_statuses s ON s.booking_status_id = b.booking_status_id
      WHERE s.status_code = 'CONFIRMED' AND b.confirmed_at >= @from AND b.confirmed_at < @to
        AND (@branchId IS NULL OR b.branch_id = @branchId)
        AND ${scopeFilter('b.branch_id')}
      ${group};`);
    return result.recordset.map((row) => ({ bucket: bucketed ? row.bucket : null, count: Number(row.count) }));
  }

  async function readTickets(userId, at, { bucketed, bucketKind, from, to, branchId, isGlobal }) {
    const bucket = bucketed ? `${bucketExpr('b.confirmed_at', bucketKind)} AS bucket, ` : '';
    const group = bucketed ? `GROUP BY ${bucketExpr('b.confirmed_at', bucketKind)}` : '';
    const req = withScope(from, to, branchId, isGlobal)(request(userId, at));
    const result = await req.query(`SELECT ${bucket}COUNT(*) AS count
      FROM dbo.booking_seats bs
      JOIN dbo.bookings b ON b.booking_id = bs.booking_id
      JOIN dbo.booking_statuses s ON s.booking_status_id = b.booking_status_id
      WHERE s.status_code = 'CONFIRMED' AND b.confirmed_at >= @from AND b.confirmed_at < @to
        AND (@branchId IS NULL OR b.branch_id = @branchId)
        AND ${scopeFilter('b.branch_id')}
      ${group};`);
    return result.recordset.map((row) => ({ bucket: bucketed ? row.bucket : null, count: Number(row.count) }));
  }

  async function readPoints(userId, at, { from, to, branchId, isGlobal }) {
    const req = withScope(from, to, branchId, isGlobal)(request(userId, at));
    const result = await req.query(`SELECT
        ISNULL(SUM(CASE WHEN l.points_delta > 0 THEN l.points_delta ELSE 0 END), 0) AS earned,
        ISNULL(SUM(CASE WHEN l.points_delta < 0 THEN -l.points_delta ELSE 0 END), 0) AS redeemed
      FROM dbo.loyalty_ledger l
      LEFT JOIN dbo.bookings b ON b.booking_id = l.booking_id
      LEFT JOIN dbo.payment_transactions p ON p.payment_transaction_id = l.payment_id
      LEFT JOIN dbo.bookings pb ON pb.booking_id = p.booking_id
      WHERE l.created_at >= @from AND l.created_at < @to
        AND (@branchId IS NULL OR COALESCE(b.branch_id, pb.branch_id) = @branchId)
        AND ${scopeFilter('COALESCE(b.branch_id, pb.branch_id)')};`);
    const row = result.recordset[0];
    return { pointsEarned: Number(row.earned), pointsRedeemed: Number(row.redeemed) };
  }

  async function readFnbOrders(userId, at, { from, to, branchId, isGlobal }) {
    const req = withScope(from, to, branchId, isGlobal)(request(userId, at));
    const result = await req.query(`SELECT COUNT(*) AS count
      FROM dbo.fnb_orders f
      WHERE f.created_at >= @from AND f.created_at < @to
        AND f.order_status NOT IN ('PENDING', 'CANCELLED')
        AND (@branchId IS NULL OR f.branch_id = @branchId)
        AND ${scopeFilter('f.branch_id')};`);
    return Number(result.recordset[0].count);
  }

  async function readStatusDistribution(userId, at, { from, to, branchId, isGlobal }) {
    const req = withScope(from, to, branchId, isGlobal)(request(userId, at));
    const result = await req.query(`SELECT s.status_code AS status, COUNT(*) AS count
      FROM dbo.bookings b
      JOIN dbo.booking_statuses s ON s.booking_status_id = b.booking_status_id
      WHERE b.created_at >= @from AND b.created_at < @to
        AND (@branchId IS NULL OR b.branch_id = @branchId)
        AND ${scopeFilter('b.branch_id')}
      GROUP BY s.status_code, s.display_order
      ORDER BY s.display_order;`);
    return result.recordset.map((row) => ({ status: row.status, count: Number(row.count) }));
  }

  async function readBranchRevenue(userId, at, { from, to, branchId, isGlobal }) {
    const req = withScope(from, to, branchId, isGlobal)(request(userId, at));
    const result = await req.query(`SELECT id, code, name, SUM(revenue) AS revenue, SUM(bookings) AS bookings FROM (
        SELECT br.branch_id AS id, br.branch_code AS code, br.branch_name AS name,
          SUM(pt.amount) AS revenue, 0 AS bookings
        FROM dbo.payment_transactions pt
        JOIN dbo.bookings b ON b.booking_id = pt.booking_id
        JOIN dbo.branches br ON br.branch_id = b.branch_id
        WHERE pt.status = 'SUCCESS' AND pt.paid_at >= @from AND pt.paid_at < @to
          AND (@branchId IS NULL OR b.branch_id = @branchId)
          AND ${scopeFilter('b.branch_id')}
        GROUP BY br.branch_id, br.branch_code, br.branch_name
        UNION ALL
        SELECT br.branch_id AS id, br.branch_code AS code, br.branch_name AS name,
          SUM(pt.amount) AS revenue, 0 AS bookings
        FROM dbo.payment_transactions pt
        JOIN dbo.fnb_orders f ON f.fnb_order_id = pt.fnb_order_id
        JOIN dbo.branches br ON br.branch_id = f.branch_id
        WHERE pt.status = 'SUCCESS' AND pt.booking_id IS NULL AND pt.paid_at >= @from AND pt.paid_at < @to
          AND (@branchId IS NULL OR f.branch_id = @branchId)
          AND ${scopeFilter('f.branch_id')}
        GROUP BY br.branch_id, br.branch_code, br.branch_name
        UNION ALL
        SELECT br.branch_id AS id, br.branch_code AS code, br.branch_name AS name,
          0 AS revenue, COUNT(*) AS bookings
        FROM dbo.bookings b
        JOIN dbo.booking_statuses s ON s.booking_status_id = b.booking_status_id
        JOIN dbo.branches br ON br.branch_id = b.branch_id
        WHERE s.status_code = 'CONFIRMED' AND b.confirmed_at >= @from AND b.confirmed_at < @to
          AND (@branchId IS NULL OR b.branch_id = @branchId)
          AND ${scopeFilter('b.branch_id')}
        GROUP BY br.branch_id, br.branch_code, br.branch_name
      ) t GROUP BY id, code, name ORDER BY SUM(revenue) DESC, CONVERT(int, id);`);
    return result.recordset.map((row) => ({
      branch: { id: row.id, code: row.code, name: row.name },
      revenue: Number(row.revenue),
      bookings: Number(row.bookings),
    }));
  }

  async function readActivities(userId, at, { branchId, isGlobal }) {
    const req = request(userId, at).input('isGlobal', sql.Bit, isGlobal).input('branchId', sql.BigInt, branchId);
    const result = await req.query(`SELECT TOP (5) CONVERT(varchar(20), a.audit_log_id) AS id,
        a.action_code AS actionCode, a.entity_type AS entityType,
        a.entity_id AS entityId, u.email AS actorEmail, a.created_at AS createdAt,
        CONVERT(varchar(20), a.branch_id) AS branchId
      FROM dbo.audit_logs a
      LEFT JOIN dbo.users u ON u.user_id = a.user_id
      WHERE (@isGlobal = 1 OR (a.branch_id IS NOT NULL AND a.branch_id IN (SELECT ua.branch_id
          FROM dbo.user_branch_assignments ua
          WHERE ${ASSIGNMENT_SCOPE_INNER})))
        AND (@branchId IS NULL OR a.branch_id = @branchId)
      ORDER BY a.audit_log_id DESC;`);
    return result.recordset.map((row) => ({
      id: row.id,
      actionCode: row.actionCode,
      entityType: row.entityType,
      entityId: row.entityId,
      actorEmail: row.actorEmail,
      branchId: row.branchId,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async function readActiveBranches(userId, at, { branchId, isGlobal }) {
    const req = request(userId, at).input('isGlobal', sql.Bit, isGlobal).input('branchId', sql.BigInt, branchId);
    const result = await req.query(`SELECT COUNT(*) AS count
      FROM dbo.branches b
      WHERE b.status = 'ACTIVE' AND (@branchId IS NULL OR b.branch_id = @branchId)
        AND ${scopeFilter('b.branch_id')};`);
    return Number(result.recordset[0].count);
  }

  async function readMovies(userId, at, { from, to, branchId, isGlobal }) {
    const req = withScope(from, to, branchId, isGlobal)(request(userId, at));
    const result = await req.query(`SELECT CONVERT(varchar(20), m.movie_id) AS id, m.title AS title,
        MAX(g.genre_name) AS genre, COUNT(bs.booking_seat_id) AS tickets, SUM(bs.final_price) AS gross
      FROM dbo.bookings b
      JOIN dbo.booking_statuses s ON s.booking_status_id = b.booking_status_id
      JOIN dbo.showtimes st ON st.showtime_id = b.showtime_id
      JOIN dbo.movie_versions mv ON mv.movie_version_id = st.movie_version_id
      JOIN dbo.movies m ON m.movie_id = mv.movie_id
      JOIN dbo.booking_seats bs ON bs.booking_id = b.booking_id
      OUTER APPLY (SELECT TOP (1) g2.genre_name FROM dbo.movie_genres mg
        JOIN dbo.genres g2 ON g2.genre_id = mg.genre_id
        WHERE mg.movie_id = m.movie_id ORDER BY mg.is_primary DESC, g2.genre_id) g
      WHERE s.status_code = 'CONFIRMED' AND b.confirmed_at >= @from AND b.confirmed_at < @to
        AND (@branchId IS NULL OR b.branch_id = @branchId)
        AND ${scopeFilter('b.branch_id')}
      GROUP BY m.movie_id, m.title
      ORDER BY SUM(bs.final_price) DESC, m.movie_id;`);
    return result.recordset.map((row) => ({
      id: row.id,
      title: row.title,
      genre: row.genre,
      tickets: Number(row.tickets),
      gross: Number(row.gross),
    }));
  }

  function mergeSeries(buckets, revenueRows, bookingRows, ticketRows) {
    const revenueByBucket = new Map(revenueRows.map((row) => [row.bucket, row]));
    const bookingsByBucket = new Map(bookingRows.map((row) => [row.bucket, row.count]));
    const ticketsByBucket = new Map(ticketRows.map((row) => [row.bucket, row.count]));
    return buckets.map((bucket) => {
      const revenue = revenueByBucket.get(bucket.index);
      return {
        label: bucket.label,
        revenue: revenue ? revenue.bookingRevenue + revenue.fnbRevenue : 0,
        bookings: bookingsByBucket.get(bucket.index) || 0,
        tickets: ticketsByBucket.get(bucket.index) || 0,
      };
    });
  }

  function emptySummary(window, branchId, at) {
    return {
      window,
      branchId,
      generatedAt: new Date(at).toISOString(),
      kpis: {
        revenue: 0, bookingRevenue: 0, fnbRevenue: 0, bookings: 0, tickets: 0,
        fnbOrders: 0, pointsEarned: 0, pointsRedeemed: 0, activeBranches: 0,
      },
      series: [],
      statusDistribution: [],
      branchRevenue: [],
      activities: [],
    };
  }

  function emptySales(window, branchId, at) {
    return {
      period: window,
      branchId,
      generatedAt: new Date(at).toISOString(),
      totals: { revenue: 0, bookings: 0, tickets: 0, avgBooking: 0 },
      previousTotals: { revenue: 0, bookings: 0, tickets: 0 },
      series: [],
      branchRevenue: [],
      movies: [],
    };
  }

  return {
    async hasReportPermission(userId, at) {
      const scope = await readViewScope(userId, at);
      return scope.isGlobal || scope.branches.length > 0;
    },
    async listReportBranches(userId, at) {
      const scope = await readViewScope(userId, at);
      if (scope.isGlobal) {
        const rows = (await request(userId, at).query(`SELECT CONVERT(varchar(20), b.branch_id) AS id,
          b.branch_code AS code, b.branch_name AS name FROM dbo.branches b ORDER BY b.branch_id;`)).recordset;
        return rows.map((row) => ({ id: row.id, code: row.code, name: row.name }));
      }
      return scope.branches;
    },
    async readReportSummary({ userId, window, branchId, buckets }, at) {
      const scope = await readViewScope(userId, at);
      if (!scope.isGlobal && branchId !== null && !scope.branches.some((branch) => branch.id === branchId)) {
        return emptySummary(window, branchId, at);
      }
      const args = { bucketed: true, bucketKind: buckets.bucketKind, from: buckets.from, to: buckets.to, branchId, isGlobal: scope.isGlobal };
      const [revenue, bookingRows, ticketRows, points, fnbOrders, statusDistribution, branchRevenue, activities, activeBranches] = await Promise.all([
        readRevenue(userId, at, args),
        readConfirmedBookings(userId, at, args),
        readTickets(userId, at, args),
        readPoints(userId, at, args),
        readFnbOrders(userId, at, args),
        readStatusDistribution(userId, at, args),
        readBranchRevenue(userId, at, args),
        readActivities(userId, at, { branchId, isGlobal: scope.isGlobal }),
        readActiveBranches(userId, at, { branchId, isGlobal: scope.isGlobal }),
      ]);
      const series = mergeSeries(buckets.list, revenue, bookingRows, ticketRows);
      return {
        window,
        branchId,
        generatedAt: new Date(at).toISOString(),
        kpis: {
          revenue: revenue.reduce((sum, row) => sum + row.bookingRevenue + row.fnbRevenue, 0),
          bookingRevenue: revenue.reduce((sum, row) => sum + row.bookingRevenue, 0),
          fnbRevenue: revenue.reduce((sum, row) => sum + row.fnbRevenue, 0),
          bookings: bookingRows.reduce((sum, row) => sum + row.count, 0),
          tickets: ticketRows.reduce((sum, row) => sum + row.count, 0),
          fnbOrders,
          pointsEarned: points.pointsEarned,
          pointsRedeemed: points.pointsRedeemed,
          activeBranches,
        },
        series,
        statusDistribution,
        branchRevenue,
        activities,
      };
    },
    async readReportSales({ userId, window, branchId, buckets, previous }, at) {
      const scope = await readViewScope(userId, at);
      if (!scope.isGlobal && branchId !== null && !scope.branches.some((branch) => branch.id === branchId)) {
        return emptySales(window, branchId, at);
      }
      const args = { bucketed: true, bucketKind: buckets.bucketKind, from: buckets.from, to: buckets.to, branchId, isGlobal: scope.isGlobal };
      const previousArgs = { bucketed: false, bucketKind: buckets.bucketKind, from: previous.from, to: previous.to, branchId, isGlobal: scope.isGlobal };
      const [revenue, bookingRows, ticketRows, previousRevenue, previousBookings, previousTickets, branchRevenue, movies] = await Promise.all([
        readRevenue(userId, at, args),
        readConfirmedBookings(userId, at, args),
        readTickets(userId, at, args),
        readRevenue(userId, at, previousArgs),
        readConfirmedBookings(userId, at, previousArgs),
        readTickets(userId, at, previousArgs),
        readBranchRevenue(userId, at, args),
        readMovies(userId, at, args),
      ]);
      const series = mergeSeries(buckets.list, revenue, bookingRows, ticketRows);
      const previousRevenueTotal = previousRevenue.reduce((sum, row) => sum + row.bookingRevenue + row.fnbRevenue, 0);
      const previousBookingsTotal = previousBookings.reduce((sum, row) => sum + row.count, 0);
      const previousTicketsTotal = previousTickets.reduce((sum, row) => sum + row.count, 0);
      const revenueTotal = revenue.reduce((sum, row) => sum + row.bookingRevenue + row.fnbRevenue, 0);
      const bookingsTotal = bookingRows.reduce((sum, row) => sum + row.count, 0);
      const ticketsTotal = ticketRows.reduce((sum, row) => sum + row.count, 0);
      return {
        period: window,
        branchId,
        generatedAt: new Date(at).toISOString(),
        totals: {
          revenue: revenueTotal,
          bookings: bookingsTotal,
          tickets: ticketsTotal,
          avgBooking: bookingsTotal > 0 ? Math.round((revenueTotal / bookingsTotal) * 100) / 100 : 0,
        },
        previousTotals: { revenue: previousRevenueTotal, bookings: previousBookingsTotal, tickets: previousTicketsTotal },
        series,
        branchRevenue,
        movies,
      };
    },
  };
}
