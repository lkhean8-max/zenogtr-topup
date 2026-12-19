/**
 * ZENO STORE — Protected Admin Dashboard Controller
 * Real-time Firestore listeners, Storage multi-image uploads, Chart.js analytics,
 * trusted Cloud Function order status mutations, and zero hardcoded statistics.
 */
import {
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  orderBy,
  query,
  onSnapshot,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
  ref,
  uploadBytes,
  getDownloadURL,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js";
import { httpsCallable } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js";
import { db, storage, functions } from "./firebase-config.js?v=2";
import { loginUser, logoutUser, verifyIsAdmin, watchAuth } from "./auth.js";
import {
  escapeHtml,
  formatMoney,
  formatDate,
  formatDateTime,
  showToast,
  initTheme,
  statusBadgeClass,
  csvEscape,
} from "./utils.js";

const state = {
  user: null,
  products: [],
  categories: [],
  orders: [],
  users: [],
  analytics: null,
  settings: { storeName: "ZENO STORE", currency: "USD", shippingFee: 0, taxRate: 0 },
  editingProductId: null,
  uploadedImages: [],
  orderFilter: "all",
  orderSearch: "",
  charts: { monthly: null, daily: null },
  unsubs: [],
};

document.addEventListener("DOMContentLoaded", () => {
  initTheme("theme-toggle");
  bindAdminUI();

  watchAuth(async (user) => {
    clearSubs();
    const loginView = document.getElementById("admin-login-screen");
    const appView = document.getElementById("admin-app");

    if (!user) {
      state.user = null;
      loginView.classList.remove("hidden");
      appView.classList.add("hidden");
      return;
    }

    const isAdmin = await verifyIsAdmin(user);
    if (!isAdmin) {
      showToast("Access denied: This account does not have Administrator privileges.", "error");
      await logoutUser();
      return;
    }

    state.user = user;
    document.getElementById("admin-email-label").textContent = user.email || "";
    loginView.classList.add("hidden");
    appView.classList.remove("hidden");
    subscribeAdminData();
  });
});

function clearSubs() {
  state.unsubs.forEach((u) => {
    try { u(); } catch (_) {}
  });
  state.unsubs = [];
}

function subscribeAdminData() {
  state.unsubs.push(
    onSnapshot(query(collection(db, "products"), orderBy("createdAt", "desc")), (snap) => {
      state.products = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderProductsTable();
      renderKPIs();
    }),
    onSnapshot(query(collection(db, "categories"), orderBy("name", "asc")), (snap) => {
      state.categories = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderCategoriesUI();
    }),
    onSnapshot(query(collection(db, "orders"), orderBy("createdAt", "desc")), (snap) => {
      state.orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderOrdersTable();
      renderKPIs();
      renderCharts();
    }),
    onSnapshot(query(collection(db, "users"), orderBy("createdAt", "desc")), (snap) => {
      state.users = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderCustomersTable();
      renderKPIs();
    }),
    onSnapshot(doc(db, "analytics", "summary"), (snap) => {
      state.analytics = snap.exists() ? snap.data() : null;
      renderKPIs();
      renderCharts();
    }),
    onSnapshot(doc(db, "settings", "public"), (snap) => {
      if (snap.exists()) {
        state.settings = { ...state.settings, ...snap.data() };
        fillSettingsForm();
      }
    })
  );
}

function computeLiveMetrics() {
  // Always computed dynamically from real Firestore records (never hardcoded).
  const totalUsers = state.users.length;
  const totalCustomers = state.users.filter((u) => u.role !== "admin").length;
  const totalProducts = state.products.length;
  const totalOrders = state.orders.length;

  let pendingOrders = 0;
  let completedOrders = 0;
  let totalSales = 0;
  let completedRevenue = 0;
  let totalCost = 0;
  let totalExpenses = 0;
  let pendingPayments = 0;
  const monthly = {};
  const daily = {};

  state.orders.forEach((o) => {
    const t = Number(o.total || 0);
    const c = Number(o.totalCost || 0);
    const e = Number(o.applicableExpenses || 0);

    if (["pending", "accepted", "processing", "shipped"].includes(o.status)) pendingOrders++;
    if (!["cancelled", "rejected"].includes(o.status)) totalSales += t;
    if (o.paymentStatus === "pending" && !["cancelled", "rejected"].includes(o.status)) {
      pendingPayments += t;
    }

    // Confirmed revenue & profit strictly count completed + paid orders
    if (o.status === "completed" && o.paymentStatus === "paid") {
      completedOrders++;
      completedRevenue += t;
      totalCost += c;
      totalExpenses += e;
      const mKey = o.monthKey || "unknown";
      const dKey = o.dayKey || "unknown";
      monthly[mKey] = (monthly[mKey] || 0) + t;
      daily[dKey] = (daily[dKey] || 0) + t;
    }
  });

  const profit = completedRevenue - totalCost - totalExpenses;
  return {
    totalUsers,
    totalCustomers,
    totalProducts,
    totalOrders,
    pendingOrders,
    completedOrders,
    totalSales,
    completedRevenue,
    totalCost,
    totalExpenses,
    profit,
    pendingPayments,
    monthly,
    daily,
  };
}

function renderKPIs() {
  const m = computeLiveMetrics();
  const cur = state.settings.currency || "USD";
  setText("kpi-users", m.totalUsers);
  setText("kpi-customers", m.totalCustomers);
  setText("kpi-products", m.totalProducts);
  setText("kpi-orders", m.totalOrders);
  setText("kpi-pending", m.pendingOrders);
  setText("kpi-completed", m.completedOrders);
  setText("kpi-revenue", formatMoney(m.completedRevenue, cur));
  setText("kpi-cost", formatMoney(m.totalCost, cur));
  setText("kpi-profit", formatMoney(m.profit, cur));

  // Financial Analytics Tab
  setText("fin-sales", formatMoney(m.totalSales, cur));
  setText("fin-revenue", formatMoney(m.completedRevenue, cur));
  setText("fin-cost", formatMoney(m.totalCost, cur));
  setText("fin-expenses", formatMoney(m.totalExpenses, cur));
  setText("fin-profit", formatMoney(m.profit, cur));
  setText("fin-pending-pay", formatMoney(m.pendingPayments, cur));
}

function renderCharts() {
  if (typeof Chart === "undefined") return;
  const m = computeLiveMetrics();

  const monthlyLabels = Object.keys(m.monthly).sort();
  const monthlyData = monthlyLabels.map((k) => Number(m.monthly[k].toFixed(2)));
  const dailyLabels = Object.keys(m.daily).sort().slice(-14);
  const dailyData = dailyLabels.map((k) => Number(m.daily[k].toFixed(2)));

  const mCanvas = document.getElementById("chart-monthly");
  if (mCanvas) {
    if (state.charts.monthly) state.charts.monthly.destroy();
    state.charts.monthly = new Chart(mCanvas, {
      type: "bar",
      data: {
        labels: monthlyLabels.length ? monthlyLabels : ["No data"],
        datasets: [
          {
            label: "Confirmed Monthly Revenue",
            data: monthlyData.length ? monthlyData : [0],
            backgroundColor: "#4f46e5",
            borderRadius: 8,
          },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false },
    });
  }

  const dCanvas = document.getElementById("chart-daily");
  if (dCanvas) {
    if (state.charts.daily) state.charts.daily.destroy();
    state.charts.daily = new Chart(dCanvas, {
      type: "line",
      data: {
        labels: dailyLabels.length ? dailyLabels : ["No data"],
        datasets: [
          {
            label: "Daily Confirmed Revenue",
            data: dailyData.length ? dailyData : [0],
            borderColor: "#10b981",
            backgroundColor: "rgba(16,185,129,0.15)",
            tension: 0.35,
            fill: true,
          },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false },
    });
  }
}

function renderCategoriesUI() {
  const select = document.getElementById("prod-category");
  if (select) {
    select.innerHTML =
      `<option value="">Select category</option>` +
      state.categories
        .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
        .join("");
  }

  const list = document.getElementById("category-list");
  if (!list) return;
  if (state.categories.length === 0) {
    list.innerHTML = `<div class="text-sm muted-text py-3">No categories created yet.</div>`;
    return;
  }
  list.innerHTML = state.categories
    .map(
      (c) => `
      <div class="flex items-center justify-between px-3 py-2 rounded-xl surface-alt text-sm">
        <span class="font-medium">${escapeHtml(c.name)}</span>
        <button data-del-cat="${escapeHtml(c.id)}" class="text-xs text-rose-500 hover:underline">Delete</button>
      </div>`
    )
    .join("");
  list.querySelectorAll("[data-del-cat]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      await deleteDoc(doc(db, "categories", btn.dataset.delCat));
      showToast("Category deleted", "info");
    })
  );
}

function renderProductsTable() {
  const tbody = document.getElementById("products-tbody");
  if (!tbody) return;
  if (state.products.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-10 text-center muted-text">No products yet. Add your first product above.</td></tr>`;
    return;
  }
  tbody.innerHTML = state.products
    .map(
      (p) => `
      <tr class="border-t border-theme hover:bg-slate-50 dark:hover:bg-slate-800/40">
        <td class="px-4 py-3">
          <div class="flex items-center gap-3">
            <img src="${escapeHtml(p.images?.[0] || "")}" class="w-11 h-11 rounded-lg object-cover surface-alt shrink-0" onerror="this.style.visibility='hidden'" />
            <div>
              <div class="font-semibold text-sm">${escapeHtml(p.name)}</div>
              <div class="text-xs muted-text">${escapeHtml(p.categoryName || "General")} · ${escapeHtml(p.type)}</div>
            </div>
          </div>
        </td>
        <td class="px-4 py-3 text-sm font-semibold text-right">${formatMoney(p.price, state.settings.currency)}</td>
        <td class="px-4 py-3 text-sm muted-text text-right">${formatMoney(p.costPrice, state.settings.currency)}</td>
        <td class="px-4 py-3 text-sm text-right">${p.type === "digital" ? "∞" : Number(p.stock || 0)}</td>
        <td class="px-4 py-3 text-center">
          <button data-toggle-prod="${escapeHtml(p.id)}" data-enabled="${p.enabled}"
            class="px-2.5 py-1 rounded-full text-xs font-semibold ${
              p.enabled ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300" : "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300"
            }">
            ${p.enabled ? "Enabled" : "Disabled"}
          </button>
        </td>
        <td class="px-4 py-3 text-right text-xs muted-text">${Number(p.soldCount || 0)}</td>
        <td class="px-4 py-3 text-right whitespace-nowrap">
          <button data-edit-prod="${escapeHtml(p.id)}" class="text-indigo-600 hover:underline text-xs font-semibold mr-3">Edit</button>
          <button data-del-prod="${escapeHtml(p.id)}" class="text-rose-500 hover:underline text-xs font-semibold">Delete</button>
        </td>
      </tr>`
    )
    .join("");

  tbody.querySelectorAll("[data-toggle-prod]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const next = btn.dataset.enabled !== "true";
      await updateDoc(doc(db, "products", btn.dataset.toggleProd), {
        enabled: next,
        updatedAt: serverTimestamp(),
      });
      showToast(next ? "Product enabled" : "Product disabled", "info");
    })
  );
  tbody.querySelectorAll("[data-edit-prod]").forEach((btn) =>
    btn.addEventListener("click", () => openProductModal(btn.dataset.editProd))
  );
  tbody.querySelectorAll("[data-del-prod]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      await deleteDoc(doc(db, "products", btn.dataset.delProd));
      showToast("Product deleted (storefront updated in real time)", "info");
    })
  );
}

