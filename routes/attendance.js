const express = require("express");
const db = require("../models/database");

const router = express.Router();

router.get("/attendance/status", (req, res) => {
  const employeeCode = String(req.query.employee_id || "").trim();
  if (!employeeCode)
    return res.status(400).json({ error: "Enter your employee ID." });

  const employee = db
    .prepare(
      "SELECT id, employee_id, full_name FROM employees WHERE employee_id = ? AND status = 'active'",
    )
    .get(employeeCode);
  if (!employee)
    return res.status(404).json({ error: "Active employee not found." });

  const record = db
    .prepare(
      "SELECT time_in, time_out, status FROM attendance WHERE employee_id = ? AND attendance_date = ?",
    )
    .get(employee.id, localDateString(new Date()));
  res.json({
    employee: employee.full_name,
    time_in: record?.time_in || null,
    time_out: record?.time_out || null,
  });
});

router.post("/attendance/clock", (req, res) => {
  const employeeCode = String(req.body.employee_id || "").trim();
  const action = String(req.body.action || "");
  if (!employeeCode)
    return res.status(400).json({ error: "Enter your employee ID." });
  if (!["in", "out"].includes(action))
    return res.status(400).json({ error: "Choose time in or time out." });

  const employee = db
    .prepare(
      "SELECT id, full_name FROM employees WHERE employee_id = ? AND status = 'active'",
    )
    .get(employeeCode);
  if (!employee)
    return res.status(404).json({ error: "Active employee not found." });

  const now = new Date();
  const date = localDateString(now);
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const record = db
    .prepare(
      "SELECT id, time_in, time_out FROM attendance WHERE employee_id = ? AND attendance_date = ?",
    )
    .get(employee.id, date);

  if (action === "in") {
    if (record?.time_in)
      return res.status(409).json({ error: "You have already timed in today." });
    if (record) {
      db.prepare(
        "UPDATE attendance SET time_in = ?, status = 'present', hours_worked = 0 WHERE id = ?",
      ).run(time, record.id);
    } else {
      db.prepare(
        "INSERT INTO attendance (employee_id, attendance_date, time_in, status, hours_worked) VALUES (?, ?, ?, 'present', 0)",
      ).run(employee.id, date, time);
    }
  } else {
    if (!record?.time_in)
      return res.status(409).json({ error: "You must time in before timing out." });
    if (record.time_out)
      return res.status(409).json({ error: "You have already timed out today." });
    const minutes = minutesFromTime(time) - minutesFromTime(record.time_in);
    if (minutes <= 0)
      return res.status(400).json({ error: "Time out must be later than time in." });
    db.prepare(
      "UPDATE attendance SET time_out = ?, hours_worked = ? WHERE id = ?",
    ).run(time, Math.round((minutes / 60) * 100) / 100, record.id);
  }

  const updated = db
    .prepare(
      "SELECT time_in, time_out FROM attendance WHERE employee_id = ? AND attendance_date = ?",
    )
    .get(employee.id, date);
  res.json({
    message: action === "in" ? "Time in recorded." : "Time out recorded.",
    employee: employee.full_name,
    time_in: updated.time_in,
    time_out: updated.time_out,
  });
});

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function minutesFromTime(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

module.exports = router;
