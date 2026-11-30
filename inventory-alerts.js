function refreshLowStockAlert(db, itemId) {
  const item = db
    .prepare(
      `SELECT id, name, category, unit, quantity, reorder_level
       FROM inventory_items WHERE id = ?`,
    )
    .get(itemId);
  if (!item) return;

  if (Number(item.quantity) <= Number(item.reorder_level)) {
    const message = `${item.category} / ${item.name} is low or out of stock (${Number(item.quantity).toFixed(2)} ${item.unit} remaining; reorder at ${Number(item.reorder_level).toFixed(2)}).`;
    const unread = db
      .prepare(
        `SELECT id FROM alerts
         WHERE alert_type = 'low-stock' AND entity_type = 'inventory_item'
           AND entity_id = ? AND is_read = 0`,
      )
      .get(item.id);
    if (unread) {
      db.prepare("UPDATE alerts SET message = ? WHERE id = ?").run(
        message,
        unread.id,
      );
    } else {
      const legacyUnread = db
        .prepare(
          `SELECT id FROM alerts
           WHERE alert_type = 'low-stock' AND entity_type IS NULL AND is_read = 0
             AND instr(lower(message), lower(?)) > 0`,
        )
        .get(item.name);
      if (legacyUnread) {
        db.prepare(
          `UPDATE alerts SET message = ?, entity_type = 'inventory_item', entity_id = ?
           WHERE id = ?`,
        ).run(message, item.id, legacyUnread.id);
      } else {
        db.prepare(
          `INSERT INTO alerts (alert_type, message, is_read, entity_type, entity_id)
           VALUES ('low-stock', ?, 0, 'inventory_item', ?)`,
        ).run(message, item.id);
      }
    }
    return;
  }

  db.prepare(
    `UPDATE alerts SET is_read = 1
     WHERE alert_type = 'low-stock' AND entity_type = 'inventory_item'
       AND entity_id = ? AND is_read = 0`,
  ).run(item.id);
  db.prepare(
    `UPDATE alerts SET is_read = 1
     WHERE alert_type = 'low-stock' AND entity_type IS NULL AND is_read = 0
       AND instr(lower(message), lower(?)) > 0`,
  ).run(item.name);
}

module.exports = { refreshLowStockAlert };
