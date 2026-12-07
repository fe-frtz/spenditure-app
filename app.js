const STORAGE_KEY = "spendlog_entries_v1";

const form = document.getElementById("expense-form");
const amountInput = document.getElementById("amount");
const categoryInput = document.getElementById("category");
const noteInput = document.getElementById("note");
const dateInput = document.getElementById("date");
const expenseList = document.getElementById("expense-list");
const emptyState = document.getElementById("empty-state");
const monthlyTotalEl = document.getElementById("monthly-total");
const monthLabelEl = document.getElementById("month-label");

// Set default date to today (local timezone)
const today = new Date();
const localISODate = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
  .toISOString()
  .split("T")[0];
dateInput.value = localISODate;
monthLabelEl.textContent = today.toLocaleDateString("en-US", { month: "long", year: "numeric" });

let expenses = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");

function saveExpenses() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(expenses));
}

function render() {
  expenseList.innerHTML = "";
  const currentMonthPrefix = localISODate.slice(0, 7); // YYYY-MM
  let monthlySum = 0;

  // Sort newest first
  const sorted = [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

  sorted.forEach((item) => {
    if (item.date.startsWith(currentMonthPrefix)) {
      monthlySum += item.amount;
    }

    const li = document.createElement("li");
    li.className = "expense-item";
    li.innerHTML = `
      <div class="expense-info">
        <span class="expense-title">${escapeHTML(item.note || item.category)}</span>
        <span class="expense-meta">${escapeHTML(item.category)} • ${item.date}</span>
      </div>
      <div class="expense-right">
        <span class="expense-amount">${item.amount.toFixed(2)}</span>
        <button class="delete-btn" data-id="${item.id}" aria-label="Delete">&times;</button>
      </div>
    `;
    expenseList.appendChild(li);
  });

  monthlyTotalEl.textContent = monthlySum.toFixed(2);
  emptyState.style.display = sorted.length === 0 ? "block" : "none";
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const rawAmount = parseFloat(amountInput.value.replace(",", "."));
  if (isNaN(rawAmount) || rawAmount <= 0) return;

  expenses.push({
    id: Date.now(),
    amount: Math.round(rawAmount * 100) / 100,
    category: categoryInput.value,
    note: noteInput.value.trim(),
    date: dateInput.value,
  });

  saveExpenses();
  render();

  amountInput.value = "";
  noteInput.value = "";
  amountInput.focus();
});

expenseList.addEventListener("click", (e) => {
  if (e.target.classList.contains("delete-btn")) {
    const id = Number(e.target.dataset.id);
    expenses = expenses.filter((item) => item.id !== id);
    saveExpenses();
    render();
  }
});

// Export CSV
document.getElementById("export-csv-btn").addEventListener("click", () => {
  if (!expenses.length) return alert("No records to export.");
  const header = "id,date,category,amount,note\n";
  const rows = expenses
    .map((e) => `${e.id},${e.date},"${e.category}",${e.amount.toFixed(2)},"${e.note.replace(/"/g, '""')}"`)
    .join("\n");
  downloadFile(header + rows, `spendlog-${localISODate}.csv`, "text/csv");
});

// Export JSON
document.getElementById("export-json-btn").addEventListener("click", () => {
  if (!expenses.length) return alert("No records to export.");
  downloadFile(JSON.stringify(expenses, null, 2), `spendlog-${localISODate}.json`, "application/json");
});

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function escapeHTML(str) {
  return str.replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

// Register Service Worker for Offline Caching
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((err) => console.error("SW registration failed:", err));
  });
}

render();