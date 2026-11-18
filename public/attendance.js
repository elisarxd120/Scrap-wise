const form = document.getElementById("attendance-form");
const employeeIdInput = document.getElementById("employee-id");
const employeeIdStep = document.getElementById("employee-id-step");
const message = document.getElementById("attendance-message");
const actions = document.getElementById("attendance-actions");

function updateActions() {
  const hasEmployeeId = Boolean(employeeIdInput.value.trim());
  actions.classList.toggle("hidden", !hasEmployeeId);
  message.textContent = "";
  message.className = "form-message";
}

async function recordTime(action) {
  const buttons = actions.querySelectorAll("button");
  buttons.forEach((button) => (button.disabled = true));
  message.textContent = "";
  message.className = "form-message";
  try {
    const response = await fetch("/api/attendance/clock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employee_id: employeeIdInput.value.trim(),
        action,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to record attendance.");
    message.textContent = `${result.message} ${result.employee}: ${result.time_in}${result.time_out ? ` - ${result.time_out}` : ""}`;
  } catch (error) {
    message.textContent = error.message;
    message.classList.add("error");
  } finally {
    buttons.forEach((button) => (button.disabled = false));
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
});
employeeIdInput.addEventListener("input", updateActions);
document.getElementById("time-in").addEventListener("click", () => recordTime("in"));
document.getElementById("time-out").addEventListener("click", () => recordTime("out"));
document.getElementById("back").addEventListener("click", () => {
  employeeIdInput.value = "";
  updateActions();
  employeeIdStep.classList.remove("hidden");
  employeeIdInput.focus();
});
actions.addEventListener("click", (event) => {
  if (event.target.id !== "time-in" && event.target.id !== "time-out") return;
  employeeIdStep.classList.add("hidden");
});
