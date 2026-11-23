const db = require("./db");
const { changeStock } = require("./inventory");

const insertItem = db.prepare(
  `INSERT INTO inventory_items (name, type, unit, price, reorder_level)
   SELECT ?, ?, ?, ?, ?
   WHERE NOT EXISTS (SELECT 1 FROM inventory_items WHERE lower(name) = lower(?))`,
);

db.transaction(() => {
  const icedTea = insertItem.run("Iced Tea", "menu", "pcs", 60, 3, "Iced Tea");
  if (icedTea.changes) {
    changeStock(icedTea.lastInsertRowid, 10, "IN", "Seed opening quantity", "seed");
  }
  const soySauce = insertItem.run("Soy Sauce", "condiment", "pcs", 0, 4, "Soy Sauce");
  if (soySauce.changes) {
    changeStock(soySauce.lastInsertRowid, 8, "IN", "Seed opening quantity", "seed");
  }
})();

console.log("Inventory sample items added when missing.");
