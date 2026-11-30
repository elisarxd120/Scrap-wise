const path = require("path");
const express = require("express");
const db = require("../models/database");
const { refreshLowStockAlert } = require("../inventory-alerts");

const router = express.Router();

function requirePos(req, res, next) {
  const isApiRequest = req.path.startsWith("/api/");
  if (!req.session.user) {
    if (isApiRequest)
      return res.status(401).json({ error: "Your session has expired." });
    return res.redirect("/");
  }
  if (req.session.user.role !== "POS Staff") {
    if (isApiRequest)
      return res.status(403).json({ error: "POS Staff access is required." });
    return res.status(403).send("Forbidden");
  }
  next();
}

router.use(requirePos);

router.get("/dashboard", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "pos", "dashboard.html"));
});

router.get("/api/menu", (req, res) => {
  res.json(
    db
      .prepare(
        `SELECT m.id, m.name, m.category, m.price, m.is_available,
                COALESCE(i.quantity, 0) AS inventory_quantity,
                COALESCE(i.unit, 'pcs') AS inventory_unit
         FROM menu_items m
         LEFT JOIN inventory_items i ON i.menu_item_id = m.id
         ORDER BY m.category ASC, m.name ASC`,
      )
      .all()
      .map((item) => ({ ...item, price: Number(item.price) })),
  );
});

router.get("/api/menu/categories", (req, res) => {
  res.json(
    db
      .prepare("SELECT category FROM menu_categories ORDER BY category COLLATE NOCASE ASC")
      .all()
      .map((row) => row.category),
  );
});

router.post("/api/menu/categories", (req, res) => {
  const category = String(req.body.category || "").trim();
  if (!category || category.length > 60)
    return res.status(400).json({ error: "Category must be between 1 and 60 characters." });
  const duplicate = db
    .prepare("SELECT category FROM menu_categories WHERE lower(category) = lower(?)")
    .get(category);
  if (duplicate)
    return res.status(409).json({ error: "That menu category already exists." });

  db.transaction(() => {
    db.prepare("INSERT INTO menu_categories (category) VALUES (?)").run(category);
    db.prepare(
      "INSERT INTO alerts (alert_type, message, is_read) VALUES ('menu-category-added', ?, 0)",
    ).run(
      `${req.session.user.full_name} added the menu category "${category}".`,
    );
  })();
  res.status(201).json({ success: true, category });
});

router.put("/api/menu/categories/:category", (req, res) => {
  const oldCategory = String(req.params.category || "").trim();
  const category = String(req.body.category || "").trim();
  if (!category || category.length > 60)
    return res.status(400).json({ error: "Category must be between 1 and 60 characters." });
  const existing = db
    .prepare("SELECT category FROM menu_categories WHERE category = ?")
    .get(oldCategory);
  if (!existing) return res.status(404).json({ error: "Menu category not found." });
  const duplicate = db
    .prepare("SELECT category FROM menu_categories WHERE lower(category) = lower(?) AND category != ?")
    .get(category, oldCategory);
  if (duplicate)
    return res.status(409).json({ error: "That menu category already exists." });

  db.transaction(() => {
    db.prepare("UPDATE menu_categories SET category = ? WHERE category = ?").run(
      category,
      oldCategory,
    );
    db.prepare("UPDATE menu_items SET category = ? WHERE category = ?").run(
      category,
      oldCategory,
    );
    db.prepare("UPDATE inventory_items SET category = ? WHERE category = ? AND menu_item_id IS NOT NULL").run(
      category,
      oldCategory,
    );
    db.prepare(
      "INSERT INTO alerts (alert_type, message, is_read) VALUES ('menu-category-updated', ?, 0)",
    ).run(
      `${req.session.user.full_name} renamed menu category "${oldCategory}" to "${category}".`,
    );
  })();
  res.json({ success: true, category });
});

router.get("/api/session", (req, res) => {
  res.json({
    full_name: req.session.user.full_name,
    role: req.session.user.role,
  });
});

function validateMenuItem(body) {
  const input = body || {};
  const name = String(input.name || "").trim();
  const category = String(input.category || "").trim();
  const price = Number(input.price);
  if (!name) return { error: "Menu item name is required." };
  if (!db.prepare("SELECT category FROM menu_categories WHERE category = ?").get(category))
    return { error: "Select a valid menu category." };
  if (!Number.isFinite(price) || price < 0)
    return { error: "Price must be zero or greater." };
  return { name, category, price };
}

