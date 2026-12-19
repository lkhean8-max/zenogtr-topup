/**
 * Shared UI & formatting helpers for ZENO STORE
 */
export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatMoney(value, currency = "USD") {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return "$0.00";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatDate(ts) {
  if (!ts) return "—";
  const date = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatDateTime(ts) {
  if (!ts) return "—";
  const date = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function showToast(message, type = "info") {
  let container = document.getElementById("zeno-toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "zeno-toast-container";
    container.className = "fixed bottom-5 right-5 z-[100] flex flex-col gap-2 max-w-sm";
    document.body.appendChild(container);
  }
  const colorMap = {
    success: "bg-emerald-600 text-white",
    error: "bg-rose-600 text-white",
    warning: "bg-amber-500 text-slate-950",
    info: "bg-slate-900 text-white dark:bg-indigo-600",
  };
  const el = document.createElement("div");
  el.className = `${colorMap[type] || colorMap.info} px-4 py-3 rounded-xl shadow-lg text-sm font-medium fade-in flex items-center gap-2`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, 3400);
}

export function initTheme(toggleBtnId = "theme-toggle") {
  const apply = (dark) => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("zeno-theme", dark ? "dark" : "light");
    } catch (_) {}
  };
  let saved = null;
  try {
    saved = localStorage.getItem("zeno-theme");
  } catch (_) {}
  const prefersDark =
    saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  apply(prefersDark);

  const btn = document.getElementById(toggleBtnId);
  if (btn) {
    btn.addEventListener("click", () => {
      apply(!document.documentElement.classList.contains("dark"));
    });
  }
}

export function statusBadgeClass(status) {
  const map = {
    pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
    accepted: "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300",
    processing: "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-300",
    shipped: "bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-300",
    completed: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300",
    paid: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300",
    cancelled: "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300",
    rejected: "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300",
    failed: "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300",
    refunded: "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200",
    active: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300",
    suspended: "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300",
  };
  return map[status] || "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200";
}

export function csvEscape(val) {
  const s = String(val ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
