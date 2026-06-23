// ===================== CONFIG =====================
const PIN_LENGTH = 4;
const API_URL = "/api/data";
const LOCAL_KEY = "shopapp_state_cache_v1";
const SESSION_KEY = "shopapp_session_v1";

// ===================== STATE =====================
let state = null; // { channels, menus, expenseCategories, people, transactions }
let pinBuffer = "";
let currentType = "income";
let selectedChannel = null;
let selectedMenu = null;
let selectedCategory = null;
let currentPeriod = "today";
let historyFilter = "all";
let currentUser = null;
let isSyncing = false;

const EMOJI_CHOICES = ["🍗", "🍡", "🍔", "🌮", "🍕", "🍜", "🥤", "🍰", "🧰", "🛒", "🛵", "📦", "💧", "🔥", "🧂", "🥚"];

// ===================== UTIL =====================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function fmtMoney(n) {
  const num = Math.round(Number(n) || 0);
  return num.toLocaleString("th-TH");
}

function uid(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function todayStr() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function showToast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), 2200);
}

function animateNumber(el, to, duration = 600) {
  const from = Number(el.dataset.val || 0);
  const start = performance.now();
  function tick(now) {
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    const val = from + (to - from) * eased;
    el.textContent = fmtMoney(val);
    if (p < 1) requestAnimationFrame(tick);
    else el.dataset.val = to;
  }
  requestAnimationFrame(tick);
}

// ===================== LOCAL CACHE =====================
function loadLocalCache() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}
function saveLocalCache(s) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(s));
  } catch (e) {}
}

// ===================== API =====================
async function apiGet() {
  const res = await fetch(API_URL);
  if (!res.ok) throw new Error("โหลดข้อมูลไม่สำเร็จ");
  return res.json();
}

async function apiSave(nextState) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shop-Pin": sessionStorage.getItem(SESSION_KEY) || "",
    },
    body: JSON.stringify(nextState),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const e = new Error(err.error || "บันทึกไม่สำเร็จ");
    e.status = res.status;
    e.detail = err.detail;
    throw e;
  }
  return res.json();
}

