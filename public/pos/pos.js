let menu = [],
  menuCategories = [],
  cart = [],
  orderType = "dine-in",
  paymentMethod = "Cash",
  currentHeldId = null,
  filter = "all",
  currentMenuPage = 0,
  menuLoadError = "",
  menuLoaded = false,
  menuLayout = [4, 5].includes(Number(localStorage.getItem("pos-menu-layout")))
    ? Number(localStorage.getItem("pos-menu-layout"))
    : 4,
  menuEditorMode = "add",
  sessionUser = null;
const money = (value) =>
  `PHP ${Number(value || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const receiptMoney = (value) =>
  `₱${Number(value || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function discountPercentage() {
  return Number(document.getElementById("discount-percentage").value || 0);
}
function serviceChargePercentage() {
  return Number(document.getElementById("service-charge-percentage").value || 0);
}
function paymentTotal() {
  const discountAmount = Math.round(total() * discountPercentage()) / 100;
  const discountedSubtotal = total() - discountAmount;
  const serviceChargeAmount =
    Math.round(discountedSubtotal * serviceChargePercentage()) / 100;
  return Math.round((discountedSubtotal + serviceChargeAmount) * 100) / 100;
}
function selectedDiscountName() {
  const option = document.getElementById("discount-percentage").selectedOptions[0];
  return option.dataset.discountName || "";
}
function updatePaymentTotal() {
  const due = paymentTotal();
  document.getElementById("payment-total").textContent = money(due);
  if (paymentMethod !== "Cash") {
    document.getElementById("cash-amount").value = due.toFixed(2);
  }
  const change = Number(document.getElementById("cash-amount").value || 0) - due;
  document.getElementById("change-total").textContent = money(Math.max(0, change));
}
function esc(value) {
  return String(value ?? "").replace(
    /[&<>'"]/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[
        c
      ],
  );
}
function toast(message, error = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.style.background = error ? "#b42318" : "#124b32";
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 3000);
}
async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const isJson = response.headers
    .get("content-type")
    ?.includes("application/json");
  const data = isJson ? await response.json() : null;
  if (response.status === 401 || response.redirected) {
    window.location.assign("/");
    throw new Error("Your session has expired. Redirecting to login.");
  }
  if (!response.ok)
    throw new Error(data?.error || `Request failed (${response.status}).`);
  if (!isJson)
    throw new Error("The server returned an unexpected response. Please retry.");
  return data;
}
async function loadMenu() {
  try {
    const response = await api("/pos/api/menu");
    if (!Array.isArray(response))
      throw new Error("The menu response was invalid. Please refresh the page.");
    menu = response;
    menuLoaded = true;
    menuLoadError = "";
    renderMenu();
  } catch (error) {
    if (menuLoaded) {
      toast(`Unable to refresh menu: ${error.message}`, true);
    } else {
      menuLoadError = error.message;
      renderMenu();
    }
  }
}
async function loadMenuCategories() {
  try {
    const categories = await api("/pos/api/menu/categories");
    if (!Array.isArray(categories))
      throw new Error("The menu categories response was invalid.");
    menuCategories = categories;
    document.getElementById("menu-category").innerHTML =
      '<option value="">Select a category</option>' +
      menuCategories.map((category) => `<option value="${esc(category)}">${esc(category)}</option>`).join("");
    const categorySelect = document.getElementById("category-edit-select");
    const previousCategory = categorySelect.value;
    categorySelect.innerHTML = menuCategories
      .map((category) => `<option value="${esc(category)}">${esc(category)}</option>`)
      .join("");
    if (menuCategories.includes(previousCategory))
      categorySelect.value = previousCategory;
  } catch (error) {
    toast(`Unable to load menu categories: ${error.message}`, true);
  }
}
async function loadSession() {
  try {
    sessionUser = await api("/pos/api/session");
  } catch (error) {
    sessionUser = null;
  }
}
async function openMenuEditor(mode) {
  if (!menuCategories.length) await loadMenuCategories();
  if (!menuCategories.length) return;
  if (mode === "edit" && !menu.length) {
    return toast("There are no menu items to edit.", true);
  }
  menuEditorMode = mode;
  document.getElementById("menu-item-select").innerHTML = menu
    .map((item) => `<option value="${item.id}">${esc(item.name)}</option>`)
    .join("");
  document.getElementById("menu-modal-title").textContent =
    mode === "add" ? "Add Menu Item" : "Edit Menu Item";
  document.getElementById("menu-item-select-field").classList.toggle("hidden", mode !== "edit");
  document.getElementById("menu-availability-field").classList.toggle("hidden", mode !== "edit");
  document.getElementById("delete-menu-button").classList.toggle("hidden", mode !== "edit");
  document.querySelector("#menu-edit-form button[type='submit']").textContent =
    mode === "add" ? "Add Menu Item" : "Save Menu Item";
  if (mode === "add") {
    document.getElementById("menu-category").value = "";
    document.getElementById("menu-name").value = "";
    document.getElementById("menu-price").value = "";
  }
  if (mode === "edit") populateMenuEditor();
  document.getElementById("menu-error").textContent = "";
  document.getElementById("menu-modal").classList.remove("hidden");
}
function populateMenuEditor() {
  const item = menu.find(
    (row) =>
      row.id === Number(document.getElementById("menu-item-select").value),
  );
  if (!item) return;
  document.getElementById("menu-category").value = item.category;
  document.getElementById("menu-name").value = item.name;
  document.getElementById("menu-price").value = Number(item.price).toFixed(2);
  document.getElementById("menu-available").checked = item.is_available === 1;
}
function renderMenu() {
  const grid = document.getElementById("menu-grid");
  const pagination = document.getElementById("menu-pagination");
  if (menuLoadError) {
    grid.innerHTML = `<p class="loading">${esc(menuLoadError)}</p>`;
    pagination.classList.add("hidden");
    return;
  }
  const search = document
    .getElementById("menu-search")
    .value.trim()
    .toLowerCase();
  const rows = menu.filter(
    (item) =>
      (filter === "all" ||
        (filter === "available" &&
          item.is_available === 1 &&
          Number(item.inventory_quantity) >= 1) ||
        (filter === "unavailable" &&
          (item.is_available === 0 || Number(item.inventory_quantity) < 1))) &&
      `${item.name} ${item.category}`.toLowerCase().includes(search),
  );
  const sort = document.getElementById("menu-sort").value;
  if (sort === "asc" || sort === "desc") {
    rows.sort((a, b) => {
      const comparison = a.name.localeCompare(b.name, undefined, {
        sensitivity: "base",
      });
      return sort === "asc" ? comparison : -comparison;
    });
  }
  const pageSize = menuLayout * menuLayout;
  const pageCount = Math.ceil(rows.length / pageSize);
  currentMenuPage = Math.min(currentMenuPage, Math.max(pageCount - 1, 0));
  const pageRows = rows.slice(
    currentMenuPage * pageSize,
    (currentMenuPage + 1) * pageSize,
  );
  grid.style.setProperty("--menu-columns", menuLayout);
  grid.innerHTML = pageRows.length
    ? pageRows
        .map(
        (item) => {
          const available =
            item.is_available === 1 && Number(item.inventory_quantity) >= 1;
          return `<article class="menu-card ${available ? "" : "unavailable"}" data-item-id="${item.id}"><div class="menu-card-top"><h3>${esc(item.name)}</h3><span class="status-dot"></span></div><div><small class="menu-card-category">${esc(item.category)}</small><br><span class="menu-card-price">${money(item.price)}</span><br><small>${available ? `${Number(item.inventory_quantity)} ${esc(item.inventory_unit)} in stock` : "Unavailable · out of stock"}</small></div></article>`;
        },
        )
        .join("")
    : '<p class="loading">No menu items found.</p>';
  pagination.classList.toggle("hidden", pageCount <= 1);
  pagination.innerHTML =
    pageCount > 1
      ? `<button type="button" data-menu-page="${currentMenuPage - 1}" ${currentMenuPage === 0 ? "disabled" : ""}>Previous</button><span>Page ${currentMenuPage + 1} of ${pageCount}</span><button type="button" data-menu-page="${currentMenuPage + 1}" ${currentMenuPage === pageCount - 1 ? "disabled" : ""}>Next</button>`
      : "";
}
function total() {
  return (
    Math.round(
      cart.reduce((sum, row) => sum + Number(row.price) * row.quantity, 0) *
        100,
    ) / 100
  );
}
function renderCart() {
  const count = cart.reduce((sum, row) => sum + row.quantity, 0);
  document.getElementById("order-title").textContent = count
    ? `New Order · ${count} item${count === 1 ? "" : "s"}`
    : "New Order";
  document.getElementById("order-items").innerHTML = cart.length
    ? cart
        .map(
          (row) =>
            `<div class="order-row"><div><strong>${esc(row.name)}</strong><small>${money(row.price)}</div><div class="quantity-control"><button type="button" data-minus="${row.id}" aria-label="Decrease">−</button><span>${row.quantity}</span><button type="button" data-plus="${row.id}" aria-label="Increase">+</button></div></div>`,
        )
        .join("")
    : '<div class="empty-order"><span>+</span><p>No items yet</p><small>Select an item from the menu</small></div>';
  const value = total();
  document.getElementById("subtotal").textContent = money(value);
  document.getElementById("total").textContent = money(value);
}
document.getElementById("menu-grid").addEventListener("click", (event) => {
  const card = event.target.closest(".menu-card");
  if (!card) return;
  const item = menu.find((row) => row.id === Number(card.dataset.itemId));
  if (
    !item ||
    item.is_available !== 1 ||
    Number(item.inventory_quantity) < 1
  )
    return toast("This item is unavailable.", true);
  const existing = cart.find((row) => row.id === item.id);
  if (existing) {
    if (existing.quantity >= Math.floor(Number(item.inventory_quantity)))
      return toast(`Only ${item.inventory_quantity} ${item.inventory_unit} in stock.`, true);
    existing.quantity++;
  }
  else
    cart.push({
      id: item.id,
      name: item.name,
      price: Number(item.price),
      quantity: 1,
    });
  renderCart();
});
document.getElementById("order-items").addEventListener("click", (event) => {
  const plus = event.target.closest("[data-plus]");
  const minus = event.target.closest("[data-minus]");
  if (!plus && !minus) return;
  const id = Number(
    (plus || minus).dataset.plus || (plus || minus).dataset.minus,
  );
  const row = cart.find((item) => item.id === id);
  if (!row) return;
  if (plus) {
    const menuItem = menu.find((item) => item.id === id);
    if (menuItem && row.quantity >= Math.floor(Number(menuItem.inventory_quantity)))
      return toast(`Only ${menuItem.inventory_quantity} ${menuItem.inventory_unit} in stock.`, true);
    row.quantity++;
  } else row.quantity--;
  if (row.quantity <= 0) cart = cart.filter((item) => item.id !== id);
  renderCart();
});
document.querySelectorAll("[data-order-type]").forEach((button) =>
  button.addEventListener("click", () => {
    orderType = button.dataset.orderType;
    document
      .querySelectorAll("[data-order-type]")
      .forEach((row) => row.classList.toggle("active", row === button));
    document
      .getElementById("table-number-wrap")
      .classList.toggle("hidden", orderType !== "dine-in");
  }),
);
document.getElementById("category-tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-filter]");
  if (!button) return;
  filter = button.dataset.filter;
  currentMenuPage = 0;
  document
    .querySelectorAll("[data-filter]")
    .forEach((row) => row.classList.toggle("active", row === button));
  renderMenu();
});
document.getElementById("menu-search").addEventListener("input", () => {
  currentMenuPage = 0;
  renderMenu();
});
document.getElementById("menu-sort").addEventListener("change", () => {
  currentMenuPage = 0;
  renderMenu();
});
document.getElementById("menu-layout").value = String(menuLayout);
document.getElementById("menu-layout").addEventListener("change", (event) => {
  menuLayout = Number(event.target.value);
  localStorage.setItem("pos-menu-layout", String(menuLayout));
  currentMenuPage = 0;
  renderMenu();
});
document.getElementById("menu-pagination").addEventListener("click", (event) => {
  const button = event.target.closest("[data-menu-page]");
  if (!button || button.disabled) return;
  currentMenuPage = Number(button.dataset.menuPage);
  renderMenu();
});
document.getElementById("clear-order").addEventListener("click", () => {
  cart = [];
  currentHeldId = null;
  document.getElementById("table-number").value = "";
  renderCart();
});
document
  .getElementById("edit-menu-button")
  .addEventListener("click", () => openMenuEditor("edit"));