function openProductModal(productId = null) {
  state.editingProductId = productId;
  state.uploadedImages = [];
  const form = document.getElementById("product-form");
  form.reset();
  document.getElementById("prod-modal-title").textContent = productId ? "Edit Product" : "Add New Product";

  if (productId) {
    const p = state.products.find((x) => x.id === productId);
    if (!p) return;
    document.getElementById("prod-name").value = p.name || "";
    document.getElementById("prod-sku").value = p.sku || "";
    document.getElementById("prod-type").value = p.type || "physical";
    document.getElementById("prod-category").value = p.categoryId || "";
    document.getElementById("prod-price").value = p.price ?? 0;
    document.getElementById("prod-cost").value = p.costPrice ?? 0;
    document.getElementById("prod-stock").value = p.stock ?? 0;
    document.getElementById("prod-enabled").checked = p.enabled !== false;
    document.getElementById("prod-digital-code").value = p.digitalCode || "";
    document.getElementById("prod-desc").value = p.description || "";
    document.getElementById("prod-specs").value = p.specifications
      ? Object.entries(p.specifications).map(([k, v]) => `${k}: ${v}`).join("\n")
      : "";
    state.uploadedImages = Array.isArray(p.images) ? [...p.images] : [];
  }
  renderImagePreviews();
  document.getElementById("product-modal").classList.remove("hidden");
  document.getElementById("product-modal").classList.add("flex");
}

