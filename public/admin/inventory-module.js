let inventory = [];
let currentFilter = "all";
let editingId = null;
const itemModal = document.getElementById("item-modal");
const itemForm = document.getElementById("item-form");

async function request(url, options) {
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.message || "Request failed.");
  return result;
}

async function loadInventory() {
  try {
    const result = await request("/api/inventory");
    inventory = result.items;
    renderInventory();
    const movementItem = document.getElementById("movement-item");
    const selectedItem = movementItem.value;
    movementItem.innerHTML =
      '<option value="">Select item</option>' +
      inventory.map((item) => `<option value="${Number(item.id)}">${escapeHtml(item.name)} (${quantity(item.quantity)} ${escapeHtml(item.unit)})</option>`).join("");
    if (inventory.some((item) => String(item.id) === selectedItem)) {
      movementItem.value = selectedItem;
    }
  } catch (error) {
    showMessage("movement-message", error.message, true);
  }
}

function renderInventory() {
  const rows = inventory.filter((item) => currentFilter === "all" || item.type === currentFilter);
  document.getElementById("inventory-table").innerHTML = rows.length
    ? rows.map((item) => `<tr><td><strong>${escapeHtml(item.name)}</strong></td><td>${escapeHtml(item.type)}</td><td>${quantity(item.quantity)}</td><td>${escapeHtml(item.unit)}</td><td>${quantity(item.reorder_level)}</td><td><span class="${item.is_low ? "status-low" : "status-good"}">${item.is_low ? "Low" : "In Stock"}</span></td><td><button class="button secondary" data-edit="${Number(item.id)}">Edit</button> <button class="button danger" data-delete="${Number(item.id)}">Delete</button></td></tr>`).join("")
    : '<tr><td colspan="7" class="empty">No inventory items found.</td></tr>';
}

async function loadMovements() {
  try {
    const result = await request("/api/inventory/movements");
    document.getElementById("movement-table").innerHTML = result.movements.length
      ? result.movements.map((row) => `<tr><td>${escapeHtml(row.item_name)}</td><td>${escapeHtml(row.type)}</td><td>${quantity(row.quantity)} ${escapeHtml(row.unit)}</td><td>${escapeHtml(row.reason || "—")}</td><td>${escapeHtml(row.created_by || "—")}</td><td>${escapeHtml(row.created_at)}</td></tr>`).join("")
      : '<tr><td colspan="6" class="empty">No stock movements yet.</td></tr>';
  } catch (error) {
    document.getElementById("movement-table").innerHTML = `<tr><td colspan="6" class="empty">${escapeHtml(error.message)}</td></tr>`;
  }
}

async function loadOrders() {
  try {
    const result = await request("/api/inventory/orders");
    document.getElementById("orders-table").innerHTML = result.orders.length
      ? result.orders.map((row) => `<tr><td>#${Number(row.id)}</td><td>${escapeHtml(row.item_name)}</td><td>${Number(row.qty)}</td><td>${money(row.price)}</td><td>${money(row.total)}</td><td>${escapeHtml(row.created_by || "—")}</td><td>${escapeHtml(row.created_at)}</td></tr>`).join("")
      : '<tr><td colspan="7" class="empty">No orders yet.</td></tr>';
  } catch (error) {
    document.getElementById("orders-table").innerHTML = `<tr><td colspan="7" class="empty">${escapeHtml(error.message)}</td></tr>`;
  }
}

function openItem(item) {
  editingId = item ? item.id : null;
  itemForm.reset();
  document.getElementById("item-title").textContent = item ? "Edit Item" : "Add Item";
  document.getElementById("opening-quantity-field").classList.toggle("hidden", Boolean(item));
  if (item) {
    itemForm.elements.name.value = item.name;
    itemForm.elements.type.value = item.type;
    itemForm.elements.unit.value = item.unit;
    itemForm.elements.price.value = item.price;
    itemForm.elements.reorder_level.value = item.reorder_level;
  } else {
    itemForm.elements.unit.value = "pcs";
    itemForm.elements.price.value = "0";
    itemForm.elements.reorder_level.value = "5";
    itemForm.elements.quantity.value = "0";
  }
  showMessage("item-message", "");
  itemModal.classList.remove("hidden");
}

document.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => {
  currentFilter = button.dataset.filter;
  document.querySelectorAll("[data-filter]").forEach((tab) => tab.classList.toggle("active", tab === button));
  renderInventory();
}));
document.getElementById("add-item").addEventListener("click", () => openItem(null));
document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", () => itemModal.classList.add("hidden")));
document.getElementById("inventory-table").addEventListener("click", async (event) => {
  const edit = event.target.closest("[data-edit]");
  const remove = event.target.closest("[data-delete]");
  if (edit) openItem(inventory.find((item) => item.id === Number(edit.dataset.edit)));
  if (remove) {
    const id = Number(remove.dataset.delete);
    const item = inventory.find((row) => row.id === id);
    if (!confirm(`Delete ${item.name}?`)) return;
    try {
      const result = await request(`/api/inventory/items/${id}`, { method: "DELETE" });
      showToast(result.message);
      await Promise.all([loadInventory(), loadMovements(), loadOrders()]);
    } catch (error) {
      showToast(error.message, true);
    }
  }
});

itemForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(itemForm));
  for (const key of ["price", "reorder_level", "quantity"]) data[key] = Number(data[key] || 0);
  try {
    const result = await request(editingId ? `/api/inventory/items/${editingId}` : "/api/inventory/items", {
      method: editingId ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    itemModal.classList.add("hidden");
    showToast(result.message);
    await Promise.all([loadInventory(), loadMovements()]);
  } catch (error) {
    showMessage("item-message", error.message, true);
  }
});

document.getElementById("movement-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  data.item_id = Number(data.item_id);
  data.quantity = Number(data.quantity);
  try {
    const result = await request("/api/inventory/movement", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    showMessage("movement-message", result.message);
    event.currentTarget.reset();
    await Promise.all([loadInventory(), loadMovements()]);
  } catch (error) {
    showMessage("movement-message", error.message, true);
  }
});

function quantity(value) { return Number(value).toLocaleString("en-PH", { maximumFractionDigits: 2 }); }
function money(value) { return `PHP ${Number(value).toFixed(2)}`; }
function escapeHtml(value) { return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]); }
function showMessage(id, text, error = false) { const el = document.getElementById(id); el.textContent = text; el.className = `inventory-message ${error ? "error" : "success"}`; }
function showToast(message, error = false) { const toast = document.getElementById("toast"); toast.textContent = message; toast.className = `toast ${error ? "error" : ""}`; setTimeout(() => toast.classList.add("hidden"), 3500); }

loadInventory();
loadMovements();
loadOrders();
setInterval(loadInventory, 10000);
