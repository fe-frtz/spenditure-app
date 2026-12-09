const STORAGE_KEY = "spendlog_entries_v1";
const DROPBOX_APP_KEY = "spendlog_dropbox_app_key";
const DROPBOX_REFRESH_TOKEN = "spendlog_dropbox_refresh_token";
const DROPBOX_ACCESS_TOKEN = "spendlog_dropbox_access_token";
const DROPBOX_ACCESS_EXPIRY = "spendlog_dropbox_access_expiry";
const DROPBOX_PKCE_VERIFIER = "spendlog_dropbox_pkce_verifier";
const FX_ALLOWED_PAYMENT_TYPES = new Set(["RHB", "MBB", "Cash"]);

const form = document.getElementById("expense-form");
const amountInput = document.getElementById("amount");
const currencyInput = document.getElementById("currency");
const amountLabel = document.querySelector('label[for="amount"]');
const itemInput = document.getElementById("item");
const categoryInput = document.getElementById("category");
const paymentInput = document.getElementById("payment");
const excelInput = document.getElementById("excel");
const excelGroup = document.getElementById("excel-group");
const dateInput = document.getElementById("date");
const dateDisplayEl = document.getElementById("date-display");
const datePickerButton = document.getElementById("date-picker-button");
const expenseList = document.getElementById("expense-list");
const emptyState = document.getElementById("empty-state");
const retryAllButton = document.getElementById("retry-all-btn");
const monthlyTotalEl = document.getElementById("monthly-total");
const monthLabelEl = document.getElementById("month-label");
const versionLabelEl = document.getElementById("version-label");
const dropboxCard = document.getElementById("dropbox-card");
const dropboxStatus = document.getElementById("dropbox-status");
const configDropboxButton = document.getElementById("dropbox-config-btn");
const dropboxDialog = document.getElementById("dropbox-dialog");
const dropboxAppKeyInput = document.getElementById("dropbox-app-key");
const dropboxCodeInput = document.getElementById("dropbox-code");
const authCodeGroup = document.getElementById("auth-code-group");
const authMessage = document.getElementById("auth-message");
const connectDropboxButton = document.getElementById("connect-dropbox-btn");

const today = new Date();
const localISODate = toLocalISODate(today);
dateInput.value = localISODate;
updateDateDisplay();
monthLabelEl.textContent = today.toLocaleDateString("en-US", { month: "long", year: "numeric" });

let expenses = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
const uploadingIds = new Set();
let bulkRetryInProgress = false;
let exchangeRateCache = null;

async function loadAppVersion() {
  const response = await fetch("./manifest.json");
  if (!response.ok) throw new Error(`Could not load app version (${response.status}).`);

  const manifest = await response.json();
  if (typeof manifest.version !== "string" || !manifest.version.trim()) {
    throw new Error("The app version is missing from manifest.json.");
  }
  versionLabelEl.textContent = `Version ${manifest.version}`;
}

function toLocalISODate(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().split("T")[0];
}

function updateDateDisplay() {
  const [year, month, day] = dateInput.value.split("-").map(Number);
  const displayText = dateInput.value
    ? new Date(year, month - 1, day).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "Choose a date";
  dateDisplayEl.textContent = displayText;
  datePickerButton.setAttribute("aria-label", `Choose date, ${displayText}`);
}

function applyUrlPrefill() {
  const parameters = new URLSearchParams(window.location.search);
  for (const [input, name] of [[amountInput, "amount"], [itemInput, "item"]]) {
    if (parameters.has(name)) input.value = parameters.get(name);
  }

  const date = parameters.get("date");
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const currentDate = dateInput.value;
    dateInput.value = date;
    if (dateInput.value === date) updateDateDisplay();
    else dateInput.value = currentDate;
  }

  for (const [select, name] of [
    [categoryInput, "category"],
    [paymentInput, "payment"],
    [currencyInput, "currency"],
  ]) {
    const value = parameters.get(name);
    const option = value === null
      ? null
      : [...select.options].find((item) => item.value.toLowerCase() === value.toLowerCase());
    if (option) {
      select.value = option.value;
      if (select === categoryInput) select.dispatchEvent(new Event("change"));
    }
  }

  const excel = parameters.get("excel");
  const excelOption = excel === null
    ? null
    : [...excelInput.options].find((option) => option.value.toLowerCase() === excel.toLowerCase());
  if (excelOption) {
    excelInput.value = excelOption.value;
  }
}

