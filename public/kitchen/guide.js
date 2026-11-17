const helpSections = {
  dashboard: {
    title: "Dashboard",
    content: "<p>Review today’s waste, bin capacity, low-stock items, processing status, and recent alerts. Use the quick-action buttons to open common tasks.</p>",
  },
  stock: {
    title: "Stock In / Out",
    content: "<ol><li>Select Stock In or Stock Out.</li><li>Choose an inventory item from the item list.</li><li>Enter a quantity greater than zero.</li><li>For Stock Out, select a reason.</li><li>Save the movement. Inventory quantities are updated automatically.</li></ol><p>Only movements created by you today can be updated.</p>",
  },
  inventory: {
    title: "Inventory",
    content: "<p>Search inventory, filter by category, or show low-stock items only. Choose Grouped by category to show a separate table for each category. Green items are in stock, orange items are low, and red items are out of stock. Use Stock In to open the stock form for a selected item.</p>",
  },
  waste: {
    title: "Waste Loading",
    content: "<ol><li>Select the waste device used.</li><li>Enter the measured weight in kilograms.</li><li>Confirm the loading date and time.</li><li>Save the waste loading record.</li></ol>",
  },
  processing: {
    title: "Processing Status",
    content: "<ol><li>Select the processing date.</li><li>Choose Recorded, Processing, or Processed for each reading.</li><li>Enter before and after weights when available.</li><li>Select Update to save the row.</li></ol>",
  },
  alerts: {
    title: "Alerts",
    content: "<p>Use the unread filter to view only new alerts. Mark an individual alert or all alerts as read. The navigation badge is updated automatically.</p>",
  },
};

const helpDialog = document.createElement("dialog");
helpDialog.className = "help-dialog";
helpDialog.setAttribute("aria-labelledby", "help-dialog-title");
helpDialog.innerHTML = `
  <div class="help-dialog-card">
    <header>
      <h2 id="help-dialog-title"></h2>
      <button class="help-dialog-close" type="button" aria-label="Close help">×</button>
    </header>
    <div class="help-dialog-content"></div>
  </div>
`;
document.body.append(helpDialog);

const helpTitle = helpDialog.querySelector("#help-dialog-title");
const helpContent = helpDialog.querySelector(".help-dialog-content");
helpDialog.querySelector(".help-dialog-close").addEventListener("click", () => helpDialog.close());
helpDialog.addEventListener("click", event => {
  if (event.target === helpDialog) helpDialog.close();
});

document.querySelectorAll(".help-button[data-help-section]").forEach(button => {
  button.addEventListener("click", () => {
    const section = helpSections[button.dataset.helpSection];
    if (!section) return;
    helpTitle.textContent = section.title;
    helpContent.innerHTML = section.content;
    helpDialog.showModal();
  });
});
