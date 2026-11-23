const express = require("express");
const db = require("../db");
const userDb = require("../models/database");
const { changeStock, checkLowStock } = require("../inventory");

const router = express.Router();

function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: "Please log in first." });
  }
  next();
}

function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.session.user) {
      return res.status(401).json({ success: false, message: "Please log in first." });
    }
    if (!roles.includes(req.session.user.role)) {
      return res.status(403).json({ success: false, message: "You do not have permission to do that." });
    }
    next();
  };
}

function usernameFor(req) {
  const user = userDb
    .prepare("SELECT username FROM users WHERE id = ?")
    .get(req.session.user.id);
  return user ? user.username : req.session.user.full_name;
}

function routeError(res, error) {
  console.error("Inventory API error:", error);
  const status = error.message.startsWith("Not enough stock:") ? 400 : 500;
  return res.status(status).json({ success: false, message: error.message });
}

router.get("/inventory", requireLogin, (req, res) => {
  try {
    const items = db
      .prepare(
        `SELECT id, name, type, unit, price, quantity, reorder_level,
                quantity <= reorder_level AS is_low
         FROM inventory_items ORDER BY type ASC, name ASC`,
      )
      .all();
    return res.json({ success: true, items });
  } catch (error) {
    return routeError(res, error);
  }
});

router.get("/pos/menu", requireRoles("POS Staff", "Admin"), (req, res) => {
  try {
    const items = db
      .prepare(
        `SELECT id, name, price, quantity FROM inventory_items
         WHERE type = 'menu' AND quantity > 0 ORDER BY name ASC`,
      )
      .all();
    return res.json({ success: true, items });
  } catch (error) {
    return routeError(res, error);
  }
});

router.post("/pos/order", requireRoles("POS Staff", "Admin"), async (req, res) => {
  try {
    const body = req.body || {};
    if (!Array.isArray(body.items) || body.items.length === 0) {
      return res.status(400).json({ success: false, message: "Add at least one menu item." });
    }
    const items = [];
    for (const entry of body.items) {
      if (!entry || typeof entry !== "object") {
        return res.status(400).json({ success: false, message: "Each order item must be an object." });
      }
      const itemId = Number(entry.item_id);
      const qty = Number(entry.qty);
      if (!Number.isInteger(itemId) || itemId < 1) {
        return res.status(400).json({ success: false, message: "Each order item must have a valid item_id." });
      }
      if (!Number.isInteger(qty) || qty < 1) {
        return res.status(400).json({ success: false, message: "Quantities must be positive whole numbers." });
      }
      const item = db
        .prepare("SELECT id, name, price FROM inventory_items WHERE id = ? AND type = 'menu'")
        .get(itemId);
      if (!item) {
        return res.status(400).json({ success: false, message: "One of the menu items no longer exists." });
      }
      items.push({ ...item, qty });
    }

    const username = usernameFor(req);
    const orderId = db.transaction(() => {
      const total =
        Math.round(items.reduce((sum, item) => sum + Number(item.price) * item.qty, 0) * 100) / 100;
      const order = db
        .prepare("INSERT INTO orders (total, created_by) VALUES (?, ?)")
        .run(total, username);
      const insertOrderItem = db.prepare(
        "INSERT INTO order_items (order_id, item_id, qty, price) VALUES (?, ?, ?, ?)",
      );
      for (const item of items) {
        insertOrderItem.run(order.lastInsertRowid, item.id, item.qty, item.price);
        changeStock(item.id, -item.qty, "SALE", `Order #${order.lastInsertRowid}`, username);
      }
      return order.lastInsertRowid;
    })();

    await checkLowStock(items.map((item) => item.id));
    return res.status(201).json({ success: true, message: "Order placed.", orderId });
  } catch (error) {
    return routeError(res, error);
  }
});

router.post("/inventory/movement", requireRoles("Kitchen Staff", "Admin"), async (req, res) => {
  try {
    const body = req.body || {};
    const itemId = Number(body.item_id);
    const type = String(body.type || "");
    const quantity = Number(body.quantity);
    const reason = String(body.reason || "").trim().slice(0, 300);
    if (!Number.isInteger(itemId) || itemId < 1) {
      return res.status(400).json({ success: false, message: "Select a valid inventory item." });
    }
    if (!["IN", "OUT"].includes(type)) {
      return res.status(400).json({ success: false, message: "Movement type must be IN or OUT." });
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ success: false, message: "Quantity must be greater than zero." });
    }

    const username = usernameFor(req);
    db.transaction(() => {
      changeStock(itemId, type === "IN" ? quantity : -quantity, type, reason, username);
    })();
    await checkLowStock([itemId]);
    return res.status(201).json({ success: true, message: "Stock movement recorded." });
  } catch (error) {
    return routeError(res, error);
  }
});