function saveExpenses() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(expenses));
}

function parseAmount(value) {
  const normalized = normalizeAmountText(value);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return NaN;
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : NaN;
}

function validateAmountInput() {
  amountInput.setCustomValidity(
    amountInput.value && !Number.isFinite(parseAmount(amountInput.value))
      ? "Enter a valid amount using numbers only."
      : "",
  );
}

function updateCurrencyUi() {
  const currency = currencyInput.value;
  amountLabel.textContent = `Amount (${currency === "MYR" ? "RM" : currency})`;
  amountInput.placeholder = currency === "MYR" ? "0.00" : `0.00 ${currency}`;

  const isForeignCurrency = currency !== "MYR";
  for (const option of paymentInput.options) {
    option.disabled = isForeignCurrency && !FX_ALLOWED_PAYMENT_TYPES.has(option.value);
  }
  if (isForeignCurrency && !FX_ALLOWED_PAYMENT_TYPES.has(paymentInput.value)) {
    paymentInput.value = "Cash";
  }
}

async function getExchangeRates() {
  const fetchedOn = toLocalISODate(new Date());
  if (exchangeRateCache?.fetchedOn === fetchedOn) return exchangeRateCache;

  const response = await fetch("https://open.er-api.com/v6/latest/MYR", { cache: "no-store" });
  if (!response.ok) throw new Error(`Exchange rate request failed (${response.status}).`);

  const result = await response.json();
  if (
    !result ||
    result.result !== "success" ||
    result.base_code !== "MYR" ||
    !result.rates ||
    typeof result.rates !== "object"
  ) {
    throw new Error("The exchange rate service returned invalid data.");
  }

  const updatedAt = new Date(Number(result.time_last_update_unix) * 1000);
  if (!Number.isFinite(updatedAt.getTime())) {
    throw new Error("The exchange rate service did not provide a valid update date.");
  }

  exchangeRateCache = {
    fetchedOn,
    rates: result.rates,
    updatedDate: updatedAt.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }),
  };
  return exchangeRateCache;
}

async function convertToMyr(amount, currency) {
  if (currency === "MYR") return { amount, exchangeRate: 1, updatedDate: "" };

  const rates = await getExchangeRates();
  const currencyPerMyr = Number(rates.rates[currency]);
  if (!Number.isFinite(currencyPerMyr) || currencyPerMyr <= 0) {
    throw new Error(`No MYR exchange rate is available for ${currency}.`);
  }
  return {
    amount: amount / currencyPerMyr,
    exchangeRate: 1 / currencyPerMyr,
    updatedDate: rates.updatedDate,
  };
}

