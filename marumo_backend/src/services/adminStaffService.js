import { HttpError } from '../utils/validation.js';

export function createAdminStaffService(repository, { now = Date.now } = {}) {
  return {
    options(userId, at) {
      return repository.staffOptions({ userId }, at);
    },
    list(userId, query, at) {
      return repository.listStaffAssignments({ userId, ...query, limit: query.limit + 1 }, at);
    },
    async detail(userId, assignmentId, at) {
      const assignment = await repository.findStaffAssignmentById({ userId, assignmentId }, at);
      if (!assignment) throw new HttpError(404, 'STAFF_ASSIGNMENT_NOT_FOUND', 'Staff assignment not found.');
      return assignment;
    },
    async create(userId, input, at) {
      const startsAt = input.startsAt ?? new Date(at).toISOString();
      if (input.endsAt !== null && input.endsAt <= startsAt) {
        throw new HttpError(400, 'INVALID_INPUT', 'endsAt must be after startsAt.');
      }
      return repository.createStaffAssignment({ userId, input: { ...input, startsAt } }, at);
    },
    update(userId, assignmentId, input, at) {
      return repository.updateStaffAssignmentStatus({ userId, assignmentId, status: input.status }, at);
    },
  };
}
