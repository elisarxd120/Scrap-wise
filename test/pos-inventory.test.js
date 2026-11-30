const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const db = require("../models/database");
const posRoutes = require("../routes/pos");
const adminRoutes = require("../routes/admin");

test("POS categories notify Admin and completed sales deduct linked inventory", async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const isAdmin = req.originalUrl.startsWith("/admin");
    req.session = {
      user: {
        id: 1,
        full_name: isAdmin ? "Test Admin" : "Test POS",
        role: isAdmin ? "Admin" : "POS Staff",
      },
    };
    next();
  });
  app.use("/pos", posRoutes);
  app.use("/admin", adminRoutes);

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const category = `POS Test ${process.pid}`;
  const renamedCategory = `${category} Renamed`;
  const menuItemIds = [];
  const inventoryItemIds = [];
  const transactionIds = [];
  const heldOrderIds = [];

  async function request(url, options = {}) {
    const response = await fetch(`${baseUrl}${url}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    return { response, body: await response.json() };
  }

  try {
    const categoryResult = await request("/pos/api/menu/categories", {
      method: "POST",
      body: JSON.stringify({ category }),
    });
    assert.equal(categoryResult.response.status, 201);

    const adminAlerts = await request("/admin/api/alerts");
    assert.ok(
      adminAlerts.body.some((alert) => alert.message.includes(`added the menu category "${category}"`)),
    );

    const directMenu = await request("/pos/api/menu", {
      method: "POST",
      body: JSON.stringify({ category, name: `${category} Direct`, price: 10 }),
    });
    assert.equal(directMenu.response.status, 201);
    menuItemIds.push(directMenu.body.id);
    let inventoryItem = db
      .prepare("SELECT * FROM inventory_items WHERE menu_item_id = ?")
      .get(directMenu.body.id);
    assert.ok(inventoryItem);
    inventoryItemIds.push(inventoryItem.id);
    assert.equal(inventoryItem.name, `${category} Direct`);
    assert.equal(inventoryItem.category, category);
    const stockUpdate = await request(
      `/admin/api/inventory/${inventoryItem.id}`,
      {
        method: "PUT",
        body: JSON.stringify({
          name: inventoryItem.name,
          category: inventoryItem.category,
          unit: inventoryItem.unit,
          quantity: 3,
          reorder_level: 1,
        }),
      },
    );
    assert.equal(stockUpdate.response.status, 200);

    const checkout = await request("/pos/api/checkout", {
      method: "POST",
      body: JSON.stringify({
        order_type: "take-out",
        payment_method: "Cash",
        items: [{ menu_item_id: directMenu.body.id, quantity: 2 }],
      }),
    });
    assert.equal(checkout.response.status, 201);
    transactionIds.push(checkout.body.id);
    assert.equal(
      db.prepare("SELECT quantity FROM inventory_items WHERE id = ?").get(inventoryItem.id)
        .quantity,
      1,
    );
    assert.equal(
      db
        .prepare(
          "SELECT quantity FROM stock_movements WHERE item_id = ? AND reason LIKE 'POS sale %'",
        )
        .get(inventoryItem.id).quantity,
      2,
    );
    const lowStockAlerts = await request("/admin/api/alerts");
    assert.ok(
      lowStockAlerts.body.some(
        (alert) =>
          alert.alert_type === "low-stock" &&
          alert.message.includes(`${category} Direct`) &&
          alert.message.includes("1.00 pcs remaining"),
      ),
    );

    const transactionLine = db
      .prepare("SELECT id FROM transaction_items WHERE transaction_id = ?")
      .get(checkout.body.id);
    const correction = await request(
      `/admin/api/transactions/${checkout.body.id}`,
      {
        method: "PUT",
        body: JSON.stringify({
          payment_method: "Cash",
          items: [
            {
              id: transactionLine.id,
              item_name: `${category} Direct`,
              quantity: 1,
              unit_price: 10,
            },
          ],
        }),
      },
    );
    assert.equal(correction.response.status, 200);
    assert.equal(
      db.prepare("SELECT quantity FROM inventory_items WHERE id = ?").get(inventoryItem.id)
        .quantity,
      2,
    );
    const voided = await request(
      `/admin/api/transactions/${checkout.body.id}/void`,
      {
        method: "POST",
        body: JSON.stringify({ reason: "Test correction" }),
      },
    );
    assert.equal(voided.response.status, 200);
    assert.equal(
      db.prepare("SELECT quantity FROM inventory_items WHERE id = ?").get(inventoryItem.id)
        .quantity,
      3,
    );

    const outOfStockCheckout = await request("/pos/api/checkout", {
      method: "POST",
      body: JSON.stringify({
        order_type: "take-out",
        payment_method: "Cash",
        items: [{ menu_item_id: directMenu.body.id, quantity: 4 }],
      }),
    });
    assert.equal(outOfStockCheckout.response.status, 409);
    assert.match(outOfStockCheckout.body.error, /Not enough stock/);
    assert.equal(
      db.prepare("SELECT quantity FROM inventory_items WHERE id = ?").get(inventoryItem.id)
        .quantity,
      3,
    );
    const restock = await request("/admin/api/inventory/movements", {
      method: "POST",
      body: JSON.stringify({
        item_id: inventoryItem.id,
        movement_type: "in",
        quantity: 2,
        movement_date: new Date().toISOString().slice(0, 10),
        reason: "Test restock",
      }),
    });
    assert.equal(restock.response.status, 201);
    const resolvedAlert = (await request("/admin/api/alerts")).body.find(
      (alert) =>
        alert.alert_type === "low-stock" &&
        alert.message.includes(`${category} Direct`),
    );
    assert.equal(resolvedAlert.is_read, 1);

    const heldMenu = await request("/pos/api/menu", {
      method: "POST",
      body: JSON.stringify({ category, name: `${category} Held`, price: 12 }),
    });
    assert.equal(heldMenu.response.status, 201);
    menuItemIds.push(heldMenu.body.id);
    inventoryItem = db
      .prepare("SELECT * FROM inventory_items WHERE menu_item_id = ?")
      .get(heldMenu.body.id);
    inventoryItemIds.push(inventoryItem.id);
    const heldStockUpdate = await request(
      `/admin/api/inventory/${inventoryItem.id}`,
      {
        method: "PUT",
        body: JSON.stringify({
          name: inventoryItem.name,
          category: inventoryItem.category,
          unit: inventoryItem.unit,
          quantity: 2,
          reorder_level: 1,
        }),
      },
    );
    assert.equal(heldStockUpdate.response.status, 200);

    const heldOrder = await request("/pos/api/orders", {
      method: "POST",
      body: JSON.stringify({
        order_type: "take-out",
        items: [{ menu_item_id: heldMenu.body.id, quantity: 1 }],
      }),
    });
    assert.equal(heldOrder.response.status, 201);
    heldOrderIds.push(heldOrder.body.id);
    assert.equal(
      db.prepare("SELECT quantity FROM inventory_items WHERE id = ?").get(inventoryItem.id)
        .quantity,
      2,
    );

    const heldCheckout = await request(
      `/pos/api/orders/${heldOrder.body.id}/checkout`,
      {
        method: "POST",
        body: JSON.stringify({ payment_method: "Cash" }),
      },
    );
    assert.equal(heldCheckout.response.status, 201);
    transactionIds.push(heldCheckout.body.id);
    assert.equal(
      db.prepare("SELECT quantity FROM inventory_items WHERE id = ?").get(inventoryItem.id)
        .quantity,
      1,
    );

    const rename = await request(
      `/pos/api/menu/categories/${encodeURIComponent(category)}`,
      {
        method: "PUT",
        body: JSON.stringify({ category: renamedCategory }),
      },
    );
    assert.equal(rename.response.status, 200);
    assert.equal(
      db.prepare("SELECT category FROM menu_items WHERE id = ?").get(directMenu.body.id)
        .category,
      renamedCategory,
    );
    assert.equal(
      db.prepare("SELECT category FROM inventory_items WHERE id = ?").get(inventoryItemIds[0])
        .category,
      renamedCategory,
    );

    const inventoryPage = await fetch(`${baseUrl}/admin/inventory`);
    assert.equal(inventoryPage.status, 200);
    assert.match(await inventoryPage.text(), /item-search/);
    const removedPosPage = await fetch(`${baseUrl}/pos/inventory`);
    assert.equal(removedPosPage.status, 404);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    const cleanup = db.transaction(() => {
      for (const id of heldOrderIds)
        db.prepare("DELETE FROM pos_orders WHERE id = ?").run(id);
      for (const id of transactionIds)
        db.prepare("DELETE FROM transactions WHERE id = ?").run(id);
      for (const itemId of inventoryItemIds) {
        db.prepare("DELETE FROM stock_movements WHERE item_id = ?").run(itemId);
        db.prepare("DELETE FROM alerts WHERE entity_type = 'inventory_item' AND entity_id = ?")
          .run(itemId);
        db.prepare("DELETE FROM inventory_items WHERE id = ?").run(itemId);
      }
      for (const id of menuItemIds) {
        db.prepare("UPDATE transaction_items SET item_id = NULL WHERE item_id = ?").run(id);
        db.prepare("UPDATE pos_order_items SET menu_item_id = NULL WHERE menu_item_id = ?")
          .run(id);
        db.prepare("DELETE FROM menu_items WHERE id = ?").run(id);
      }
      db.prepare("DELETE FROM alerts WHERE message LIKE ?").run(`%${category}%`);
      db.prepare("DELETE FROM menu_categories WHERE category IN (?, ?)").run(
        category,
        renamedCategory,
      );
    });
    cleanup();
  }
});