async function apiVerifyPin(pin) {
  const res = await fetch(`${API_URL}?verify=1`, {
    method: "POST",
    headers: { "X-Shop-Pin": pin },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const e = new Error(err.error || "ตรวจสอบ PIN ไม่สำเร็จ");
    e.status = res.status;
    e.detail = err.detail;
    throw e;
  }
  return res.json();
}

async function syncToServer() {
  if (isSyncing) return;
  isSyncing = true;
  try {
    const saved = await apiSave(state);
    state = saved;
    saveLocalCache(state);
  } catch (e) {
    console.error("Sync error:", e.status, e.message, e.detail);
    if (e.status === 401) {
      showToast("⚠️ PIN ไม่ถูกต้อง กรุณาออกจากระบบแล้วเข้าใหม่");
    } else {
      showToast("⚠️ ระบบหลังบ้านมีปัญหา ข้อมูลถูกเก็บไว้ในเครื่องนี้ก่อน");
    }
  } finally {
    isSyncing = false;
  }
}

async function loadStateFromServer() {
  try {
    const data = await apiGet();
    state = data;
    saveLocalCache(state);
  } catch (e) {
    const cached = loadLocalCache();
    if (cached) {
      state = cached;
      showToast("⚠️ ใช้ข้อมูลที่เก็บไว้ในเครื่อง (ออฟไลน์)");
    } else {
      state = defaultState();
    }
  }
}

function defaultState() {
  return {
    channels: ["ในหมู่บ้าน", "Line Man", "Grab"],
    menus: [
      { id: "menu-chicken", name: "ไก่", emoji: "🍗" },
      { id: "menu-tako", name: "ทาโกะ", emoji: "🍡" },
    ],
    expenseCategories: [
      { id: "cat-ingredients", name: "ค่าวัตถุดิบ", emoji: "🛒" },
      { id: "cat-equipment", name: "ค่าอุปกรณ์", emoji: "🧰" },
    ],
    people: ["ผม", "แฟน"],
    transactions: [],
  };
}

// ===================== LOGIN / PIN =====================
function initLogin() {
  $("#keypad").addEventListener("click", (e) => {
    const btn = e.target.closest(".key");
    if (!btn) return;
    const key = btn.dataset.key;
    if (key === "clear") {
      pinBuffer = "";
      renderPinDots();
      return;
    }
    if (key === "back") {
      pinBuffer = pinBuffer.slice(0, -1);
      renderPinDots();
      return;
    }
    if (pinBuffer.length < PIN_LENGTH) {
      pinBuffer += key;
      renderPinDots();
      if (pinBuffer.length === PIN_LENGTH) {
        setTimeout(checkPin, 150);
      }
    }
  });
}

function renderPinDots() {
  const dots = $$(".pin-dot");
  dots.forEach((d, i) => d.classList.toggle("filled", i < pinBuffer.length));
}

async function checkPin() {
  const entered = pinBuffer;
  if (entered.length !== PIN_LENGTH) return;

  $("#loginScreen").classList.add("hidden");

  // ตรวจสอบ PIN กับเซิร์ฟเวอร์ก่อน (ไม่บันทึกข้อมูลใดๆ แค่เช็คว่า PIN ถูกไหม)
  try {
    await apiVerifyPin(entered);
  } catch (e) {
    console.error("PIN verify error:", e.status, e.message, e.detail);
    $("#loginScreen").classList.remove("hidden");
    pinBuffer = "";
    renderPinDots();
    const err = $("#pinError");
    if (e.status === 401) {
      err.textContent = "รหัสไม่ถูกต้อง ลองอีกครั้ง";
    } else {
      err.textContent = "เชื่อมต่อระบบหลังบ้านไม่ได้ ลองใหม่อีกครั้ง หรือแจ้งผู้ดูแล";
    }
    err.classList.add("show");
    $("#pinDots").classList.add("shake");
    setTimeout(() => $("#pinDots").classList.remove("shake"), 400);
    return;
  }

  // PIN ถูกต้อง — เก็บไว้ใช้แนบกับ request บันทึกข้อมูลทุกครั้งหลังจากนี้
  sessionStorage.setItem(SESSION_KEY, entered);
  await loadStateFromServer();

  $("#pinError").classList.remove("show");
  goToWhoScreen();
}

function goToWhoScreen() {
  $("#whoOptions").innerHTML = "";
  state.people.forEach((p) => {
    const b = document.createElement("button");
    b.className = "who-btn";
    b.textContent = p;
    b.addEventListener("click", () => {
      currentUser = p;
      localStorage.setItem("shopapp_last_user", p);
      enterApp();
    });
    $("#whoOptions").appendChild(b);
  });
  $("#whoScreen").classList.remove("hidden");
}

function enterApp() {
  $("#whoScreen").classList.add("hidden");
  $("#appScreen").classList.remove("hidden");
  $("#topbarUser").textContent = `สวัสดี, ${currentUser}`;
  $("#incomeDate").value = todayStr();
  $("#expenseDate").value = todayStr();
  renderManageLists();
  renderAddChips();
  renderSummary();
  renderHistory();
}

document.addEventListener("DOMContentLoaded", () => {
  const logoutBtn = $("#logoutBtn");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => {
      sessionStorage.removeItem(SESSION_KEY);
      pinBuffer = "";
      renderPinDots();
      $("#appScreen").classList.add("hidden");
      $("#whoScreen").classList.add("hidden");
      $("#loginScreen").classList.remove("hidden");
    });
  }
});

// ===================== NAVIGATION =====================
function switchView(name) {
  $$(".view").forEach((v) => v.classList.add("hidden"));
  const target = $(`#view-${name}`);
  if (target) target.classList.remove("hidden");
  $$(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.nav === name));
  if (name === "summary") renderSummary();
  if (name === "history") renderHistory();
  if (name === "manage") renderManageLists();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.addEventListener("click", (e) => {
  const navBtn = e.target.closest("[data-nav]");
  if (navBtn && navBtn.dataset.nav) switchView(navBtn.dataset.nav);
});