function syncMenuInventory(menuItem) {
  let inventoryItem = db
    .prepare("SELECT id FROM inventory_items WHERE menu_item_id = ?")
    .get(menuItem.id);
  if (!inventoryItem) {
    inventoryItem = db
      .prepare(
        `SELECT id FROM inventory_items
         WHERE menu_item_id IS NULL AND lower(name) = lower(?) AND lower(category) = lower(?)`,
      )
      .get(menuItem.name, menuItem.category);
  }
  if (inventoryItem) {
    db.prepare(
      "UPDATE inventory_items SET menu_item_id = ?, name = ?, category = ? WHERE id = ?",
    ).run(menuItem.id, menuItem.name, menuItem.category, inventoryItem.id);
    return inventoryItem.id;
  }
  const result = db
    .prepare(
      `INSERT INTO inventory_items
       (name, category, unit, quantity, reorder_level, menu_item_id)
       VALUES (?, ?, 'pcs', 0, 5, ?)`,
    )
    .run(menuItem.name, menuItem.category, menuItem.id);
  return result.lastInsertRowid;
}

router.post("/api/menu", (req, res) => {
  const { name, category, price, error } = validateMenuItem(req.body);
  if (error) return res.status(400).json({ error });
  const duplicate = db
    .prepare("SELECT id FROM menu_items WHERE lower(name)=lower(?)")
    .get(name);
  if (duplicate)
    return res.status(409).json({ error: "That menu item name already exists." });

  const id = db.transaction(() => {
    const result = db
      .prepare("INSERT INTO menu_items (name, category, price) VALUES (?, ?, ?)")
      .run(name, category, price);
    const menuItem = { id: result.lastInsertRowid, name, category };
    const inventoryItemId = syncMenuInventory(menuItem);
    refreshLowStockAlert(db, inventoryItemId);
    return menuItem.id;
  })();
  res.status(201).json({ success: true, id });
});

router.put("/api/menu/:id", (req, res) => {
  const menuItem = db
    .prepare("SELECT * FROM menu_items WHERE id=?")
    .get(req.params.id);
  if (!menuItem) return res.status(404).json({ error: "Menu item not found." });

  const { name, category, price, error } = validateMenuItem(req.body);
  if (error) return res.status(400).json({ error });
  const isAvailable = req.body.is_available === true ? 1 : 0;
  const duplicate = db
    .prepare("SELECT id FROM menu_items WHERE lower(name)=lower(?) AND id<>?")
    .get(name, req.params.id);
  if (duplicate)
    return res.status(409).json({ error: "That menu item name already exists." });

  db.transaction(() => {
    db.prepare(
      "UPDATE menu_items SET name=?, category=?, price=?, is_available=? WHERE id=?",
    ).run(name, category, price, isAvailable, req.params.id);
    const inventoryItemId = syncMenuInventory({
      id: menuItem.id,
      name,
      category,
    });
    refreshLowStockAlert(db, inventoryItemId);
  })();
  res.json({ success: true });
});

router.delete("/api/menu/:id", (req, res) => {
  const menuItem = db
    .prepare("SELECT id FROM menu_items WHERE id=?")
    .get(req.params.id);
  if (!menuItem) return res.status(404).json({ error: "Menu item not found." });

  const removeMenuItem = db.transaction(() => {
    db.prepare("UPDATE inventory_items SET menu_item_id=NULL WHERE menu_item_id=?").run(menuItem.id);
    db.prepare("UPDATE transaction_items SET item_id=NULL WHERE item_id=?").run(menuItem.id);
    db.prepare("UPDATE pos_order_items SET menu_item_id=NULL WHERE menu_item_id=?").run(menuItem.id);
    db.prepare("DELETE FROM menu_items WHERE id=?").run(menuItem.id);
  });
  removeMenuItem();
  res.json({ success: true });
});

router.get("/api/orders", (req, res) => {
  const orders = db
    .prepare(
      `SELECT * FROM pos_orders WHERE cashier_id=? AND status='held'
       ORDER BY order_date DESC, id DESC`,
    )
    .all(req.session.user.id);
  res.json(
    orders.map((order) => ({
      ...order,
      items: db
        .prepare(
          "SELECT id, menu_item_id, item_name, quantity, unit_price, subtotal FROM pos_order_items WHERE order_id=? ORDER BY id ASC",
        )
        .all(order.id),
    })),
  );
});