function normalizeAmountText(value) {
  const normalized = value.trim().replace(/\s/g, "");
  const hasThousandsSeparators = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(normalized);
  return hasThousandsSeparators
    ? normalized.replace(/,/g, "")
    : normalized.replace(",", ".");
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function render() {
  expenseList.innerHTML = "";
  const monthPrefix = localISODate.slice(0, 7);
  let monthlySum = 0;
  const sorted = [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

  sorted.forEach((entry) => {
    if (entry.date.startsWith(monthPrefix)) monthlySum += Number(entry.amount) || 0;

    const li = document.createElement("li");
    li.className = "expense-item";
    const status = entry.uploadStatus === "uploaded"
      ? '<span class="upload-status uploaded">Uploaded</span>'
      : entry.content
        ? uploadingIds.has(entry.id)
          ? '<span class="upload-status pending">Uploading...</span>'
          : `<span class="upload-status pending">Pending upload</span><button class="retry-upload-btn" data-id="${entry.id}">Retry</button>`
        : '<span class="upload-status local-only">Local only</span>';
    li.innerHTML = `
      <div class="expense-info">
        <span class="expense-title">${escapeHTML(entry.item || entry.note || entry.category)}</span>
        <span class="expense-meta">${escapeHTML(entry.category)} • ${escapeHTML(entry.date)}</span>
        ${status}
      </div>
      <div class="expense-right">
        <span class="expense-amount">RM ${(Number(entry.amount) || 0).toFixed(2)}</span>
        <button class="delete-btn" data-id="${entry.id}" aria-label="Delete">&times;</button>
      </div>
    `;
    expenseList.appendChild(li);
  });

  monthlyTotalEl.textContent = `RM ${monthlySum.toFixed(2)}`;
  emptyState.style.display = sorted.length === 0 ? "block" : "none";
  updateRetryAllButton();
}

function countPendingUploads() {
  return expenses.filter((entry) => entry.content && entry.uploadStatus !== "uploaded").length;
}

function updateRetryAllButton() {
  const pendingCount = countPendingUploads();
  const retryableCount = expenses.filter(
    (entry) => entry.content && entry.uploadStatus !== "uploaded" && !uploadingIds.has(entry.id),
  ).length;
  retryAllButton.disabled = retryableCount === 0 || bulkRetryInProgress;
  retryAllButton.textContent = bulkRetryInProgress
    ? `Retrying uploads (${pendingCount})...`
    : pendingCount ? `Retry all pending (${pendingCount})` : "Retry all pending";
}

function formatScriptDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return `${day}/${month}/${year}`;
}

function csvField(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function makeExpenditureLine(entry) {
  return [
    formatScriptDate(entry.date),
    entry.item,
    "Expenditure",
    entry.category,
    entry.payment,
    entry.outputAmount,
    entry.excel,
  ].map(csvField).join(",");
}

function createExpense({
  date,
  item,
  category,
  payment,
  amount,
  outputAmount,
  excel,
  sourceAmount = amount,
  sourceCurrency = "MYR",
  exchangeRate = 1,
  exchangeRateDate = "",
  fxChargePercent = 0,
}) {
  const entry = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    date,
    item,
    note: item,
    category,
    payment,
    amount: Number(amount),
    outputAmount: String(outputAmount ?? Number(amount).toFixed(2)),
    sourceAmount: Number(sourceAmount),
    sourceCurrency,
    exchangeRate: Number(exchangeRate),
    exchangeRateDate,
    fxChargePercent,
    excel,
    content: "",
    uploadStatus: "pending",
  };
  entry.content = makeExpenditureLine(entry);

  expenses.push(entry);
  try {
    saveExpenses();
  } catch (error) {
    expenses = expenses.filter((savedEntry) => savedEntry.id !== entry.id);
    throw new Error(`Could not save this entry on this device: ${error.message}`);
  }
  render();
  void uploadEntry(entry.id);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const amount = parseAmount(amountInput.value);
  const item = itemInput.value.trim();
  if (!Number.isFinite(amount) || amount <= 0 || !item) return;

  const sourceCurrency = currencyInput.value;
  const paymentType = paymentInput.value;
  if (sourceCurrency !== "MYR" && !FX_ALLOWED_PAYMENT_TYPES.has(paymentType)) {
    alert("Select RHB, MBB, or Cash for foreign currency entries.");
    return;
  }

  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const conversion = await convertToMyr(amount, sourceCurrency);
    const fxChargePercent = sourceCurrency !== "MYR" && ["RHB", "MBB"].includes(paymentType) ? 2 : 0;
    let finalAmount = conversion.amount * (1 + fxChargePercent / 100);
    let outputAmount = sourceCurrency === "MYR"
      ? normalizeAmountText(amountInput.value)
      : Number(finalAmount.toFixed(2)).toFixed(2);
    let payment = paymentType;
    let finalItem = item;

    if (payment === "Tng: Quickpay") {
      payment = "RHB";
      finalItem = `TnG:quickPay|${item}`;
      finalAmount = Number((finalAmount * 1.01).toFixed(2));
      outputAmount = finalAmount.toFixed(2);
    } else if (categoryInput.value === "eWallet" && ["RHB", "MBB"].includes(payment)) {
      finalAmount = Number((finalAmount * 1.01).toFixed(2));
      outputAmount = finalAmount.toFixed(2);
    } else if (sourceCurrency !== "MYR") {
      finalAmount = Number(finalAmount.toFixed(2));
      outputAmount = finalAmount.toFixed(2);
    }

    createExpense({
      date: dateInput.value,
      item: finalItem,
      category: categoryInput.value,
      payment,
      amount: finalAmount,
      outputAmount,
      sourceAmount: amount,
      sourceCurrency,
      exchangeRate: conversion.exchangeRate,
      exchangeRateDate: conversion.updatedDate,
      fxChargePercent,
      excel: categoryInput.value === "Groceries"
        ? "Groceries"
        : categoryInput.value === "Others" ? excelInput.value : "None",
    });
  } catch (error) {
    alert(error.message);
    return;
  } finally {
    submitButton.disabled = false;
  }

  amountInput.value = "";
  itemInput.value = "";
  amountInput.focus();
});