// ===================== ADD TRANSACTION VIEW =====================
function renderAddChips() {
  if (!selectedChannel && state.channels.length) selectedChannel = state.channels[0];
  if (!selectedMenu && state.menus.length) selectedMenu = state.menus[0].id;
  if (!selectedCategory && state.expenseCategories.length) selectedCategory = state.expenseCategories[0].id;

  $("#channelChips").innerHTML = "";
  state.channels.forEach((c) => {
    const chip = document.createElement("button");
    chip.className = "chip chip-income" + (selectedChannel === c ? " selected" : "");
    chip.textContent = c;
    chip.addEventListener("click", () => {
      selectedChannel = c;
      renderAddChips();
    });
    $("#channelChips").appendChild(chip);
  });

  $("#menuChips").innerHTML = "";
  state.menus.forEach((m) => {
    const chip = document.createElement("button");
    chip.className = "chip chip-income" + (selectedMenu === m.id ? " selected" : "");
    chip.textContent = `${m.emoji} ${m.name}`;
    chip.addEventListener("click", () => {
      selectedMenu = m.id;
      renderAddChips();
    });
    $("#menuChips").appendChild(chip);
  });

  $("#categoryChips").innerHTML = "";
  state.expenseCategories.forEach((c) => {
    const chip = document.createElement("button");
    chip.className = "chip chip-expense" + (selectedCategory === c.id ? " selected" : "");
    chip.textContent = `${c.emoji} ${c.name}`;
    chip.addEventListener("click", () => {
      selectedCategory = c.id;
      renderAddChips();
    });
    $("#categoryChips").appendChild(chip);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  $$(".type-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentType = btn.dataset.type;
      $$(".type-btn").forEach((b) => b.classList.toggle("active", b === btn));
      $("#incomeForm").classList.toggle("hidden", currentType !== "income");
      $("#expenseForm").classList.toggle("hidden", currentType !== "expense");
    });
  });

  $("#saveIncomeBtn").addEventListener("click", async () => {
    const amount = parseFloat($("#incomeAmount").value);
    if (!amount || amount <= 0) {
      showToast("กรุณาใส่จำนวนเงินให้ถูกต้อง");
      return;
    }
    if (!selectedChannel || !selectedMenu) {
      showToast("กรุณาเลือกช่องทางและเมนู");
      return;
    }
    const menu = state.menus.find((m) => m.id === selectedMenu);
    const tx = {
      id: uid("tx"),
      type: "income",
      amount,
      channel: selectedChannel,
      menuId: selectedMenu,
      menuName: menu ? menu.name : "",
      menuEmoji: menu ? menu.emoji : "🍽️",
      date: $("#incomeDate").value || todayStr(),
      note: $("#incomeNote").value.trim(),
      recordedBy: currentUser,
      createdAt: new Date().toISOString(),
    };
    state.transactions.unshift(tx);
    $("#incomeAmount").value = "";
    $("#incomeNote").value = "";
    showToast("✅ บันทึกรายรับแล้ว");
    switchView("summary");
    await syncToServer();
    renderSummary();
  });

  $("#saveExpenseBtn").addEventListener("click", async () => {
    const amount = parseFloat($("#expenseAmount").value);
    if (!amount || amount <= 0) {
      showToast("กรุณาใส่จำนวนเงินให้ถูกต้อง");
      return;
    }
    if (!selectedCategory) {
      showToast("กรุณาเลือกหมวดรายจ่าย");
      return;
    }
    const cat = state.expenseCategories.find((c) => c.id === selectedCategory);
    const tx = {
      id: uid("tx"),
      type: "expense",
      amount,
      categoryId: selectedCategory,
      categoryName: cat ? cat.name : "",
      categoryEmoji: cat ? cat.emoji : "🧾",
      date: $("#expenseDate").value || todayStr(),
      note: $("#expenseNote").value.trim(),
      recordedBy: currentUser,
      createdAt: new Date().toISOString(),
    };
    state.transactions.unshift(tx);
    $("#expenseAmount").value = "";
    $("#expenseNote").value = "";
    showToast("✅ บันทึกรายจ่ายแล้ว");
    switchView("summary");
    await syncToServer();
    renderSummary();
  });

  $("#periodTabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".period-tab");
    if (!btn) return;
    currentPeriod = btn.dataset.period;
    $$(".period-tab").forEach((b) => b.classList.toggle("active", b === btn));
    renderSummary();
  });

  $("#historyFilters").addEventListener("click", (e) => {
    const btn = e.target.closest(".filter-chip");
    if (!btn) return;
    historyFilter = btn.dataset.filter;
    $$(".filter-chip").forEach((b) => b.classList.toggle("active", b === btn));
    renderHistory();
  });

  $("#addMenuBtn").addEventListener("click", async () => {
    const name = promptNewItem("menu");
    if (!name) return;
    const emoji = pickEmoji();
    state.menus.push({ id: uid("menu"), name, emoji });
    renderManageLists();
    renderAddChips();
    showToast(`เพิ่มเมนู "${name}" แล้ว`);
    await syncToServer();
  });

  $("#addCategoryBtn").addEventListener("click", async () => {
    const name = promptNewItem("category");
    if (!name) return;
    const emoji = pickEmoji();
    state.expenseCategories.push({ id: uid("cat"), name, emoji });
    renderManageLists();
    renderAddChips();
    showToast(`เพิ่มหมวด "${name}" แล้ว`);
    await syncToServer();
  });

  $("#addChannelBtn").addEventListener("click", async () => {
    const name = promptNewItem("channel");
    if (!name) return;
    if (state.channels.includes(name)) {
      showToast("มีช่องทางนี้อยู่แล้ว");
      return;
    }
    state.channels.push(name);
    renderManageLists();
    renderAddChips();
    showToast(`เพิ่มช่องทาง "${name}" แล้ว`);
    await syncToServer();
  });
});