function renderImagePreviews() {
  const box = document.getElementById("prod-image-previews");
  if (!box) return;
  box.innerHTML = state.uploadedImages
    .map(
      (url, i) => `
      <div class="relative w-16 h-16 rounded-lg overflow-hidden border border-theme">
        <img src="${escapeHtml(url)}" class="w-full h-full object-cover" />
        <button type="button" data-rm-img="${i}"
          class="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] leading-none">×</button>
      </div>`
    )
    .join("");
  box.querySelectorAll("[data-rm-img]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.uploadedImages.splice(Number(btn.dataset.rmImg), 1);
      renderImagePreviews();
    })
  );
}

function compressImageToDataUrl(file, maxSize = 600, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function handleImageFiles(files) {
  if (!files || !files.length) return;
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      state.uploadedImages.push(dataUrl);
    } catch (err) {
      showToast("Could not process image: " + err.message, "error");
    }
  }
  renderImagePreviews();
  showToast("Image ready! Tap Save Product.", "success");
}

async function handleProductSubmit(e) {
  e.preventDefault();
  const catId = document.getElementById("prod-category").value;
  const catObj = state.categories.find((c) => c.id === catId);

  const specs = {};
  document
    .getElementById("prod-specs")
    .value.split("\n")
    .forEach((line) => {
      if (line.includes("://")) { specs["Config"] = line.trim(); } else { const idx = line.indexOf(":"); if (idx > 0) specs[line.slice(0, idx).trim()] = line.slice(idx + 1).trim(); }
    });

  const payload = {
    name: document.getElementById("prod-name").value.trim(),
    sku: document.getElementById("prod-sku").value.trim(),
    type: document.getElementById("prod-type").value,
    categoryId: catId,
    categoryName: catObj ? catObj.name : "General",
    price: Number(document.getElementById("prod-price").value || 0),
    costPrice: Number(document.getElementById("prod-cost").value || 0),
    stock: Math.max(0, Math.floor(Number(document.getElementById("prod-stock").value || 0))),
    enabled: document.getElementById("prod-enabled").checked,
    digitalCode: (document.getElementById("prod-digital-code")?.value || "").trim(),
    description: document.getElementById("prod-desc").value.trim(),
    specifications: specs,
    images: state.uploadedImages,
    updatedAt: serverTimestamp(),
  };

  if (!payload.name || payload.price < 0 || payload.costPrice < 0) {
    showToast("Please check product name, price, and cost.", "warning");
    return;
  }

  try {
    if (state.editingProductId) {
      await updateDoc(doc(db, "products", state.editingProductId), payload);
      showToast("Product updated live!", "success");
    } else {
      await addDoc(collection(db, "products"), {
        ...payload,
        soldCount: 0,
        createdAt: serverTimestamp(),
      });
      showToast("Product added live!", "success");
    }
    document.getElementById("product-modal").classList.add("hidden");
    document.getElementById("product-modal").classList.remove("flex");
  } catch (err) {
    showToast(err.message || "Failed to save product", "error");
  }
}