router.get("/api/summary", (req, res) => {
  const today = new Date();
  const start = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}T00:00:00.000`;
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const end = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}T00:00:00.000`;
  const rows = db
    .prepare(
      `SELECT id, transaction_code, transaction_date, total, payment_method, status
       FROM transactions WHERE cashier_id=? AND transaction_date>=? AND transaction_date<? AND status='completed'
       ORDER BY transaction_date DESC, id DESC`,
    )
    .all(req.session.user.id, start, end);
  const sales = rows.reduce((sum, row) => sum + Number(row.total), 0);
  res.json({ sales, count: rows.length, transactions: rows });
});

function validateDiscount(value) {
  const percentage = Number(value ?? 0);
  return [0, 5].includes(percentage) ? percentage : NaN;
}

function validateServiceCharge(value) {
  const percentage = Number(value ?? 0);
  return [0, 3].includes(percentage) ? percentage : NaN;
}

function calculatePaymentAmounts(subtotal, discountPercentage, serviceChargePercentage) {
  const discountAmount = Math.round(subtotal * discountPercentage) / 100;
  const discountedSubtotal = subtotal - discountAmount;
  const serviceChargeAmount =
    Math.round(discountedSubtotal * serviceChargePercentage) / 100;
  return {
    discount_amount: discountAmount,
    service_charge_amount: serviceChargeAmount,
    total: Math.round((discountedSubtotal + serviceChargeAmount) * 100) / 100,
  };
}

function validateItems(body) {
  if (!Array.isArray(body.items) || body.items.length === 0) {
    return { error: "Add at least one menu item." };
  }
  const normalized = [];
  for (const entry of body.items) {
    const menuItem = db
      .prepare(
        "SELECT id, name, price, is_available FROM menu_items WHERE id=?",
      )
      .get(Number(entry.menu_item_id));
    if (!menuItem) return { error: "One of the menu items no longer exists." };
    if (menuItem.is_available !== 1)
      return { error: `${menuItem.name} is unavailable.` };
    const quantity = Number(entry.quantity);
    if (!Number.isInteger(quantity) || quantity < 1)
      return { error: "Quantities must be whole numbers of at least 1." };
    normalized.push({
      menu_item_id: menuItem.id,
      item_name: menuItem.name,
      quantity,
      unit_price: Number(menuItem.price),
      subtotal: Math.round(Number(menuItem.price) * quantity * 100) / 100,
    });
  }
  return { items: normalized };
}

