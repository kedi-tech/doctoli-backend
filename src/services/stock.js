/**
 * Counted stock. An item whose quantity is null is not counted and is never touched here.
 *
 * Units leave the shelf when the order is prepared, not when it is placed: until
 * then the pharmacy can still refuse, and the patient can still give up.
 */

async function lockStock(t, pharmacyId, catalogueItemId) {
  await t.$queryRaw`SELECT quantity FROM PharmacyStock WHERE pharmacyId = ${pharmacyId} AND catalogueItemId = ${catalogueItemId} FOR UPDATE`;
  return t.pharmacyStock.findUnique({ where: { pharmacyId_catalogueItemId: { pharmacyId, catalogueItemId } } });
}

const writeQuantity = (t, row, quantity, inStock) =>
  t.pharmacyStock.update({
    where: { pharmacyId_catalogueItemId: { pharmacyId: row.pharmacyId, catalogueItemId: row.catalogueItemId } },
    data: { quantity, inStock },
  });

/**
 * Removes the prepared units. The pharmacist is holding the boxes, so a count
 * that is too low is wrong rather than blocking: it stops at zero, and the line
 * keeps what was really removed so a cancellation gives back exactly that.
 */
export async function takeStock(t, order) {
  // Always in the same order, so two orders prepared together cannot deadlock.
  const lines = await t.quoteLine.findMany({
    where: { orderId: order.id, refused: false, catalogueItemId: { not: null } },
    orderBy: [{ catalogueItemId: 'asc' }, { position: 'asc' }],
  });
  for (const line of lines) {
    const row = await lockStock(t, order.pharmacyId, line.catalogueItemId);
    if (!row || row.quantity === null) continue;
    const taken = Math.min(row.quantity, line.quantity);
    const left = row.quantity - taken;
    await writeQuantity(t, row, left, left > 0 && row.inStock);
    await t.quoteLine.update({ where: { id: line.id }, data: { stockTaken: taken } });
  }
}

/** Puts back what `takeStock` removed, for an order cancelled before it left the pharmacy. */
export async function returnStock(t, order) {
  const lines = await t.quoteLine.findMany({
    where: { orderId: order.id, stockTaken: { gt: 0 } },
    orderBy: [{ catalogueItemId: 'asc' }, { position: 'asc' }],
  });
  for (const line of lines) {
    const row = await lockStock(t, order.pharmacyId, line.catalogueItemId);
    if (row && row.quantity !== null) await writeQuantity(t, row, row.quantity + line.stockTaken, row.inStock || row.quantity === 0);
    await t.quoteLine.update({ where: { id: line.id }, data: { stockTaken: 0 } });
  }
}