// ===================== SUMMARY VIEW =====================
function isInPeriod(dateStr, period) {
  if (period === "all") return true;
  const d = new Date(dateStr + "T00:00:00");
  const now = new Date();
  if (period === "today") {
    return d.toDateString() === now.toDateString();
  }
  if (period === "week") {
    const start = new Date(now);
    start.setDate(now.getDate() - now.getDay());
    start.setHours(0, 0, 0, 0);
    return d >= start;
  }
  if (period === "month") {
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  }
  return true;
}

function getFilteredTx(period) {
  return state.transactions.filter((t) => isInPeriod(t.date, period));
}

function renderBreakdown(container, items, color) {
  container.innerHTML = "";
  if (!items.length) {
    container.innerHTML = '<div class="empty-state">ยังไม่มีข้อมูลในช่วงนี้</div>';
    return;
  }
  const max = Math.max(...items.map((i) => i.value), 1);
  items.forEach((item) => {
    const row = document.createElement("div");
    row.className = "breakdown-row";
    row.innerHTML = `
      <div class="breakdown-name">${item.label}</div>
      <div class="breakdown-bar-track"><div class="breakdown-bar-fill" style="width:0%;background:${color}"></div></div>
      <div class="breakdown-value">${fmtMoney(item.value)}</div>
    `;
    container.appendChild(row);
    requestAnimationFrame(() => {
      row.querySelector(".breakdown-bar-fill").style.width = `${(item.value / max) * 100}%`;
    });
  });
}

function renderSummary() {
  if (!state) return;
  const tx = getFilteredTx(currentPeriod);
  const income = tx.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
  const expense = tx.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);
  const profit = income - expense;

  animateNumber($("#heroProfit"), profit);
  animateNumber($("#heroIncome"), income, 500);
  animateNumber($("#heroExpense"), expense, 500);

  const margin = income > 0 ? Math.max(0, Math.min(100, (profit / income) * 100)) : 0;
  $("#flameMeterFill").style.width = `${margin}%`;
  $("#flameMeterLabel").textContent = income > 0 ? `อัตรากำไร ${margin.toFixed(0)}%` : "ยังไม่มีรายรับในช่วงนี้";

  const channelMap = {};
  tx.filter((t) => t.type === "income").forEach((t) => {
    channelMap[t.channel] = (channelMap[t.channel] || 0) + t.amount;
  });
  renderBreakdown(
    $("#channelBreakdown"),
    Object.entries(channelMap).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
    "var(--mint)"
  );

  const menuMap = {};
  tx.filter((t) => t.type === "income").forEach((t) => {
    const key = t.menuName || "ไม่ระบุ";
    menuMap[key] = (menuMap[key] || 0) + t.amount;
  });
  renderBreakdown(
    $("#menuBreakdown"),
    Object.entries(menuMap).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
    "var(--orange)"
  );

  const catMap = {};
  tx.filter((t) => t.type === "expense").forEach((t) => {
    const key = t.categoryName || "ไม่ระบุ";
    catMap[key] = (catMap[key] || 0) + t.amount;
  });
  renderBreakdown(
    $("#expenseBreakdown"),
    Object.entries(catMap).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
    "var(--pink)"
  );

  renderTxList($("#recentList"), state.transactions.slice(0, 5), false);
}

// ===================== HISTORY VIEW =====================
function renderHistory() {
  if (!state) return;
  let list = state.transactions;
  if (historyFilter !== "all") list = list.filter((t) => t.type === historyFilter);
  renderTxList($("#historyList"), list, true);
}