router.post("/api/orders", (req, res) => {
  const orderType = String(req.body.order_type || "");
  if (!["dine-in", "take-out"].includes(orderType))
    return res.status(400).json({ error: "Select Dine-in or Take-out." });
  const tableNumber = String(req.body.table_number || "").trim();
  if (orderType === "dine-in" && !tableNumber)
    return res.status(400).json({ error: "Enter a table number for Dine-in." });
  const validated = validateItems(req.body);
  if (validated.error)
    return res.status(400).json({ error: validated.error });
  const total =
    Math.round(
      validated.items.reduce((sum, item) => sum + item.subtotal, 0) * 100,
    ) / 100;
  const code = `HLD-${Date.now().toString().slice(-8)}`;
  const createdAt = new Date().toISOString();
  const write = db.transaction(() => {
    const result = db
      .prepare(
        `INSERT INTO pos_orders
         (order_code, order_date, cashier_id, order_type, table_number, total, status)
         VALUES (?, ?, ?, ?, ?, ?, 'held')`,
      )
      .run(code, createdAt, req.session.user.id, orderType, tableNumber, total);
    const insertItem = db.prepare(
      `INSERT INTO pos_order_items
       (order_id, menu_item_id, item_name, quantity, unit_price, subtotal)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    validated.items.forEach((item) =>
      insertItem.run(
        result.lastInsertRowid,
        item.menu_item_id,
        item.item_name,
        item.quantity,
        item.unit_price,
        item.subtotal,
      ),
    );
    return result.lastInsertRowid;
  });
  res.status(201).json({ id: write(), code });
});

router.post("/api/orders/:id/cancel", (req, res) => {
  const order = db
    .prepare("SELECT * FROM pos_orders WHERE id=? AND cashier_id=?")
    .get(req.params.id, req.session.user.id);
  if (!order) return res.status(404).json({ error: "Held order not found." });
  if (order.status !== "held")
    return res.status(409).json({ error: "Only held orders can be cancelled." });
  db.prepare("UPDATE pos_orders SET status='cancelled' WHERE id=?").run(order.id);
  res.json({ success: true });
});

router.post("/api/orders/:id/checkout", (req, res) => {
  const paymentMethod = String(req.body.payment_method || "").trim();
  const discountPercentage = validateDiscount(req.body.discount_percentage);
  const serviceChargePercentage = validateServiceCharge(req.body.service_charge_percentage);
  const discountName = String(req.body.discount_name || "").trim();
  if (!Number.isFinite(discountPercentage))
    return res.status(400).json({ error: "Select a valid discount option." });
  if (!Number.isFinite(serviceChargePercentage))
    return res.status(400).json({ error: "Select a valid service charge option." });
  if ((discountPercentage === 0 && discountName) ||
      (discountPercentage === 5 && !["Birthday", "PWD", "Senior"].includes(discountName)))
    return res.status(400).json({ error: "Select a valid discount option." });
  const allowed = ["Cash", "GCash", "PayMaya"];
  if (!allowed.includes(paymentMethod))
    return res.status(400).json({ error: "Select a valid payment method." });
  const order = db
    .prepare("SELECT * FROM pos_orders WHERE id=? AND cashier_id=?")
    .get(req.params.id, req.session.user.id);
  if (!order) return res.status(404).json({ error: "Held order not found." });
  if (order.status !== "held")
    return res.status(409).json({ error: "This order is no longer held." });
  try {
    const result = checkout(req, order, paymentMethod, discountPercentage, discountName, serviceChargePercentage);
    res.status(201).json(result);
  } catch (error) {
    checkoutError(res, error);
  }
});

router.post("/api/checkout", (req, res) => {
  const paymentMethod = String(req.body.payment_method || "").trim();
  const discountPercentage = validateDiscount(req.body.discount_percentage);
  const serviceChargePercentage = validateServiceCharge(req.body.service_charge_percentage);
  const discountName = String(req.body.discount_name || "").trim();
  if (!Number.isFinite(discountPercentage))
    return res.status(400).json({ error: "Select a valid discount option." });
  if (!Number.isFinite(serviceChargePercentage))
    return res.status(400).json({ error: "Select a valid service charge option." });
  if ((discountPercentage === 0 && discountName) ||
      (discountPercentage === 5 && !["Birthday", "PWD", "Senior"].includes(discountName)))
    return res.status(400).json({ error: "Select a valid discount option." });
  const allowed = ["Cash", "GCash", "PayMaya"];
  if (!allowed.includes(paymentMethod))
    return res.status(400).json({ error: "Select a valid payment method." });
  const orderType = String(req.body.order_type || "");
  if (!["dine-in", "take-out"].includes(orderType))
    return res.status(400).json({ error: "Select Dine-in or Take-out." });
  const tableNumber = String(req.body.table_number || "").trim();
  if (orderType === "dine-in" && !tableNumber)
    return res.status(400).json({ error: "Enter a table number for Dine-in." });
  const validated = validateItems(req.body);
  if (validated.error)
    return res.status(400).json({ error: validated.error });
  const total =
    Math.round(
      validated.items.reduce((sum, item) => sum + item.subtotal, 0) * 100,
    ) / 100;
  const amounts = calculatePaymentAmounts(total, discountPercentage, serviceChargePercentage);
  const order = {
    id: null,
    order_code: `ORD-${Date.now().toString().slice(-8)}`,
    order_type: orderType,
    table_number: orderType === "dine-in" ? String(req.body.table_number || "").trim() : "",
    subtotal: total,
    ...amounts,
    discount_percentage: discountPercentage,
    discount_name: discountName,
    service_charge_percentage: serviceChargePercentage,
  };
  try {
    const result = db.transaction(() => {
      const transaction = insertTransaction(req, order, paymentMethod, validated.items);
      return transaction;
    })();
    res.status(201).json(result);
  } catch (error) {
    checkoutError(res, error);
  }
});

function insertTransaction(req, order, paymentMethod, items) {
  const now = new Date().toISOString();
  const code = order.order_code;
  const result = db
    .prepare(
      `INSERT INTO transactions
       (transaction_code, transaction_date, cashier_id, total, payment_method, status)
       VALUES (?, ?, ?, ?, ?, 'completed')`,
    )
    .run(code, now, req.session.user.id, order.total, paymentMethod);
  const insertItem = db.prepare(
    `INSERT INTO transaction_items
     (transaction_id, item_id, item_name, quantity, unit_price, subtotal)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  items.forEach((item) =>
    insertItem.run(
      result.lastInsertRowid,
      item.menu_item_id,
      item.item_name,
      item.quantity,
      item.unit_price,
      item.subtotal,
    ),
  );
  deductMenuInventory(req, items, code, now, result.lastInsertRowid);
  return {
    id: result.lastInsertRowid,
    transaction_code: code,
    transaction_date: now,
    subtotal: order.subtotal ?? order.total,
    total: order.total,
    discount_percentage: order.discount_percentage ?? 0,
    discount_name: order.discount_name || "",
    service_charge_percentage: order.service_charge_percentage ?? 0,
    discount_amount: order.discount_amount ?? 0,
    service_charge_amount: order.service_charge_amount ?? 0,
    payment_method: paymentMethod,
    order_type: order.order_type,
    table_number: order.table_number || "",
    items,
  };
}

function deductMenuInventory(req, items, transactionCode, now, transactionId) {
  const quantities = new Map();
  for (const item of items) {
    if (!item.menu_item_id)
      throw new Error("A menu item in this order is no longer available.");
    quantities.set(
      item.menu_item_id,
      (quantities.get(item.menu_item_id) || 0) + Number(item.quantity),
    );
  }

  const updateStock = db.prepare(
    "UPDATE inventory_items SET quantity = quantity - ? WHERE menu_item_id = ? AND quantity >= ?",
  );
  const findInventory = db.prepare(
    "SELECT id, name, quantity, unit FROM inventory_items WHERE menu_item_id = ?",
  );
  const insertMovement = db.prepare(
    `INSERT INTO stock_movements
     (item_id, movement_type, quantity, movement_date, reason, recorded_by)
     VALUES (?, 'out', ?, ?, ?, ?)`,
  );
  const recordDeduction = db.prepare(
    `INSERT INTO transaction_inventory_deductions
     (transaction_id, inventory_item_id, quantity) VALUES (?, ?, ?)`,
  );

  for (const [menuItemId, quantity] of quantities) {
    const inventoryItem = findInventory.get(menuItemId);
    if (!inventoryItem)
      throw new Error("Inventory is not set up for a menu item in this order.");
    const result = updateStock.run(quantity, menuItemId, quantity);
    if (!result.changes)
      throw new Error(
        `Not enough stock: ${inventoryItem.name} (${Number(inventoryItem.quantity)} ${inventoryItem.unit} remaining).`,
      );
    insertMovement.run(
      inventoryItem.id,
      quantity,
      now.slice(0, 10),
      `POS sale ${transactionCode}`,
      req.session.user.id,
    );
    recordDeduction.run(transactionId, inventoryItem.id, quantity);
    refreshLowStockAlert(db, inventoryItem.id);
  }
}

function checkoutError(res, error) {
  if (
    error.message.startsWith("Not enough stock:") ||
    error.message.startsWith("A menu item") ||
    error.message.startsWith("Inventory is not set up")
  ) {
    return res.status(409).json({ error: error.message });
  }
  console.error("POS checkout failed:", error);
  return res.status(500).json({ error: "Unable to complete checkout." });
}

function checkout(req, order, paymentMethod, discountPercentage, discountName, serviceChargePercentage) {
  const items = db
    .prepare(
      `SELECT menu_item_id, item_name, quantity, unit_price, subtotal
       FROM pos_order_items WHERE order_id=? ORDER BY id ASC`,
    )
    .all(order.id);
  const amounts = calculatePaymentAmounts(
    Number(order.total),
    discountPercentage,
    serviceChargePercentage,
  );
  return db.transaction(() => {
    const transaction = insertTransaction(
      req,
      {
        ...order,
        order_code: `ORD-${order.order_code.slice(-8)}`,
        subtotal: Number(order.total),
        ...amounts,
        discount_percentage: discountPercentage,
        discount_name: discountName,
        service_charge_percentage: serviceChargePercentage,
      },
      paymentMethod,
      items,
    );
    db.prepare(
      "UPDATE pos_orders SET status='paid', paid_transaction_id=? WHERE id=?",
    ).run(transaction.id, order.id);
    return transaction;
  })();
}

module.exports = router;