dateInput.addEventListener("change", updateDateDisplay);

datePickerButton.addEventListener("click", () => {
  if (typeof dateInput.showPicker === "function") {
    try {
      dateInput.showPicker();
      return;
    } catch (error) {
      console.error("Could not open the native date picker:", error);
    }
  }
  dateInput.focus();
  dateInput.click();
});

document.getElementById("reset-entry-btn").addEventListener("click", () => {
  form.reset();
  dateInput.value = toLocalISODate(new Date());
  updateCurrencyUi();
  updateDateDisplay();
  excelGroup.hidden = categoryInput.value !== "Others";
});

currencyInput.addEventListener("change", updateCurrencyUi);

function addQuickExpense(item, category, payment, amount, outputAmount) {
  try {
    createExpense({ date: localISODate, item, category, payment, amount, outputAmount, excel: "None" });
  } catch (error) {
    alert(error.message);
  }
}

amountInput.addEventListener("input", validateAmountInput);

document.getElementById("quick-tng-btn").addEventListener("click", () => {
  addQuickExpense("TnG Autoreload", "eWallet", "RHB", 101, "101.00");
});

document.getElementById("quick-mae-btn").addEventListener("click", () => {
  addQuickExpense("wd", "eWallet", "cash bank", 20, "20");
});

document.getElementById("quick-withdraw-btn").addEventListener("click", () => {
  const amountText = prompt("Withdraw amount (RM)");
  if (amountText === null) return;
  const decimalText = amountText.trim();
  const amount = Number(decimalText);
  if (
    !/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(decimalText) ||
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    alert("Enter a positive amount with up to two decimal places (e.g. 12.50).");
    return;
  }
  addQuickExpense("wd", "Others", "cash bank", amount, decimalText);
});

categoryInput.addEventListener("change", () => {
  excelGroup.hidden = categoryInput.value !== "Others";
  if (categoryInput.value === "Groceries") excelInput.value = "Groceries";
  else if (categoryInput.value !== "Others") excelInput.value = "None";
});

expenseList.addEventListener("click", (event) => {
  const target = event.target;
  if (target.classList.contains("delete-btn")) {
    const id = Number(target.dataset.id);
    expenses = expenses.filter((entry) => entry.id !== id);
    saveExpenses();
    render();
  } else if (target.classList.contains("retry-upload-btn")) {
    void uploadEntry(Number(target.dataset.id));
  }
});

retryAllButton.addEventListener("click", () => {
  void retryPendingUploads();
});

function dropboxIsConfigured() {
  return Boolean(localStorage.getItem(DROPBOX_APP_KEY) && localStorage.getItem(DROPBOX_REFRESH_TOKEN));
}

function updateDropboxConfigurationUi() {
  const configured = dropboxIsConfigured();
  dropboxCard.hidden = configured;
  configDropboxButton.hidden = !configured;
}

function updateDropboxStatus(message, isError = false) {
  dropboxStatus.textContent = message;
  dropboxStatus.classList.toggle("error", isError);
}

function randomHex(byteCount) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64Url(bytes) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function createCodeChallenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

function openDropboxSetup() {
  dropboxAppKeyInput.value = localStorage.getItem(DROPBOX_APP_KEY) || "";
  dropboxCodeInput.value = "";
  authCodeGroup.hidden = true;
  authMessage.textContent = "Enter your Dropbox app key to connect. Your credentials stay in this browser's local storage.";
  if (!dropboxDialog.open) dropboxDialog.showModal();
}

document.getElementById("dropbox-setup-btn").addEventListener("click", openDropboxSetup);
configDropboxButton.addEventListener("click", openDropboxSetup);
document.getElementById("cancel-dropbox-btn").addEventListener("click", () => dropboxDialog.close());