document
  .getElementById("add-menu-button")
  .addEventListener("click", () => openMenuEditor("add"));
document
  .getElementById("manage-categories-button")
  .addEventListener("click", async () => {
    await loadMenuCategories();
    document.getElementById("category-add-error").textContent = "";
    document.getElementById("category-edit-error").textContent = "";
    document.getElementById("category-edit-name").value =
      document.getElementById("category-edit-select").value;
    document.getElementById("category-modal").classList.remove("hidden");
  });
document
  .getElementById("category-add-form")
  .addEventListener("submit", async (event) => {
    event.preventDefault();
    const category = document.getElementById("new-category-name").value.trim();
    try {
      await api("/pos/api/menu/categories", {
        method: "POST",
        body: JSON.stringify({ category }),
      });
      event.currentTarget.reset();
      await loadMenuCategories();
      toast("Category added. The admin has been notified.");
    } catch (error) {
      document.getElementById("category-add-error").textContent = error.message;
    }
  });
document
  .getElementById("category-edit-select")
  .addEventListener("change", (event) => {
    document.getElementById("category-edit-name").value = event.target.value;
  });
document
  .getElementById("category-edit-form")
  .addEventListener("submit", async (event) => {
    event.preventDefault();
    const oldCategory = document.getElementById("category-edit-select").value;
    const category = document.getElementById("category-edit-name").value.trim();
    try {
      await api(`/pos/api/menu/categories/${encodeURIComponent(oldCategory)}`, {
        method: "PUT",
        body: JSON.stringify({ category }),
      });
      await loadMenuCategories();
      document.getElementById("category-edit-select").value = category;
      document.getElementById("category-edit-name").value = category;
      await loadMenu();
      toast("Category renamed. The admin has been notified.");
    } catch (error) {
      document.getElementById("category-edit-error").textContent = error.message;
    }
  });