function renderTxList(container, list, allowDelete) {
  container.innerHTML = "";
  if (!list.length) {
    container.innerHTML = '<div class="empty-state">ยังไม่มีรายการ — กดปุ่ม + เพื่อเริ่มบันทึก</div>';
    return;
  }
  list.forEach((t) => {
    const row = document.createElement("div");
    row.className = "tx-row";
    const isIncome = t.type === "income";
    const icon = isIncome ? t.menuEmoji || "🍽️" : t.categoryEmoji || "🧾";
    const title = isIncome ? `${t.menuName} · ${t.channel}` : t.categoryName;
    const meta = `${t.date} · ${t.recordedBy || ""}${t.note ? " · " + t.note : ""}`;
    row.innerHTML = `
      <div class="tx-icon ${isIncome ? "tx-icon-income" : "tx-icon-expense"}">${icon}</div>
      <div class="tx-info">
        <div class="tx-title">${title}</div>
        <div class="tx-meta">${meta}</div>
      </div>
      <div class="tx-amount ${isIncome ? "tx-amount-income" : "tx-amount-expense"}">${isIncome ? "+" : "-"}${fmtMoney(t.amount)}</div>
      ${allowDelete ? `<button class="tx-delete" data-del="${t.id}">ลบ</button>` : ""}
    `;
    container.appendChild(row);
  });

  if (allowDelete) {
    container.querySelectorAll("[data-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.del;
        state.transactions = state.transactions.filter((t) => t.id !== id);
        renderHistory();
        renderSummary();
        showToast("ลบรายการแล้ว");
        await syncToServer();
      });
    });
  }
}

// ===================== MANAGE VIEW =====================
function renderManageLists() {
  if (!state) return;
  renderManageGroup($("#manageMenuList"), state.menus, async (id) => {
    state.menus = state.menus.filter((m) => m.id !== id);
    renderManageLists();
    renderAddChips();
    await syncToServer();
  });
  renderManageGroup($("#manageCategoryList"), state.expenseCategories, async (id) => {
    state.expenseCategories = state.expenseCategories.filter((c) => c.id !== id);
    renderManageLists();
    renderAddChips();
    await syncToServer();
  });

  $("#manageChannelList").innerHTML = "";
  state.channels.forEach((c) => {
    const row = document.createElement("div");
    row.className = "manage-row";
    row.innerHTML = `<div class="manage-emoji">🏷️</div><div class="manage-name">${c}</div><button class="manage-del" data-ch="${c}">ลบ</button>`;
    $("#manageChannelList").appendChild(row);
  });
  $("#manageChannelList").querySelectorAll("[data-ch]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.channels = state.channels.filter((c) => c !== btn.dataset.ch);
      renderManageLists();
      renderAddChips();
      await syncToServer();
    });
  });

  $("#managePeopleList").innerHTML = "";
  state.people.forEach((p) => {
    const row = document.createElement("div");
    row.className = "manage-row";
    row.innerHTML = `<div class="manage-emoji">👤</div><div class="manage-name">${p}</div>`;
    $("#managePeopleList").appendChild(row);
  });
}

function renderManageGroup(container, items, onDelete) {
  container.innerHTML = "";
  items.forEach((item) => {
    const row = document.createElement("div");
    row.className = "manage-row";
    row.innerHTML = `
      <div class="manage-emoji">${item.emoji}</div>
      <div class="manage-name">${item.name}</div>
      <button class="manage-del" data-id="${item.id}">ลบ</button>
    `;
    container.appendChild(row);
  });
  container.querySelectorAll("[data-id]").forEach((btn) => {
    btn.addEventListener("click", () => onDelete(btn.dataset.id));
  });
}

function promptNewItem(kind) {
  const name = prompt(kind === "channel" ? "ชื่อช่องทางใหม่ เช่น Foodpanda" : "ชื่อรายการใหม่ เช่น ค่าแก๊ส");
  if (!name || !name.trim()) return null;
  return name.trim();
}

function pickEmoji() {
  const choice = prompt(
    `เลือกไอคอนโดยพิมพ์ตัวเลข (หรือพิมพ์อีโมจิเองก็ได้):\n` +
      EMOJI_CHOICES.map((e, i) => `${i + 1}. ${e}`).join("  ")
  );
  if (!choice) return "🍽️";
  const idx = parseInt(choice, 10);
  if (!isNaN(idx) && EMOJI_CHOICES[idx - 1]) return EMOJI_CHOICES[idx - 1];
  return choice.trim() || "🍽️";
}

// ===================== INIT =====================
document.addEventListener("DOMContentLoaded", initLogin);
