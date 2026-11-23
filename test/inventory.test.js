const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const db = require("../db");
const { changeStock } = require("../inventory");
const inventoryRoutes = require("../routes/inventory");

test("stock changes record movement and reject overselling atomically", () => {
  const name = `inventory-test-${process.pid}`;
  const rollback = db.transaction(() => {
    const result = db
      .prepare(
        `INSERT INTO inventory_items
         (name, type, unit, price, quantity, reorder_level)
         VALUES (?, 'menu', 'pcs', 10, 0, 2)`,
      )
      .run(name);

    changeStock(result.lastInsertRowid, 4, "IN", "Test receipt", "test-user");
    assert.equal(
      db
        .prepare("SELECT quantity FROM inventory_items WHERE id = ?")
        .get(result.lastInsertRowid).quantity,
      4,
    );
    assert.throws(
      () =>
        changeStock(
          result.lastInsertRowid,
          -5,
          "SALE",
          "Test order",
          "test-user",
        ),
      new RegExp(`Not enough stock: ${name}`),
    );
    assert.equal(
      db
        .prepare("SELECT quantity FROM inventory_items WHERE id = ?")
        .get(result.lastInsertRowid).quantity,
      4,
    );
    assert.equal(
      db
        .prepare("SELECT COUNT(*) AS count FROM stock_movements WHERE item_id = ?")
        .get(result.lastInsertRowid).count,
      1,
    );
    throw new Error("rollback inventory test");
  });

  assert.throws(rollback, /rollback inventory test/);
  assert.equal(
    db
      .prepare("SELECT COUNT(*) AS count FROM inventory_items WHERE name = ?")
      .get(name).count,
    0,
  );
});

test("POS order rolls back all lines when one item is out of stock", async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = { user: { id: 1, role: "Admin", full_name: "Test Admin" } };
    next();
  });
  app.use("/api", inventoryRoutes);

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const stockedName = `stocked-${process.pid}`;
  const emptyName = `empty-${process.pid}`;
  const stocked = db
    .prepare(
      `INSERT INTO inventory_items
       (name, type, unit, price, quantity, reorder_level)
       VALUES (?, 'menu', 'pcs', 10, 1, 0)`,
    )
    .run(stockedName);
  const empty = db
    .prepare(
      `INSERT INTO inventory_items
       (name, type, unit, price, quantity, reorder_level)
       VALUES (?, 'menu', 'pcs', 20, 0, 0)`,
    )
    .run(emptyName);
  const originalOrderCount = db
    .prepare("SELECT COUNT(*) AS count FROM orders")
    .get().count;

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/pos/order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          { item_id: Number(stocked.lastInsertRowid), qty: 1, price: 10 },
          { item_id: Number(empty.lastInsertRowid), qty: 1, price: 20 },
        ],
      }),
    });
    const result = await response.json();

    assert.equal(response.status, 400);
    assert.equal(result.success, false);
    assert.match(result.message, new RegExp(`Not enough stock: ${emptyName}`));
    assert.equal(
      db
        .prepare("SELECT quantity FROM inventory_items WHERE id = ?")
        .get(stocked.lastInsertRowid).quantity,
      1,
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM orders").get().count, originalOrderCount);
    assert.equal(
      db
        .prepare("SELECT COUNT(*) AS count FROM stock_movements WHERE item_id = ?")
        .get(stocked.lastInsertRowid).count,
      0,
    );
  } finally {
    db.prepare("DELETE FROM inventory_items WHERE id IN (?, ?)").run(
      stocked.lastInsertRowid,
      empty.lastInsertRowid,
    );
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