document
  .getElementById("menu-item-select")
  .addEventListener("change", populateMenuEditor);
document
  .getElementById("menu-edit-form")
  .addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = {
      category: document.getElementById("menu-category").value,
      name: document.getElementById("menu-name").value.trim(),
      price: Number(document.getElementById("menu-price").value),
    };
    if (menuEditorMode === "edit") {
      body.is_available = document.getElementById("menu-available").checked;
    }
    try {
      const editing = menuEditorMode === "edit";
      const id = Number(document.getElementById("menu-item-select").value);
      await api(editing ? `/pos/api/menu/${id}` : "/pos/api/menu", {
        method: editing ? "PUT" : "POST",
        body: JSON.stringify(body),
      });
      document.getElementById("menu-modal").classList.add("hidden");
      toast(editing ? "Menu item updated." : "Menu item added.");
      await loadMenu();
    } catch (error) {
      document.getElementById("menu-error").textContent = error.message;
    }
  });
document.getElementById("delete-menu-button").addEventListener("click", async () => {
  const id = Number(document.getElementById("menu-item-select").value);
  const item = menu.find((row) => row.id === id);
  if (!item || !confirm(`Delete "${item.name}" from the menu?`)) return;
  try {
    await api(`/pos/api/menu/${id}`, { method: "DELETE" });
    document.getElementById("menu-modal").classList.add("hidden");
    toast("Menu item deleted.");
    await loadMenu();
  } catch (error) {
    document.getElementById("menu-error").textContent = error.message;
  }
});
function payload() {
  return {
    order_type: orderType,
    table_number: document.getElementById("table-number").value.trim(),
    items: cart.map((row) => ({
      menu_item_id: row.id,
      quantity: row.quantity,
    })),
  };
}
document.getElementById("hold-order").addEventListener("click", async () => {
  if (!cart.length) return toast("Add items before holding the order.", true);
  try {
    await api("/pos/api/orders", {
      method: "POST",
      body: JSON.stringify(payload()),
    });
    cart = [];
    currentHeldId = null;
    renderCart();
    toast("Order held.");
    loadHeld();
  } catch (error) {
    toast(error.message, true);
  }
});
async function loadHeld() {
  try {
    const orders = await api("/pos/api/orders");
    document.getElementById("held-count").textContent = orders.length;
    document.getElementById("held-list").innerHTML = orders.length
      ? orders
          .map(
            (order) =>
              `<article class="held-order"><div class="held-order-top"><div><strong>${esc(order.order_code)}</strong><small>${esc(order.order_type)}</small></div><strong>${money(order.total)}</strong></div><div class="held-order-actions"><button class="small-button" data-load-held="${order.id}" type="button">Load</button><button class="small-button cancel" data-cancel-held="${order.id}" type="button">Cancel</button></div></article>`,
          )
          .join("")
      : '<p class="empty">No held orders.</p>';
    return orders;
  } catch (error) {
    toast(error.message, true);
    return [];
  }
}
document
  .getElementById("held-list")
  .addEventListener("click", async (event) => {
    const load = event.target.closest("[data-load-held]");
    const cancel = event.target.closest("[data-cancel-held]");
    if (load) {
      const orders = await api("/pos/api/orders");
      const order = orders.find(
        (row) => row.id === Number(load.dataset.loadHeld),
      );
      if (!order) return;
      cart = order.items.map((row) => {
        const menuItem =
          menu.find((item) => item.id === row.menu_item_id) || {};
        return {
          id: row.menu_item_id,
          name: row.item_name,
          price: Number(row.unit_price),
          quantity: row.quantity,
        };
      });
      orderType = order.order_type;
      document.getElementById("table-number").value = order.table_number || "";
      document
        .querySelectorAll("[data-order-type]")
        .forEach((button) =>
          button.classList.toggle(
            "active",
            button.dataset.orderType === orderType,
          ),
        );
      document
        .getElementById("table-number-wrap")
        .classList.toggle("hidden", orderType !== "dine-in");
      currentHeldId = order.id;
      renderCart();
      document.getElementById("held-drawer").classList.add("hidden");
    }
    if (cancel) {
      try {
        await api(
          `/pos/api/orders/${Number(cancel.dataset.cancelHeld)}/cancel`,
          { method: "POST" },
        );
        toast("Held order cancelled.");
        loadHeld();
      } catch (error) {
        toast(error.message, true);
      }
    }
  });
