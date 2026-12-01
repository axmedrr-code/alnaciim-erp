// The stores a Storekeeper works with: his own, and the stores of the people of his team (users.supervisor_id = him).
// req.user.warehouseIds is filled by the authenticate middleware; the helpers also accept a user with only assignedWarehouseId.
function storeIds(user) {
  if (Array.isArray(user && user.warehouseIds)) return user.warehouseIds;
  return user && user.assignedWarehouseId ? [Number(user.assignedWarehouseId)] : [];
}
const canUseStore = (user, warehouseId) => storeIds(user).includes(Number(warehouseId));
module.exports = { storeIds, canUseStore };
