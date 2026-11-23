let menuItems = [];
let cart = [];

async function loadMenu() {
  const menu = document.getElementById("menu");
  try {
    const response = await fetch("/api/pos/menu");
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || "Unable to load menu.");
    menuItems = result.items;
    renderMenu();
  } catch (error) {
    menu.textContent = error.message;
  }
}

function renderMenu() {
  document.getElementById("menu").innerHTML = menuItems.length
    ? menuItems.map((item) => `<article class="inventory-menu-card"><h3>${escapeHtml(item.name)}</h3><p>PHP ${Number(item.price).toFixed(2)} · ${Number(item.quantity)} available</p><button type="button" data-add="${Number(item.id)}">Add to order</button></article>`).join("")
    : '<p class="empty">No menu items are currently in stock.</p>';
}

function renderCart() {
  document.getElementById("cart").innerHTML = cart.length
    ? cart.map((row) => `<div class="cart-row"><div><strong>${escapeHtml(row.name)}</strong><small>PHP ${Number(row.price).toFixed(2)} each</small></div><input type="number" min="1" max="${Number(row.quantity)}" value="${row.qty}" data-qty="${Number(row.id)}" aria-label="Quantity for ${escapeHtml(row.name)}"><button type="button" class="remove-cart-item" data-remove="${Number(row.id)}" aria-label="Remove ${escapeHtml(row.name)}">×</button></div>`).join("")
    : '<p class="empty">No items yet.</p>';
  const total = cart.reduce((sum, item) => sum + Number(item.price) * item.qty, 0);
  document.getElementById("total").textContent = `PHP ${total.toFixed(2)}`;
}

document.getElementById("menu").addEventListener("click", (event) => {
  const button = event.target.closest("[data-add]");
  if (!button) return;
  const item = menuItems.find((row) => row.id === Number(button.dataset.add));
  if (!item) return;
  const existing = cart.find((row) => row.id === item.id);
  if (existing) {
    if (existing.qty >= item.quantity) return showMessage(`Only ${item.quantity} ${item.name} available.`);
    existing.qty += 1;
  } else {
    cart.push({ ...item, qty: 1 });
  }
  showMessage("");
  renderCart();
});

document.getElementById("cart").addEventListener("change", (event) => {
  const input = event.target.closest("[data-qty]");
  if (!input) return;
  const row = cart.find((item) => item.id === Number(input.dataset.qty));
  if (!row) return;
  const qty = Number(input.value);
  if (!Number.isInteger(qty) || qty < 1 || qty > row.quantity) {
    showMessage(`Quantity must be between 1 and ${row.quantity}.`);
    input.value = row.qty;
    return;
  }
  row.qty = qty;
  showMessage("");
  renderCart();
});

document.getElementById("cart").addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove]");
  if (!button) return;
  cart = cart.filter((item) => item.id !== Number(button.dataset.remove));
  renderCart();
});

document.getElementById("submit-order").addEventListener("click", async (event) => {
  if (!cart.length) return showMessage("Add at least one menu item.");
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await fetch("/api/pos/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: cart.map((item) => ({ item_id: item.id, qty: item.qty, price: item.price })) }),
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || "Unable to place order.");
    cart = [];
    renderCart();
    showMessage(`Order #${result.orderId} placed successfully.`);
    await loadMenu();
  } catch (error) {
    showMessage(error.message);
  } finally {
    button.disabled = false;
  }
});

function showMessage(message) { document.getElementById("order-message").textContent = message; }
function escapeHtml(value) { return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]); }

loadMenu();
