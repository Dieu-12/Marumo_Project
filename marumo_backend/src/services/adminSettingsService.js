export function createAdminSettingsService(repository, { now = Date.now } = {}) {
  return {
    listBranches() {
      return repository.listAdminSettingBranches();
    },
    list(branchId) {
      return repository.readAdminSettings({ branchId });
    },
    update(actorUserId, input) {
      return repository.updateAdminSettings({ actorUserId, ...input }, now());
    },
  };
}