document.getElementById("held-button").addEventListener("click", () => {
  document.getElementById("held-drawer").classList.remove("hidden");
  loadHeld();
});
async function loadSummary() {
  try {
    const summary = await api("/pos/api/summary");
    document.getElementById("summary-count").textContent = summary.count;
    document.getElementById("summary-sales").textContent = money(summary.sales);
    document.getElementById("summary-list").innerHTML = summary.transactions
      .length
      ? summary.transactions
          .map(
            (row) =>
              `<div class="summary-row"><div><strong>${esc(row.transaction_code)}</strong><small>${esc(row.transaction_date).replace("T", " ").slice(0, 16)}</small></div><div><strong>${money(row.total)}</strong><small>${esc(row.payment_method)}</small></div></div>`,
          )
          .join("")
      : '<p class="empty">No completed transactions this shift.</p>';
  } catch (error) {
    toast(error.message, true);
  }
}
document.getElementById("summary-button").addEventListener("click", () => {
  document.getElementById("summary-drawer").classList.remove("hidden");
  loadSummary();
});
document
  .querySelectorAll("[data-close]")
  .forEach((button) =>
    button.addEventListener("click", () =>
      document.getElementById(button.dataset.close).classList.add("hidden"),
    ),
  );
document.getElementById("pay-order").addEventListener("click", () => {
  if (!cart.length) return toast("Add items before payment.", true);
  paymentMethod = "Cash";
  document.getElementById("discount-percentage").value = "0";
  document.getElementById("service-charge-percentage").value = "0";
  document.querySelectorAll("[data-method]").forEach((button) =>
    button.classList.toggle("active", button.dataset.method === paymentMethod),
  );
  document.getElementById("cash-amount").disabled = false;
  updatePaymentTotal();
  document.getElementById("cash-amount").value = "";
  document.getElementById("change-total").textContent = money(0);
  document.getElementById("payment-error").textContent = "";
  document.getElementById("payment-modal").classList.remove("hidden");
});
document
  .getElementById("payment-methods")
  .addEventListener("click", (event) => {
    const button = event.target.closest("[data-method]");
    if (!button) return;
    paymentMethod = button.dataset.method;
    document
      .querySelectorAll("[data-method]")
      .forEach((row) => row.classList.toggle("active", row === button));
    document.getElementById("cash-amount").disabled = paymentMethod !== "Cash";
    if (paymentMethod !== "Cash") {
      document.getElementById("cash-amount").value =
        paymentTotal().toFixed(2);
      document.getElementById("change-total").textContent = money(0);
    }
  });