router.post("/inventory/items", requireRoles("Admin"), async (req, res) => {
  try {
    const data = validateItem(req.body, true);
    if (data.error) {
      return res.status(400).json({ success: false, message: data.error });
    }
    const duplicate = db
      .prepare("SELECT id FROM inventory_items WHERE lower(name) = lower(?)")
      .get(data.name);
    if (duplicate) {
      return res.status(409).json({ success: false, message: "An item with that name already exists." });
    }

    const username = usernameFor(req);
    const itemId = db.transaction(() => {
      const result = db
        .prepare(
          "INSERT INTO inventory_items (name, type, unit, price, reorder_level) VALUES (?, ?, ?, ?, ?)",
        )
        .run(data.name, data.type, data.unit, data.price, data.reorder_level);
      if (data.quantity > 0) {
        changeStock(result.lastInsertRowid, data.quantity, "IN", "Opening quantity", username);
      }
      return result.lastInsertRowid;
    })();
    if (data.quantity > 0) await checkLowStock([itemId]);
    return res.status(201).json({ success: true, message: "Inventory item created.", itemId });
  } catch (error) {
    return routeError(res, error);
  }
});

router.put("/inventory/items/:id", requireRoles("Admin"), async (req, res) => {
  try {
    const data = validateItem(req.body, false);
    if (data.error) {
      return res.status(400).json({ success: false, message: data.error });
    }
    const item = db.prepare("SELECT id FROM inventory_items WHERE id = ?").get(req.params.id);
    if (!item) {
      return res.status(404).json({ success: false, message: "Inventory item not found." });
    }
    const duplicate = db
      .prepare("SELECT id FROM inventory_items WHERE lower(name) = lower(?) AND id != ?")
      .get(data.name, req.params.id);
    if (duplicate) {
      return res.status(409).json({ success: false, message: "An item with that name already exists." });
    }
    db.prepare(
      "UPDATE inventory_items SET name = ?, type = ?, unit = ?, price = ?, reorder_level = ? WHERE id = ?",
    ).run(data.name, data.type, data.unit, data.price, data.reorder_level, req.params.id);
    await checkLowStock([Number(req.params.id)]);
    return res.json({ success: true, message: "Inventory item updated." });
  } catch (error) {
    return routeError(res, error);
  }
});

router.delete("/inventory/items/:id", requireRoles("Admin"), (req, res) => {
  try {
    const item = db.prepare("SELECT id FROM inventory_items WHERE id = ?").get(req.params.id);
    if (!item) {
      return res.status(404).json({ success: false, message: "Inventory item not found." });
    }
    const inOrders = db.prepare("SELECT id FROM order_items WHERE item_id = ? LIMIT 1").get(item.id);
    const inMovements = db.prepare("SELECT id FROM stock_movements WHERE item_id = ? LIMIT 1").get(item.id);
    if (inOrders || inMovements) {
      return res.status(409).json({
        success: false,
        message: "This item has order or stock history and cannot be deleted. Deactivate it instead.",
      });
    }
    db.prepare("DELETE FROM inventory_items WHERE id = ?").run(item.id);
    return res.json({ success: true, message: "Inventory item deleted." });
  } catch (error) {
    return routeError(res, error);
  }
});

router.get("/inventory/movements", requireRoles("Admin"), (req, res) => {
  try {
    const movements = db
      .prepare(
        `SELECT m.id, m.item_id, i.name AS item_name, i.unit, m.type,
                m.quantity, m.reason, m.created_by, m.created_at
         FROM stock_movements m JOIN inventory_items i ON i.id = m.item_id
         ORDER BY m.created_at DESC, m.id DESC`,
      )
      .all();
    return res.json({ success: true, movements });
  } catch (error) {
    return routeError(res, error);
  }
});

router.get("/inventory/orders", requireRoles("Admin"), (req, res) => {
  try {
    const orders = db
      .prepare(
        `SELECT o.id, o.total, o.created_by, o.created_at,
                i.name AS item_name, oi.qty, oi.price
         FROM orders o JOIN order_items oi ON oi.order_id = o.id
         JOIN inventory_items i ON i.id = oi.item_id
         ORDER BY o.created_at DESC, o.id DESC, oi.id ASC`,
      )
      .all();
    return res.json({ success: true, orders });
  } catch (error) {
    return routeError(res, error);
  }
});

function validateItem(body, includeQuantity) {
  const input = body || {};
  const name = String(input.name || "").trim();
  const type = String(input.type || "");
  const unit = String(input.unit || "pcs").trim();
  const price = Number(input.price ?? 0);
  const reorder_level = Number(input.reorder_level ?? 5);
  const quantity = includeQuantity ? Number(input.quantity ?? 0) : 0;
  if (!name) return { error: "Item name is required." };
  if (!["menu", "condiment"].includes(type)) return { error: "Type must be menu or condiment." };
  if (!unit) return { error: "Unit is required." };
  if (!Number.isFinite(price) || price < 0) return { error: "Price must be zero or greater." };
  if (!Number.isFinite(reorder_level) || reorder_level < 0) {
    return { error: "Reorder level must be zero or greater." };
  }
  if (!Number.isFinite(quantity) || quantity < 0) {
    return { error: "Opening quantity must be zero or greater." };
  }
  return { name, type, unit, price, reorder_level, quantity };
}

module.exports = router;
