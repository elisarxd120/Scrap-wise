const db = require("./db");
const { sendLowStockEmail } = require("./mailer");
const pendingAlerts = new Set();

const updateStock = db.transaction((itemId, delta, type, reason, user) => {
  const item = db
    .prepare("SELECT name FROM inventory_items WHERE id = ?")
    .get(itemId);
  const result = db
    .prepare(
      "UPDATE inventory_items SET quantity = quantity + ? WHERE id = ? AND quantity + ? >= 0",
    )
    .run(delta, itemId, delta);

  if (!result.changes) {
    throw new Error(`Not enough stock: ${item ? item.name : `item #${itemId}`}`);
  }

  db.prepare(
    `INSERT INTO stock_movements (item_id, type, quantity, reason, created_by)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(itemId, type, Math.abs(delta), reason, user);
});

function changeStock(itemId, delta, type, reason, user) {
  updateStock(itemId, delta, type, reason, user);
}

async function checkLowStock(itemIds) {
  const ids = [...new Set(itemIds.map(Number).filter(Number.isInteger))];
  if (!ids.length) return;

  const findLowItem = db.prepare(
    `SELECT id, name, quantity, unit, reorder_level
     FROM inventory_items
     WHERE id = ? AND quantity <= reorder_level AND low_stock_alerted = 0`,
  );
  const lowItems = ids
    .map((id) => findLowItem.get(id))
    .filter((item) => item && !pendingAlerts.has(item.id));

  if (lowItems.length) {
    lowItems.forEach((item) => pendingAlerts.add(item.id));
    try {
      await sendLowStockEmail(lowItems);
      const markAlerted = db.prepare(
        `UPDATE inventory_items SET low_stock_alerted = 1
         WHERE id = ? AND quantity <= reorder_level`,
      );
      for (const item of lowItems) markAlerted.run(item.id);
    } catch (error) {
      console.error("Unable to send low stock email:", error);
    } finally {
      lowItems.forEach((item) => pendingAlerts.delete(item.id));
    }
  }

  const resetAlert = db.prepare(
    "UPDATE inventory_items SET low_stock_alerted = 0 WHERE id = ? AND quantity > reorder_level",
  );
  for (const id of ids) resetAlert.run(id);
}

module.exports = { changeStock, checkLowStock };