document.getElementById("cash-amount").addEventListener("input", (event) => {
  const change = Number(event.target.value || 0) - paymentTotal();
  document.getElementById("change-total").textContent = money(
    Math.max(0, change),
  );
});
document.getElementById("discount-percentage").addEventListener("change", updatePaymentTotal);
document.getElementById("service-charge-percentage").addEventListener("change", updatePaymentTotal);
document
  .getElementById("confirm-payment")
  .addEventListener("click", async () => {
    const due = paymentTotal();
    if (
      paymentMethod === "Cash" &&
      Number(document.getElementById("cash-amount").value || 0) < due
    ) {
      document.getElementById("payment-error").textContent =
        "Amount received is less than the total.";
      return;
    }
    try {
      let receipt;
      if (currentHeldId) {
        receipt = await api(`/pos/api/orders/${currentHeldId}/checkout`, {
          method: "POST",
          body: JSON.stringify({
            payment_method: paymentMethod,
            discount_percentage: discountPercentage(),
            discount_name: selectedDiscountName(),
            service_charge_percentage: serviceChargePercentage(),
          }),
        });
      } else {
        receipt = await api("/pos/api/checkout", {
          method: "POST",
          body: JSON.stringify({
            ...payload(),
            payment_method: paymentMethod,
            discount_percentage: discountPercentage(),
            discount_name: selectedDiscountName(),
            service_charge_percentage: serviceChargePercentage(),
          }),
        });
      }
      document.getElementById("payment-modal").classList.add("hidden");
      showReceipt(receipt);
      cart = [];
      currentHeldId = null;
      renderCart();
      loadHeld();
      loadSummary();
    } catch (error) {
      document.getElementById("payment-error").textContent = error.message;
    }
  });
