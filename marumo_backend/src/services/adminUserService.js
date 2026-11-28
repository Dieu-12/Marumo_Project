import { HttpError } from '../utils/validation.js';

export function createAdminUserService(repository, { now = Date.now } = {}) {
  return {
    list(query) {
      return repository.listCustomers({ ...query, limit: query.limit + 1 }, now());
    },
    async detail(userId) {
      const user = await repository.findCustomerById(userId);
      if (!user) throw new HttpError(404, 'USER_NOT_FOUND', 'Customer not found.');
      return user;
    },
    update(actorUserId, userId, input) {
      return repository.updateCustomerStatus({ actorUserId, userId, status: input.status }, now());
    },
  };
}