document.getElementById("start-dropbox-auth-btn").addEventListener("click", async () => {
  const appKey = dropboxAppKeyInput.value.trim();
  if (!appKey) {
    authMessage.textContent = "Enter your Dropbox app key first.";
    return;
  }

  const authWindow = window.open("about:blank", "_blank");
  if (!authWindow) {
    authMessage.textContent = "The authorization window was blocked. Allow pop-ups and try again.";
    return;
  }

  try {
    localStorage.setItem(DROPBOX_APP_KEY, appKey);
    const verifier = randomHex(64);
    localStorage.setItem(DROPBOX_PKCE_VERIFIER, verifier);
    const challenge = await createCodeChallenge(verifier);
    const query = new URLSearchParams({
      client_id: appKey,
      response_type: "code",
      token_access_type: "offline",
      scope: "files.content.write",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    authWindow.location.href = `https://www.dropbox.com/oauth2/authorize?${query}`;
    authCodeGroup.hidden = false;
    connectDropboxButton.hidden = false;
    authMessage.textContent = "Authorize the app in the new tab, then paste the displayed code here.";
    dropboxCodeInput.focus();
  } catch (error) {
    authWindow.close();
    updateDropboxStatus(error.message, true);
    authMessage.textContent = error.message;
  }
});

async function requestDropboxToken(parameters) {
  const response = await fetch("https://api.dropboxapi.com/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(parameters),
  });
  const result = await response.json();
  if (!response.ok) {
    if (result.error === "invalid_grant" && parameters.grant_type === "refresh_token") {
      localStorage.removeItem(DROPBOX_REFRESH_TOKEN);
      localStorage.removeItem(DROPBOX_ACCESS_TOKEN);
      localStorage.removeItem(DROPBOX_ACCESS_EXPIRY);
      updateDropboxConfigurationUi();
    }
    throw new Error(result.error_description || result.error || `Dropbox token request failed (${response.status}).`);
  }
  if (!result.access_token || !result.expires_in) throw new Error("Dropbox returned an incomplete token response.");
  return result;
}

function cacheAccessToken(token) {
  localStorage.setItem(DROPBOX_ACCESS_TOKEN, token.access_token);
  localStorage.setItem(DROPBOX_ACCESS_EXPIRY, String(Date.now() + token.expires_in * 1000 - 60000));
}

async function connectDropbox() {
  const code = dropboxCodeInput.value.trim();
  const verifier = localStorage.getItem(DROPBOX_PKCE_VERIFIER);
  const appKey = localStorage.getItem(DROPBOX_APP_KEY);
  if (!code || !verifier || !appKey) throw new Error("Start Dropbox authorization and enter its authorization code.");

  try {
    const token = await requestDropboxToken({
      code,
      grant_type: "authorization_code",
      client_id: appKey,
      code_verifier: verifier,
    });
    if (!token.refresh_token) throw new Error("Dropbox did not return a refresh token. Enable offline access and try again.");
    localStorage.setItem(DROPBOX_REFRESH_TOKEN, token.refresh_token);
    cacheAccessToken(token);
    updateDropboxConfigurationUi();
    updateDropboxStatus("Dropbox connected.");
    dropboxDialog.close();
    render();
  } finally {
    localStorage.removeItem(DROPBOX_PKCE_VERIFIER);
  }
}

connectDropboxButton.addEventListener("click", async () => {
  connectDropboxButton.disabled = true;
  try {
    await connectDropbox();
  } catch (error) {
    authMessage.textContent = error.message;
  } finally {
    connectDropboxButton.disabled = false;
  }
});

async function getDropboxAccessToken() {
  if (!dropboxIsConfigured()) throw new Error("Connect Dropbox to upload this entry.");
  const cachedToken = localStorage.getItem(DROPBOX_ACCESS_TOKEN);
  const expiry = Number(localStorage.getItem(DROPBOX_ACCESS_EXPIRY)) || 0;
  if (cachedToken && Date.now() < expiry) return cachedToken;

  const token = await requestDropboxToken({
    grant_type: "refresh_token",
    refresh_token: localStorage.getItem(DROPBOX_REFRESH_TOKEN),
    client_id: localStorage.getItem(DROPBOX_APP_KEY),
  });
  cacheAccessToken(token);
  return token.access_token;
}

async function uploadEntry(id) {
  const entry = expenses.find((savedEntry) => savedEntry.id === id);
  if (!entry || !entry.content || uploadingIds.has(id)) return false;

  uploadingIds.add(id);
  entry.uploadError = "";
  render();
  updateDropboxStatus("Uploading to Dropbox...");
  try {
    const token = await getDropboxAccessToken();
    const filename = `expenditure_${randomHex(8)}.txt`;
    const response = await fetch("https://content.dropboxapi.com/2/files/upload", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Dropbox-API-Arg": JSON.stringify({ path: `/${filename}`, mode: "add", autorename: true }),
        "Content-Type": "application/octet-stream",
      },
      body: entry.content,
    });
    const responseText = await response.text();
    if (!response.ok) {
      if (response.status === 401) {
        localStorage.removeItem(DROPBOX_ACCESS_TOKEN);
        localStorage.removeItem(DROPBOX_ACCESS_EXPIRY);
      }
      throw new Error(`Dropbox upload failed (${response.status}): ${responseText}`);
    }

    entry.uploadStatus = "uploaded";
    entry.uploadedFile = filename;
    entry.uploadError = "";
    saveExpenses();
    updateDropboxStatus(`Uploaded ${filename}.`);
    return true;
  } catch (error) {
    entry.uploadStatus = "pending";
    entry.uploadError = error.message;
    try {
      saveExpenses();
    } catch (storageError) {
      console.error("Could not save upload status:", storageError);
    }
    updateDropboxStatus(`${error.message} Your entry is saved locally; retry when ready.`, true);
    return false;
  } finally {
    uploadingIds.delete(id);
    render();
  }
}

