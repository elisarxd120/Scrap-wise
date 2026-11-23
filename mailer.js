const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD,
  },
});

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character]);
}

async function sendLowStockEmail(items) {
  const rows = items
    .map(
      (item) =>
        `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.quantity)} ${escapeHtml(item.unit || "pcs")}</td><td>${escapeHtml(item.reorder_level)} ${escapeHtml(item.unit || "pcs")}</td></tr>`,
    )
    .join("");

  return transporter.sendMail({
    from: process.env.GMAIL_USER,
    to: process.env.RESTAURANT_EMAIL,
    subject: `Low Stock Alert: ${items.length} item(s) need attention`,
    html: `<h1>Low Stock Alert</h1>
      <p>The following items have reached their reorder level:</p>
      <table border="1" cellpadding="6" cellspacing="0">
        <thead><tr><th>Item</th><th>Remaining</th><th>Reorder Level</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p>Please restock these items as soon as possible.</p>`,
  });
}

module.exports = { sendLowStockEmail };
