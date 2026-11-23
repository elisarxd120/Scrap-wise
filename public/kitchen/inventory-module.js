let inventory = [];
let currentFilter = "all";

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
    showMessage(error.message, true);
  }
}

function renderInventory() {
  const rows = inventory.filter((item) => currentFilter === "all" || item.type === currentFilter);
  document.getElementById("inventory-table").innerHTML = rows.length
    ? rows.map((item) => `<tr><td><strong>${escapeHtml(item.name)}</strong></td><td>${escapeHtml(item.type)}</td><td>${quantity(item.quantity)}</td><td>${escapeHtml(item.unit)}</td><td>${quantity(item.reorder_level)}</td><td><span class="${item.is_low ? "status-low" : "status-good"}">${item.is_low ? "Low" : "In Stock"}</span></td></tr>`).join("")
    : '<tr><td colspan="6">No inventory items found.</td></tr>';
}

document.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => {
  currentFilter = button.dataset.filter;
  document.querySelectorAll("[data-filter]").forEach((tab) => tab.classList.toggle("active", tab === button));
  renderInventory();
}));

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
    showMessage(result.message);
    event.currentTarget.reset();
    await loadInventory();
  } catch (error) {
    showMessage(error.message, true);
  }
});

function quantity(value) { return Number(value).toLocaleString("en-PH", { maximumFractionDigits: 2 }); }
function escapeHtml(value) { return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]); }
function showMessage(message, error = false) { const el = document.getElementById("movement-message"); el.textContent = message; el.className = `inventory-message ${error ? "error" : "success"}`; }

loadInventory();
setInterval(loadInventory, 10000);