async function retryPendingUploads() {
  if (bulkRetryInProgress) return;
  const pendingEntries = expenses.filter(
    (entry) => entry.content && entry.uploadStatus !== "uploaded" && !uploadingIds.has(entry.id),
  );
  if (!pendingEntries.length) {
    updateDropboxStatus("No pending uploads to retry.");
    return;
  }
  if (!dropboxIsConfigured()) {
    updateDropboxStatus("Connect Dropbox before retrying pending uploads.", true);
    return;
  }

  bulkRetryInProgress = true;
  updateRetryAllButton();
  updateDropboxStatus(`Retrying ${pendingEntries.length} pending upload(s)...`);
  let uploadedCount = 0;
  try {
    for (const entry of pendingEntries) {
      if (!expenses.some((savedEntry) => savedEntry.id === entry.id)) continue;
      if (await uploadEntry(entry.id)) uploadedCount++;
    }
  } catch (error) {
    updateDropboxStatus(`Bulk upload retry stopped: ${error.message}`, true);
    return;
  } finally {
    bulkRetryInProgress = false;
    updateRetryAllButton();
  }

  const remainingCount = countPendingUploads();
  if (remainingCount === 0) {
    updateDropboxStatus(`Uploaded ${uploadedCount} pending entr${uploadedCount === 1 ? "y" : "ies"}.`);
    return;
  }
  const failedEntry = pendingEntries.find((entry) => entry.uploadStatus !== "uploaded" && entry.uploadError);
  const errorSummary = failedEntry ? ` ${failedEntry.uploadError}` : "";
  updateDropboxStatus(
    `Uploaded ${uploadedCount}; ${remainingCount} still pending.${errorSummary}`,
    true,
  );
}

document.getElementById("export-csv-btn").addEventListener("click", () => {
  if (!expenses.length) return alert("No records to export.");
  const header = "id,date,category,amount,note\n";
  const rows = expenses
    .map((entry) => `${entry.id},${entry.date},"${entry.category}",${Number(entry.amount).toFixed(2)},"${String(entry.item || entry.note || "").replace(/"/g, '""')}"`)
    .join("\n");
  downloadFile(header + rows, `spendlog-${localISODate}.csv`, "text/csv");
});

document.getElementById("export-json-btn").addEventListener("click", () => {
  if (!expenses.length) return alert("No records to export.");
  downloadFile(JSON.stringify(expenses, null, 2), `spendlog-${localISODate}.json`, "application/json");
});

document.getElementById("reload-btn").addEventListener("click", async () => {
  try {
    if ("serviceWorker" in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) await registration.update();
    }
  } catch (error) {
    console.error("Service worker update failed:", error);
  } finally {
    window.location.reload();
  }
});

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error) => console.error("SW registration failed:", error));
  });
}

applyUrlPrefill();
updateCurrencyUi();
validateAmountInput();
render();
loadAppVersion().catch((error) => {
  console.error("Could not display app version:", error);
  versionLabelEl.textContent = "Version unavailable";
});
if (dropboxIsConfigured()) updateDropboxStatus("Dropbox connected.");
else {
  updateDropboxStatus("Dropbox not connected. Entries will be saved locally.");
  if (!localStorage.getItem(DROPBOX_APP_KEY)) openDropboxSetup();
}
updateDropboxConfigurationUi();
