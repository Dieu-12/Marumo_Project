import { createAdminStaffService } from '../services/adminStaffService.js';
import { parseStaffAssignmentCreate, parseStaffAssignmentId, parseStaffAssignmentStatusUpdate, parseStaffAssignmentsQuery } from '../utils/adminStaffValidation.js';

export function createAdminStaffController(repository, { now = Date.now } = {}) {
  const service = createAdminStaffService(repository, { now });
  return {
    async options(req, res) {
      res.json(await service.options(req.session.userId, now()));
    },
    async list(req, res) {
      const query = parseStaffAssignmentsQuery(req.query);
      const rows = await service.list(req.session.userId, query, now());
      const assignments = rows.slice(0, query.limit);
      res.json({ assignments, nextAfter: rows.length > query.limit ? assignments.at(-1).id : null });
    },
    async detail(req, res) {
      res.json({ assignment: await service.detail(req.session.userId, parseStaffAssignmentId(req.params.assignmentId), now()) });
    },
    async create(req, res) {
      res.status(201).json({ assignment: await service.create(req.session.userId, parseStaffAssignmentCreate(req.body), now()) });
    },
    async update(req, res) {
      res.json({ assignment: await service.update(req.session.userId, parseStaffAssignmentId(req.params.assignmentId), parseStaffAssignmentStatusUpdate(req.body), now()) });
    },
  };
}