function showReceipt(receipt) {
  const now = new Date(receipt.transaction_date || Date.now());
  const orderLabel =
    receipt.order_type === "dine-in"
      ? `Table ${receipt.table_number || "-"}`
      : "Take Out";
  const employeeName = sessionUser?.full_name || "Owner";
  const subtotal =
    receipt.subtotal ??
    receipt.items.reduce((sum, item) => sum + Number(item.subtotal), 0);
  const discount = Number(receipt.discount_percentage || 0);
  const discountName = receipt.discount_name || (discount ? "Discount" : "No discount");
  const serviceCharge = Number(receipt.service_charge_percentage || 0);
  const discountAmount = Number(receipt.discount_amount || 0);
  const serviceChargeAmount = Number(receipt.service_charge_amount || 0);
  document.getElementById("receipt-content").innerHTML =
    `<div class="receipt-head">
      <img class="receipt-logo" src="/assets/Lahok%20Logo%20Black.png" alt="Lahok logo">
      <h1>LAHOK</h1>
      <strong>Lahok Restaurant</strong>
      <div>Timalan Conception Naic Cavite</div>
      <div>Contact/GCash No. #09156566557</div>
      <div>Tel. No. #046 2384077</div>
    </div>
    <div class="receipt-rule"></div>
    <div class="receipt-section-title">BILL</div>
    <div class="receipt-rule"></div>
    <div class="receipt-meta">Order: ${esc(orderLabel)}<br>Employee: Owner<br>POS: ${esc(employeeName)}</div>
    <div class="receipt-rule"></div>
    <div class="receipt-order-type">${esc(receipt.order_type === "dine-in" ? "Dine In" : "Take Out")}</div>
    <div class="receipt-rule"></div>
    <div class="receipt-items">${receipt.items
      .map(
        (item) =>
          `<div class="receipt-product">
            <div class="receipt-product-line"><strong>${esc(item.item_name)}</strong><strong>${receiptMoney(item.subtotal)}</strong></div>
            <small>${item.quantity} x PHP ${Number(item.unit_price).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</small>
          </div>`,
      )
      .join("")}</div>
    <div class="receipt-rule"></div>
    <div class="receipt-summary">
      <div class="receipt-line"><span>Discount (${esc(discountName)})</span><strong>-${receiptMoney(discountAmount)}</strong></div>
      <div class="receipt-line receipt-subtotal"><strong>Subtotal</strong><strong>${receiptMoney(subtotal)}</strong></div>
      <div class="receipt-line"><span>SC, ${serviceCharge.toFixed(0)}%</span><strong>${receiptMoney(serviceChargeAmount)}</strong></div>
      <div class="receipt-rule"></div>
      <div class="receipt-line receipt-grand-total"><strong>Total Payment</strong><strong>${receiptMoney(receipt.total)}</strong></div>
      <div class="receipt-line"><span>Payment</span><strong>${esc(receipt.payment_method)}</strong></div>
    </div>`;
  document.getElementById("receipt-content").insertAdjacentHTML(
    "beforeend",
    `<div class="receipt-thanks">Thank you! Happy to serve you!</div>
     <div class="receipt-reference"><strong>SR ${esc(receipt.transaction_code)}</strong><time>${esc(now.toLocaleString("en-PH"))}</time></div>`,
  );
  document.getElementById("receipt-modal").classList.remove("hidden");
}

document.getElementById("print-receipt").addEventListener("click", () => {
  document.body.classList.add("printing-receipt");
  window.print();
});
window.addEventListener("afterprint", () => {
  document.body.classList.remove("printing-receipt");
  document.getElementById("receipt-modal").classList.add("hidden");
});

loadSession();
loadMenu();
loadMenuCategories();
loadHeld();
loadSummary();