function renderOrdersTable() {
  const tbody = document.getElementById("orders-tbody");
  if (!tbody) return;
  const q = state.orderSearch.trim().toLowerCase();

  const filtered = state.orders.filter((o) => {
    if (state.orderFilter !== "all" && o.status !== state.orderFilter) return false;
    if (q) {
      const hay = `${o.orderNumber || ""} ${o.customerName || ""} ${o.customerEmail || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-10 text-center muted-text">No orders matching filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (o) => `
      <tr class="border-t border-theme hover:bg-slate-50 dark:hover:bg-slate-800/40">
        <td class="px-4 py-3">
          <div class="font-semibold text-sm">${escapeHtml(o.orderNumber)}</div>
          <div class="text-xs muted-text">${formatDateTime(o.createdAt)}</div>
        </td>
        <td class="px-4 py-3 text-sm">
          <div class="font-medium">${escapeHtml(o.customerName)}</div>
          <div class="text-xs muted-text">${escapeHtml(o.customerEmail)}</div>
        </td>
        <td class="px-4 py-3 text-xs">
          ${(o.items || []).map((i) => `${escapeHtml(i.name)} ×${i.quantity}`).join("<br>")}
        </td>
        <td class="px-4 py-3 text-sm font-bold text-right">${formatMoney(o.total, state.settings.currency)}</td>
        <td class="px-4 py-3 text-center">
          <select data-pay-status="${escapeHtml(o.id)}" class="px-2 py-1 rounded-lg text-xs border border-theme card-surface ${statusBadgeClass(o.paymentStatus)}">
            ${["pending", "paid", "failed", "refunded"]
              .map((s) => `<option value="${s}" ${o.paymentStatus === s ? "selected" : ""}>${s}</option>`)
              .join("")}
          </select>
        </td>
        <td class="px-4 py-3 text-center">
          <select data-ord-status="${escapeHtml(o.id)}" class="px-2 py-1 rounded-lg text-xs border border-theme card-surface ${statusBadgeClass(o.status)}">
            ${["pending", "accepted", "processing", "shipped", "completed", "cancelled", "rejected"]
              .map((s) => `<option value="${s}" ${o.status === s ? "selected" : ""}>${s}</option>`)
              .join("")}
          </select>
        </td>
        <td class="px-4 py-3 text-right">
          <button data-save-order="${escapeHtml(o.id)}" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700">
            Update
          </button>
        </td>
      </tr>`
    )
    .join("");

  tbody.querySelectorAll("[data-save-order]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const id = btn.dataset.saveOrder;
      const status = tbody.querySelector(`[data-ord-status="${id}"]`).value;
      const paymentStatus = tbody.querySelector(`[data-pay-status="${id}"]`).value;
      btn.disabled = true;
      btn.textContent = "Saving...";
      try {
        const fn = httpsCallable(functions, "updateOrderStatus");
        await fn({ orderId: id, status, paymentStatus });
        showToast("Order updated & analytics recalculated!", "success");
      } catch (err) {
        showToast(err.message || "Update failed", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Update";
      }
    })
  );
}

function renderCustomersTable() {
  const tbody = document.getElementById("customers-tbody");
  if (!tbody) return;
  if (state.users.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-10 text-center muted-text">No registered users yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = state.users
    .map(
      (u) => `
      <tr class="border-t border-theme">
        <td class="px-4 py-3 font-medium text-sm">${escapeHtml(u.name || "—")}</td>
        <td class="px-4 py-3 text-sm muted-text">${escapeHtml(u.email || "—")}</td>
        <td class="px-4 py-3 text-xs muted-text">${formatDate(u.createdAt)}</td>
        <td class="px-4 py-3 text-xs uppercase font-semibold">${escapeHtml(u.role || "customer")}</td>
        <td class="px-4 py-3 text-sm font-semibold text-right">${formatMoney(u.totalSpent || 0, state.settings.currency)}</td>
        <td class="px-4 py-3 text-center">
          <span class="px-2.5 py-1 rounded-full text-xs font-semibold ${statusBadgeClass(u.status || "active")}">
            ${escapeHtml(u.status || "active")}
          </span>
        </td>
      </tr>`
    )
    .join("");
}

function fillSettingsForm() {
  document.getElementById("set-store-name").value = state.settings.storeName || "ZENO STORE";
  document.getElementById("set-currency").value = state.settings.currency || "USD";
  document.getElementById("set-shipping").value = state.settings.shippingFee ?? 0;
  document.getElementById("set-tax").value = state.settings.taxRate ?? 0;
}

function exportOrdersCsv() {
  const headers = ["OrderNumber", "Customer", "Email", "Status", "PaymentStatus", "Total", "Cost", "Profit", "Month"];
  const rows = state.orders.map((o) =>
    [o.orderNumber, o.customerName, o.customerEmail, o.status, o.paymentStatus, o.total, o.totalCost, o.estimatedProfit, o.monthKey]
      .map(csvEscape)
      .join(",")
  );
  const blob = new Blob([[headers.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `zeno-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

function switchTab(tab) {
  document.querySelectorAll("[data-tab-panel]").forEach((p) => {
    p.classList.toggle("hidden", p.dataset.tabPanel !== tab);
  });
  document.querySelectorAll("[data-tab-btn]").forEach((b) => {
    const active = b.dataset.tabBtn === tab;
    b.classList.toggle("bg-indigo-600", active);
    b.classList.toggle("text-white", active);
  });
  if (tab === "overview" || tab === "analytics") renderCharts();
}

function bindAdminUI() {
  document.getElementById("admin-login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await loginUser(
        document.getElementById("admin-login-email").value.trim(),
        document.getElementById("admin-login-password").value
      );
    } catch (err) {
      showToast(err.message || "Sign in failed", "error");
    }
  });

  document.getElementById("admin-logout")?.addEventListener("click", () => logoutUser());
  document.querySelectorAll("[data-tab-btn]").forEach((btn) =>
    btn.addEventListener("click", () => switchTab(btn.dataset.tabBtn))
  );

  document.getElementById("btn-add-product")?.addEventListener("click", () => openProductModal(null));
  document.getElementById("close-prod-modal")?.addEventListener("click", () => {
    document.getElementById("product-modal").classList.add("hidden");
    document.getElementById("product-modal").classList.remove("flex");
  });
  document.getElementById("product-form")?.addEventListener("submit", handleProductSubmit);
  document.getElementById("prod-images-input")?.addEventListener("change", (e) => handleImageFiles(e.target.files));

  document.getElementById("category-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("new-category-name");
    const name = input.value.trim();
    if (!name) return;
    await addDoc(collection(db, "categories"), {
      name,
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      createdAt: serverTimestamp(),
    });
    input.value = "";
    showToast("Category created", "success");
  });

  document.getElementById("order-filter")?.addEventListener("change", (e) => {
    state.orderFilter = e.target.value;
    renderOrdersTable();
  });
  document.getElementById("order-search")?.addEventListener("input", (e) => {
    state.orderSearch = e.target.value;
    renderOrdersTable();
  });
  document.getElementById("btn-export-csv")?.addEventListener("click", exportOrdersCsv);

  document.getElementById("settings-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await setDoc(
      doc(db, "settings", "public"),
      {
        storeName: document.getElementById("set-store-name").value.trim() || "ZENO STORE",
        currency: document.getElementById("set-currency").value,
        shippingFee: Number(document.getElementById("set-shipping").value || 0),
        taxRate: Number(document.getElementById("set-tax").value || 0),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    showToast("Store settings saved", "success");
  });
}
