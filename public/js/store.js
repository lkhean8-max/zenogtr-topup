/**
 * ZENO STORE — Customer Storefront Controller (Real-time Firestore + Cloud Functions)
 */
import {
  collection,
  doc,
  query,
  where,
  orderBy,
  onSnapshot,
  setDoc,
  deleteDoc,
  updateDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { httpsCallable } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js";
import { db, functions, isFirebaseConfigured } from "./firebase-config.js?v=2";
import {
  registerCustomer,
  loginUser,
  logoutUser,
  watchAuth,
  getUserProfile,
} from "./auth.js";
import {
  escapeHtml,
  formatMoney,
  formatDate,
  formatDateTime,
  showToast,
  initTheme,
  statusBadgeClass,
} from "./utils.js";

const state = {
  user: null,
  profile: null,
  products: [],
  categories: [],
  cart: {}, // productId -> { productId, quantity }
  wishlist: new Set(),
  orders: [],
  settings: { storeName: "ZENO STORE", currency: "USD", shippingFee: 0, taxRate: 0 },
  filters: {
    search: "",
    categoryId: "all",
    type: "all",
    sort: "newest",
    maxPrice: "",
  },
  activeView: "shop", // shop | wishlist | orders | profile
  activeProduct: null,
  activeGalleryIndex: 0,
  unsubs: [],
};

document.addEventListener("DOMContentLoaded", () => {
  initTheme("theme-toggle");
  bindUI();

  if (!isFirebaseConfigured) {
    document.getElementById("config-banner")?.classList.remove("hidden");
  }

  subscribePublicCatalog();

  watchAuth(async (user) => {
    state.user = user;
    clearPrivateSubs();
    if (user) {
      state.profile = await getUserProfile(user.uid);
      subscribeUserData(user.uid);
      renderAuthControls();
    } else {
      state.profile = null;
      state.cart = {};
      state.wishlist.clear();
      state.orders = [];
      loadGuestCart();
      renderAuthControls();
      renderCartBadge();
      renderProducts();
      if (state.activeView !== "shop") switchView("shop");
    }
  });
});

function clearPrivateSubs() {
  state.unsubs.forEach((u) => {
    try { u(); } catch (_) {}
  });
  state.unsubs = [];
}

function subscribePublicCatalog() {
  // Public store settings
  onSnapshot(doc(db, "settings", "public"), (snap) => {
    if (snap.exists()) {
      state.settings = { ...state.settings, ...snap.data() };
      const brandEl = document.getElementById("brand-name");
      if (brandEl) brandEl.textContent = state.settings.storeName || "ZENO STORE";
      renderProducts();
      renderCartDrawer();
    }
  }, () => {});

  // Real-time Categories
  onSnapshot(query(collection(db, "categories"), orderBy("name", "asc")), (snap) => {
    state.categories = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderCategories();
    renderProducts();
  }, (err) => {
    console.error("Categories listener error:", err);
  });

  // Real-time Active Products (auto-updates immediately when Admin adds/edits/deletes)
  onSnapshot(
    query(collection(db, "products"), where("enabled", "==", true)),
    (snap) => {
      state.products = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      document.getElementById("catalog-loading")?.classList.add("hidden");
      renderProducts();
      renderWishlistView();
      renderCartDrawer();
    },
    (err) => {
      document.getElementById("catalog-loading")?.classList.add("hidden");
      console.error("Products listener error:", err);
      const grid = document.getElementById("product-grid");
      if (grid && !isFirebaseConfigured) {
        grid.innerHTML = emptyStateHtml(
          "Firebase is not configured yet",
          "Update public/j./firebase-config.js?v=2 with your Firebase project credentials to load real-time products."
        );
      }
    }
  );
}

function subscribeUserData(uid) {
  const unsubCart = onSnapshot(collection(db, "users", uid, "cart"), (snap) => {
    const next = {};
    snap.docs.forEach((d) => {
      next[d.id] = { productId: d.id, quantity: Number(d.data().quantity || 1) };
    });
    state.cart = next;
    renderCartBadge();
    renderCartDrawer();
  });

  const unsubWish = onSnapshot(collection(db, "users", uid, "wishlist"), (snap) => {
    state.wishlist = new Set(snap.docs.map((d) => d.id));
    renderWishlistBadge();
    renderProducts();
    renderWishlistView();
  });

  const unsubOrders = onSnapshot(
    query(collection(db, "orders"), where("userId", "==", uid), orderBy("createdAt", "desc")),
    (snap) => {
      state.orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderOrdersView();
    },
    (err) => console.error("Orders listener error:", err)
  );

  state.unsubs.push(unsubCart, unsubWish, unsubOrders);
}

function loadGuestCart() {
  try {
    const raw = localStorage.getItem("zeno-guest-cart");
    state.cart = raw ? JSON.parse(raw) : {};
  } catch (_) {
    state.cart = {};
  }
}

function saveGuestCart() {
  try {
    localStorage.setItem("zeno-guest-cart", JSON.stringify(state.cart));
  } catch (_) {}
}

function getFilteredProducts() {
  const q = state.filters.search.trim().toLowerCase();
  const cat = state.filters.categoryId;
  const type = state.filters.type;
  const maxP = state.filters.maxPrice !== "" ? Number(state.filters.maxPrice) : null;

  let list = state.products.filter((p) => {
    if (cat !== "all" && p.categoryId !== cat) return false;
    if (type !== "all" && p.type !== type) return false;
    if (maxP !== null && Number(p.price || 0) > maxP) return false;
    if (q) {
      const hay = `${p.name || ""} ${p.description || ""} ${p.sku || ""} ${p.categoryName || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  switch (state.filters.sort) {
    case "price_asc":
      list.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
      break;
    case "price_desc":
      list.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
      break;
    case "name_asc":
      list.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
      break;
    case "popular":
      list.sort((a, b) => Number(b.soldCount || 0) - Number(a.soldCount || 0));
      break;
    default:
      list.sort((a, b) => {
        const at = a.createdAt?.seconds || 0;
        const bt = b.createdAt?.seconds || 0;
        return bt - at;
      });
  }
  return list;
}

function renderCategories() {
  const bar = document.getElementById("category-pills");
  if (!bar) return;
  const allBtn = `<button data-cat="all" class="px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition ${
    state.filters.categoryId === "all"
      ? "bg-indigo-600 text-white shadow-sm"
      : "surface-alt hover:opacity-80"
  }">All Products</button>`;

  const items = state.categories
    .map(
      (c) => `<button data-cat="${escapeHtml(c.id)}" class="px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition ${
        state.filters.categoryId === c.id
          ? "bg-indigo-600 text-white shadow-sm"
          : "surface-alt hover:opacity-80"
      }">${escapeHtml(c.name)}</button>`
    )
    .join("");

  bar.innerHTML = allBtn + items;
  bar.querySelectorAll("button[data-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.categoryId = btn.dataset.cat;
      renderCategories();
      renderProducts();
    });
  });
}

function renderProducts() {
  const grid = document.getElementById("product-grid");
  const countEl = document.getElementById("results-count");
  if (!grid) return;

  const list = getFilteredProducts();
  if (countEl) countEl.textContent = `${list.length} product${list.length === 1 ? "" : "s"}`;

  if (list.length === 0) {
    grid.innerHTML = emptyStateHtml(
      state.products.length === 0 ? "No products published yet" : "No matching products",
      state.products.length === 0
        ? "Products added in the Admin Dashboard will appear here in real time."
        : "Try adjusting your search or filter settings."
    );
    return;
  }

  grid.innerHTML = list
    .map((p) => {
      const img = Array.isArray(p.images) && p.images[0] ? escapeHtml(p.images[0]) : "";
      const wished = state.wishlist.has(p.id);
      const outOfStock = p.type === "physical" && Number(p.stock || 0) <= 0;
      return `
      <article class="product-card reveal card-surface rounded-2xl overflow-hidden flex flex-col">
        <div class="relative aspect-[4/3] surface-alt overflow-hidden cursor-pointer" data-open-product="${escapeHtml(p.id)}">
          ${
            img
              ? `<img src="${img}" alt="${escapeHtml(p.name)}" class="w-full h-full object-cover" loading="lazy" />`
              : `<div class="w-full h-full flex items-center justify-center muted-text text-sm font-medium">No Image</div>`
          }
          <span class="absolute top-3 left-3 px-2.5 py-1 rounded-full text-[11px] font-semibold uppercase tracking-wide ${
            p.type === "digital"
              ? "bg-violet-600 text-white"
              : "bg-slate-900/80 text-white"
          }">${escapeHtml(p.type || "physical")}</span>
          <button data-toggle-wish="${escapeHtml(p.id)}" aria-label="Wishlist"
            class="absolute top-3 right-3 w-9 h-9 rounded-full bg-white/90 dark:bg-slate-900/90 flex items-center justify-center shadow hover:scale-105 transition ${
              wished ? "text-rose-500" : "text-slate-500"
            }">
            ${wished ? "♥" : "♡"}
          </button>
        </div>
        <div class="p-4 flex-1 flex flex-col">
          <div class="text-xs muted-text mb-1">${escapeHtml(p.categoryName || "General")}</div>
          <h3 class="font-semibold text-base line-clamp-2 cursor-pointer hover:text-indigo-500" data-open-product="${escapeHtml(p.id)}">
            ${escapeHtml(p.name)}
          </h3>
          <p class="text-xs muted-text mt-1 line-clamp-2 flex-1">${escapeHtml(p.description || "")}</p>
          <div class="mt-4 flex items-center justify-between gap-2">
            <div>
              <div class="text-lg font-bold">${formatMoney(p.price, state.settings.currency)}</div>
              <div class="text-[11px] ${outOfStock ? "text-rose-500 font-semibold" : "muted-text"}">
                ${p.type === "digital" ? "Instant digital delivery" : outOfStock ? "Out of stock" : `${p.stock} in stock`}
              </div>
            </div>
            <button data-add-cart="${escapeHtml(p.id)}" ${outOfStock ? "disabled" : ""}
              class="px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                outOfStock
                  ? "bg-slate-200 text-slate-400 dark:bg-slate-800 cursor-not-allowed"
                  : "bg-indigo-600 hover:bg-indigo-700 text-white"
              }">
              ${outOfStock ? "Sold Out" : "Add to Cart"}
            </button>
          </div>
        </div>
      </article>`;
    })
    .join("");

  grid.querySelectorAll("[data-open-product]").forEach((el) =>
    el.addEventListener("click", () => openProductModal(el.dataset.openProduct))
  );
  grid.querySelectorAll("[data-toggle-wish]").forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleWishlist(btn.dataset.toggleWish);
    })
  );
  grid.querySelectorAll("[data-add-cart]").forEach((btn) =>
    btn.addEventListener("click", () => addToCart(btn.dataset.addCart, 1))
  );
  observeReveal();
}

function openProductModal(productId) {
  const p = state.products.find((x) => x.id === productId);
  if (!p) return;
  state.activeProduct = p;
  state.activeGalleryIndex = 0;

  const modal = document.getElementById("product-modal");
  const body = document.getElementById("product-modal-body");
  if (!modal || !body) return;

  const images = Array.isArray(p.images) && p.images.length ? p.images : [];
  const specs = p.specifications && typeof p.specifications === "object"
    ? Object.entries(p.specifications)
    : [];
  const outOfStock = p.type === "physical" && Number(p.stock || 0) <= 0;

  body.innerHTML = `
    <div class="grid md:grid-cols-2 gap-6">
      <div>
        <div class="aspect-square rounded-2xl overflow-hidden surface-alt border border-theme">
          ${
            images[0]
              ? `<img id="gallery-main-img" src="${escapeHtml(images[0])}" alt="${escapeHtml(p.name)}" class="w-full h-full object-cover" />`
              : `<div class="w-full h-full flex items-center justify-center muted-text">No Product Image</div>`
          }
        </div>
        ${
          images.length > 1
            ? `<div class="mt-3 flex gap-2 overflow-x-auto pb-1">
                ${images
                  .map(
                    (url, i) => `<button data-thumb="${i}" class="w-16 h-16 rounded-xl overflow-hidden border-2 shrink-0 ${
                      i === 0 ? "border-indigo-600" : "border-transparent"
                    }">
                      <img src="${escapeHtml(url)}" class="w-full h-full object-cover" />
                    </button>`
                  )
                  .join("")}
              </div>`
            : ""
        }
      </div>
      <div class="flex flex-col">
        <div class="flex items-center gap-2 mb-2">
          <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase ${
            p.type === "digital" ? "bg-violet-600 text-white" : "surface-alt"
          }">${escapeHtml(p.type || "physical")}</span>
          <span class="text-xs muted-text">${escapeHtml(p.categoryName || "General")}</span>
        </div>
        <h2 class="text-2xl font-bold">${escapeHtml(p.name)}</h2>
        ${p.sku ? `<div class="text-xs muted-text mt-1">SKU: ${escapeHtml(p.sku)}</div>` : ""}
        <div class="text-3xl font-extrabold text-indigo-600 dark:text-indigo-400 mt-4">
          ${formatMoney(p.price, state.settings.currency)}
        </div>
        <div class="text-sm mt-1 ${outOfStock ? "text-rose-500 font-semibold" : "text-emerald-600 dark:text-emerald-400"}">
          ${p.type === "digital" ? "Digital product — available immediately" : outOfStock ? "Currently out of stock" : `${p.stock} units available`}
        </div>
        <p class="text-sm muted-text mt-4 leading-relaxed whitespace-pre-line">${escapeHtml(p.description || "No description provided.")}</p>
        ${p.digitalCode ? `<div class="mt-4 rounded-2xl border border-indigo-500/30 bg-slate-950 text-emerald-300 p-3.5 space-y-2"><div class="flex items-center justify-between gap-2"><span class="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">Digital Code / Config</span><button id="copy-digital-code" type="button" class="px-3 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold">Copy Code</button></div><pre class="code-box text-xs leading-relaxed whitespace-pre-wrap m-0">${escapeHtml(p.digitalCode)}</pre></div>` : ""}
        ${
          specs.length
            ? `<div class="mt-5">
                <h4 class="text-xs font-semibold uppercase tracking-wider muted-text mb-2">Specifications</h4>
                <div class="rounded-xl border border-theme overflow-hidden divide-y divide-[var(--zeno-border)]">
                  ${specs
                    .map(
                      ([k, v]) => `<div class="px-3 py-2 flex justify-between gap-4 text-sm">
                        <span class="muted-text">${escapeHtml(k)}</span>
                        <span class="font-medium text-right break-all">${escapeHtml(v)}</span>
                      </div>`
                    )
                    .join("")}
                </div>
              </div>`
            : ""
        }
        <div class="mt-6 flex items-center gap-3 pt-4 border-t border-theme">
          <input id="detail-qty" type="number" min="1" max="${p.type === "digital" ? 99 : Math.max(1, p.stock || 1)}" value="1"
            class="w-20 px-3 py-2.5 rounded-xl border border-theme card-surface text-sm font-semibold" />
          <button id="detail-add-cart" ${outOfStock ? "disabled" : ""}
            class="flex-1 py-2.5 px-5 rounded-xl font-semibold text-sm transition ${
              outOfStock
                ? "bg-slate-200 text-slate-400 cursor-not-allowed"
                : "bg-indigo-600 hover:bg-indigo-700 text-white"
            }">
            ${outOfStock ? "Out of Stock" : "Add to Cart"}
          </button>
          <button id="detail-wish" class="px-4 py-2.5 rounded-xl border border-theme surface-alt text-lg">
            ${state.wishlist.has(p.id) ? "♥" : "♡"}
          </button>
        </div>
      </div>
    </div>
  `;

  body.querySelectorAll("[data-thumb]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.thumb);
      const main = document.getElementById("gallery-main-img");
      if (main && images[idx]) main.src = images[idx];
      body.querySelectorAll("[data-thumb]").forEach((b) =>
        b.classList.toggle("border-indigo-600", b === btn)
      );
    });
  });

  document.getElementById("detail-add-cart")?.addEventListener("click", () => {
    const qty = Math.max(1, Math.floor(Number(document.getElementById("detail-qty")?.value || 1)));
    addToCart(p.id, qty);
    closeModal("product-modal");
  });

  document.getElementById("copy-digital-code")?.addEventListener("click", async () => { try { await navigator.clipboard.writeText(p.digitalCode || ""); } catch(_) { const ta = document.createElement("textarea"); ta.value = p.digitalCode || ""; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); } showToast("Code copied!", "success"); });
  document.getElementById("detail-wish")?.addEventListener("click", () => {
    toggleWishlist(p.id);
    const btn = document.getElementById("detail-wish");
    if (btn) btn.textContent = state.wishlist.has(p.id) ? "♥" : "♡";
  });

  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

async function addToCart(productId, qty = 1) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  const currentQty = Number(state.cart[productId]?.quantity || 0);
  const nextQty = currentQty + qty;
  if (product.type === "physical" && nextQty > Number(product.stock || 0)) {
    showToast(`Only ${product.stock} left in stock.`, "warning");
    return;
  }
  state.cart[productId] = { productId, quantity: nextQty };
  renderCartBadge();
  renderCartDrawer();
  showToast(`Added "${product.name}" to cart`, "success");

  if (state.user) {
    try {
      await setDoc(doc(db, "users", state.user.uid, "cart", productId), {
        productId,
        quantity: nextQty,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      showToast(err.message || "Could not sync cart.", "error");
    }
  } else {
    saveGuestCart();
  }
}

async function updateCartQty(productId, qty) {
  if (qty <= 0) {
    delete state.cart[productId];
    if (state.user) {
      await deleteDoc(doc(db, "users", state.user.uid, "cart", productId)).catch(() => {});
    } else {
      saveGuestCart();
    }
  } else {
    const product = state.products.find((p) => p.id === productId);
    if (product?.type === "physical" && qty > Number(product.stock || 0)) {
      showToast(`Only ${product.stock} available.`, "warning");
      return;
    }
    state.cart[productId] = { productId, quantity: qty };
    if (state.user) {
      await setDoc(doc(db, "users", state.user.uid, "cart", productId), {
        productId,
        quantity: qty,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    } else {
      saveGuestCart();
    }
  }
  renderCartBadge();
  renderCartDrawer();
}

async function toggleWishlist(productId) {
  if (!state.user) {
    showToast("Please sign in to save items to your wishlist.", "warning");
    openAuthModal("login");
    return;
  }
  const ref = doc(db, "users", state.user.uid, "wishlist", productId);
  if (state.wishlist.has(productId)) {
    await deleteDoc(ref);
    showToast("Removed from wishlist", "info");
  } else {
    await setDoc(ref, { productId, addedAt: serverTimestamp() });
    showToast("Saved to wishlist", "success");
  }
}

function getCartDetails() {
  let subtotal = 0;
  let hasPhysical = false;
  const items = [];
  Object.values(state.cart).forEach((entry) => {
    const p = state.products.find((x) => x.id === entry.productId);
    if (!p) return;
    if (p.type === "physical") hasPhysical = true;
    const qty = Number(entry.quantity || 1);
    const lineTotal = Number(p.price || 0) * qty;
    subtotal += lineTotal;
    items.push({ product: p, quantity: qty, lineTotal });
  });
  const shippingFee = hasPhysical ? Number(state.settings.shippingFee || 0) : 0;
  const tax = subtotal * (Number(state.settings.taxRate || 0) / 100);
  const total = subtotal + shippingFee + tax;
  return { items, subtotal, shippingFee, tax, total, hasPhysical };
}

function renderCartBadge() {
  const count = Object.values(state.cart).reduce((acc, i) => acc + Number(i.quantity || 0), 0);
  const badge = document.getElementById("cart-badge");
  if (badge) {
    badge.textContent = count;
    badge.classList.toggle("hidden", count === 0);
  }
}

function renderWishlistBadge() {
  const badge = document.getElementById("wish-badge");
  if (badge) {
    badge.textContent = state.wishlist.size;
    badge.classList.toggle("hidden", state.wishlist.size === 0);
  }
}

function renderCartDrawer() {
  const list = document.getElementById("cart-items");
  const summary = document.getElementById("cart-summary");
  if (!list || !summary) return;

  const { items, subtotal, shippingFee, tax, total } = getCartDetails();
  if (items.length === 0) {
    list.innerHTML = `<div class="py-16 text-center muted-text text-sm">Your shopping cart is empty.</div>`;
    summary.innerHTML = "";
    return;
  }

  list.innerHTML = items
    .map(
      ({ product, quantity, lineTotal }) => `
      <div class="flex gap-3 p-3 rounded-xl border border-theme card-surface">
        <img src="${escapeHtml(product.images?.[0] || "")}" alt=""
          class="w-16 h-16 rounded-lg object-cover surface-alt shrink-0" onerror="this.style.visibility='hidden'" />
        <div class="flex-1 min-w-0">
          <div class="font-semibold text-sm truncate">${escapeHtml(product.name)}</div>
          <div class="text-xs muted-text">${formatMoney(product.price, state.settings.currency)} · ${escapeHtml(product.type)}</div>
          <div class="mt-2 flex items-center justify-between">
            <div class="inline-flex items-center border border-theme rounded-lg overflow-hidden">
              <button data-dec="${escapeHtml(product.id)}" class="px-2.5 py-1 text-xs hover:opacity-75">−</button>
              <span class="px-2.5 py-1 text-xs font-semibold">${quantity}</span>
              <button data-inc="${escapeHtml(product.id)}" class="px-2.5 py-1 text-xs hover:opacity-75">+</button>
            </div>
            <span class="text-sm font-bold">${formatMoney(lineTotal, state.settings.currency)}</span>
          </div>
        </div>
      </div>`
    )
    .join("");

  list.querySelectorAll("[data-dec]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const id = btn.dataset.dec;
      updateCartQty(id, (state.cart[id]?.quantity || 1) - 1);
    })
  );
  list.querySelectorAll("[data-inc]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const id = btn.dataset.inc;
      updateCartQty(id, (state.cart[id]?.quantity || 1) + 1);
    })
  );

  summary.innerHTML = `
    <div class="space-y-1.5 text-sm mb-4">
      <div class="flex justify-between"><span class="muted-text">Subtotal</span><span>${formatMoney(subtotal, state.settings.currency)}</span></div>
      <div class="flex justify-between"><span class="muted-text">Shipping</span><span>${formatMoney(shippingFee, state.settings.currency)}</span></div>
      <div class="flex justify-between"><span class="muted-text">Tax</span><span>${formatMoney(tax, state.settings.currency)}</span></div>
      <div class="flex justify-between text-base font-bold pt-2 border-t border-theme">
        <span>Estimated Total</span><span>${formatMoney(total, state.settings.currency)}</span>
      </div>
    </div>
    <p class="text-[11px] muted-text mb-3">Final prices, stock, and totals are securely verified on the server during checkout.</p>
    <button id="open-checkout-btn" class="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition">
      Proceed to Checkout
    </button>
  `;

  document.getElementById("open-checkout-btn")?.addEventListener("click", openCheckoutModal);
}

function openCheckoutModal() {
  if (!state.user) {
    showToast("Please sign in to complete your order.", "warning");
    closeCart();
    openAuthModal("login");
    return;
  }
  const details = getCartDetails();
  if (details.items.length === 0) return;

  const shippingSection = document.getElementById("checkout-shipping-fields");
  if (shippingSection) shippingSection.classList.toggle("hidden", !details.hasPhysical);

  document.getElementById("co-name").value = state.profile?.name || state.user.displayName || "";
  document.getElementById("co-phone").value = state.profile?.phone || "";
  document.getElementById("co-address").value = state.profile?.address || "";
  document.getElementById("co-city").value = state.profile?.city || "";
  document.getElementById("co-total").textContent = formatMoney(details.total, state.settings.currency);

  closeCart();
  const modal = document.getElementById("checkout-modal");
  modal?.classList.remove("hidden");
  modal?.classList.add("flex");
}

async function handleCheckoutSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById("co-submit");
  const details = getCartDetails();
  if (!details.items.length) return;

  const payload = {
    items: details.items.map((i) => ({ productId: i.product.id, quantity: i.quantity })),
    shipping: details.hasPhysical
      ? {
          fullName: document.getElementById("co-name").value.trim(),
          phone: document.getElementById("co-phone").value.trim(),
          address: document.getElementById("co-address").value.trim(),
          city: document.getElementById("co-city").value.trim(),
        }
      : null,
    paymentMethod: document.getElementById("co-payment").value,
    notes: document.getElementById("co-notes").value.trim(),
  };

  if (btn) {
    btn.disabled = true;
    btn.textContent = "Verifying on server...";
  }
  try {
    const createOrderFn = httpsCallable(functions, "createOrder");
    const res = await createOrderFn(payload);
    closeModal("checkout-modal");
    showToast(`Order ${res.data.orderNumber} placed successfully!`, "success");
    switchView("orders");
  } catch (err) {
    showToast(err.message || "Order could not be placed.", "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Place Order";
    }
  }
}

function renderWishlistView() {
  const container = document.getElementById("wishlist-grid");
  if (!container) return;
  const wishedProducts = state.products.filter((p) => state.wishlist.has(p.id));
  if (wishedProducts.length === 0) {
    container.innerHTML = emptyStateHtml("Your wishlist is empty", "Save your favorite items to quickly find them later.");
    return;
  }
  container.innerHTML = wishedProducts
    .map(
      (p) => `
      <div class="card-surface rounded-2xl p-4 flex gap-4 items-center">
        <img src="${escapeHtml(p.images?.[0] || "")}" class="w-20 h-20 rounded-xl object-cover surface-alt shrink-0" onerror="this.style.visibility='hidden'" />
        <div class="flex-1 min-w-0">
          <div class="font-semibold truncate">${escapeHtml(p.name)}</div>
          <div class="text-indigo-600 font-bold text-sm mt-0.5">${formatMoney(p.price, state.settings.currency)}</div>
          <div class="mt-2 flex gap-2">
            <button data-wish-cart="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold">Add to Cart</button>
            <button data-wish-rem="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg border border-theme text-xs">Remove</button>
          </div>
        </div>
      </div>`
    )
    .join("");
  container.querySelectorAll("[data-wish-cart]").forEach((b) =>
    b.addEventListener("click", () => addToCart(b.dataset.wishCart, 1))
  );
  container.querySelectorAll("[data-wish-rem]").forEach((b) =>
    b.addEventListener("click", () => toggleWishlist(b.dataset.wishRem))
  );
}

function renderOrdersView() {
  const container = document.getElementById("orders-list");
  if (!container) return;
  if (state.orders.length === 0) {
    container.innerHTML = emptyStateHtml("No orders yet", "When you complete checkout, your orders and tracking status will appear here.");
    return;
  }
  const steps = ["pending", "accepted", "processing", "shipped", "completed"];

  container.innerHTML = state.orders
    .map((o) => {
      const idx = steps.indexOf(o.status);
      return `
      <div class="card-surface rounded-2xl p-5 fade-in">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-theme">
          <div>
            <div class="font-bold text-base">${escapeHtml(o.orderNumber)}</div>
            <div class="text-xs muted-text">${formatDateTime(o.createdAt)}</div>
          </div>
          <div class="flex items-center gap-2">
            <span class="px-2.5 py-1 rounded-full text-xs font-semibold uppercase ${statusBadgeClass(o.paymentStatus)}">
              Payment: ${escapeHtml(o.paymentStatus)}
            </span>
            <span class="px-2.5 py-1 rounded-full text-xs font-semibold uppercase ${statusBadgeClass(o.status)}">
              ${escapeHtml(o.status)}
            </span>
          </div>
        </div>
        <div class="py-3 space-y-2">
          ${(o.items || [])
            .map(
              (item) => `<div class="flex items-center justify-between text-sm">
                <span>${escapeHtml(item.name)} <span class="muted-text">× ${item.quantity}</span></span>
                <span class="font-medium">${formatMoney(item.lineTotal, state.settings.currency)}</span>
              </div>`
            )
            .join("")}
        </div>
        ${
          idx >= 0
            ? `<div class="my-3 grid grid-cols-5 gap-1">
                ${steps
                  .map(
                    (s, i) => `<div class="text-center">
                      <div class="h-1.5 rounded-full ${i <= idx ? "bg-indigo-600" : "surface-alt"}"></div>
                      <div class="text-[10px] mt-1 capitalize ${i <= idx ? "font-semibold" : "muted-text"}">${s}</div>
                    </div>`
                  )
                  .join("")}
              </div>`
            : `<div class="my-2 text-xs text-rose-500 font-medium">Order status: ${escapeHtml(o.status)}</div>`
        }
        <div class="pt-3 border-t border-theme flex flex-wrap justify-between items-center gap-2 text-sm">
          <span class="muted-text">Method: ${escapeHtml((o.paymentMethod || "").replace("_", " "))}</span>
          <div class="flex items-center gap-3">
            <span class="font-bold text-base">Total: ${formatMoney(o.total, state.settings.currency)}</span>
            <button data-buy-again="${escapeHtml(o.id)}" class="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition">
              Buy Again
            </button>
          </div>
        </div>
      </div>`;
    })
    .join("");

  container.querySelectorAll("[data-buy-again]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const ord = state.orders.find((x) => x.id === btn.dataset.buyAgain);
      if (!ord || !Array.isArray(ord.items) || !ord.items.length) return;
      let added = 0;
      for (const item of ord.items) {
        if (state.products.find((pr) => pr.id === item.productId)) {
          await addToCart(item.productId, Number(item.quantity || 1));
          added++;
        }
      }
      if (added > 0) openCart();
      else showToast("Items from this order are no longer available.", "warning");
    })
  );
}

function renderProfileView() {
  if (!state.user) return;
  document.getElementById("prof-name").value = state.profile?.name || state.user.displayName || "";
  document.getElementById("prof-email").value = state.user.email || "";
  document.getElementById("prof-phone").value = state.profile?.phone || "";
  document.getElementById("prof-address").value = state.profile?.address || "";
  document.getElementById("prof-city").value = state.profile?.city || "";
  document.getElementById("prof-joined").textContent = formatDate(state.profile?.createdAt);
}

async function handleProfileSave(e) {
  e.preventDefault();
  if (!state.user) return;
  try {
    await updateDoc(doc(db, "users", state.user.uid), {
      name: document.getElementById("prof-name").value.trim(),
      phone: document.getElementById("prof-phone").value.trim(),
      address: document.getElementById("prof-address").value.trim(),
      city: document.getElementById("prof-city").value.trim(),
      updatedAt: serverTimestamp(),
    });
    state.profile = await getUserProfile(state.user.uid);
    showToast("Profile updated", "success");
  } catch (err) {
    showToast(err.message || "Could not update profile", "error");
  }
}

function renderAuthControls() {
  const box = document.getElementById("auth-controls");
  if (!box) return;
  if (state.user) {
    box.innerHTML = `
      <button id="nav-profile" class="hidden sm:inline-flex px-2.5 py-2 rounded-xl surface-alt text-xs font-semibold hover:opacity-80">
        ${escapeHtml(state.profile?.name || state.user.displayName || "Account")}
      </button>
      <button id="nav-logout" class="px-3 py-2 rounded-xl border border-theme text-xs font-semibold hover:opacity-80">
        Logout
      </button>
    `;
    document.getElementById("nav-profile")?.addEventListener("click", () => switchView("profile"));
    document.getElementById("nav-logout")?.addEventListener("click", async () => {
      await logoutUser();
      showToast("Signed out", "info");
    });
  } else {
    box.innerHTML = `
      <button id="nav-login" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition">
        Sign In
      </button>
    `;
    document.getElementById("nav-login")?.addEventListener("click", () => openAuthModal("login"));
  }
}

function switchView(view) {
  state.activeView = view;
  ["shop", "wishlist", "orders", "profile"].forEach((v) => {
    document.getElementById(`view-${v}`)?.classList.toggle("hidden", v !== view);
  });
  if (view === "profile") renderProfileView();
  if (view === "wishlist") renderWishlistView();
  if (view === "orders") renderOrdersView();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function openAuthModal(mode = "login") {
  const modal = document.getElementById("auth-modal");
  const isReg = mode === "register";
  document.getElementById("auth-title").textContent = isReg ? "Create Customer Account" : "Sign In to ZENO STORE";
  document.getElementById("auth-name-wrap").classList.toggle("hidden", !isReg);
  document.getElementById("auth-phone-wrap").classList.toggle("hidden", !isReg);
  document.getElementById("auth-submit").textContent = isReg ? "Create Account" : "Sign In";
  document.getElementById("auth-form").dataset.mode = mode;
  document.getElementById("auth-switch").textContent = isReg
    ? "Already have an account? Sign in"
    : "New here? Create an account";
  modal?.classList.remove("hidden");
  modal?.classList.add("flex");
}

function closeModal(id) {
  const el = document.getElementById(id);
  el?.classList.add("hidden");
  el?.classList.remove("flex");
}

function openCart() {
  document.getElementById("cart-drawer")?.classList.remove("translate-x-full");
  document.getElementById("cart-backdrop")?.classList.remove("hidden");
}
function closeCart() {
  document.getElementById("cart-drawer")?.classList.add("translate-x-full");
  document.getElementById("cart-backdrop")?.classList.add("hidden");
}

function emptyStateHtml(title, desc) {
  return `
    <div class="col-span-full py-16 text-center card-surface rounded-2xl border-dashed">
      <div class="text-lg font-semibold mb-1">${escapeHtml(title)}</div>
      <div class="text-sm muted-text max-w-md mx-auto">${escapeHtml(desc)}</div>
    </div>`;
}

function bindUI() {
  document.querySelectorAll("[data-nav]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const target = btn.dataset.nav;
      if ((target === "orders" || target === "profile" || target === "wishlist") && !state.user) {
        openAuthModal("login");
        return;
      }
      switchView(target);
    })
  );

  document.getElementById("search-input")?.addEventListener("input", (e) => {
    state.filters.search = e.target.value;
    renderProducts();
  });
  document.getElementById("filter-type")?.addEventListener("change", (e) => {
    state.filters.type = e.target.value;
    renderProducts();
  });
  document.getElementById("filter-sort")?.addEventListener("change", (e) => {
    state.filters.sort = e.target.value;
    renderProducts();
  });
  document.getElementById("filter-max-price")?.addEventListener("input", (e) => {
    state.filters.maxPrice = e.target.value;
    renderProducts();
  });

  document.getElementById("open-cart-btn")?.addEventListener("click", openCart);
  document.getElementById("close-cart-btn")?.addEventListener("click", closeCart);
  document.getElementById("cart-backdrop")?.addEventListener("click", closeCart);

  document.querySelectorAll("[data-close-modal]").forEach((btn) =>
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal))
  );

  document.getElementById("auth-switch")?.addEventListener("click", () => {
    const mode = document.getElementById("auth-form").dataset.mode;
    openAuthModal(mode === "login" ? "register" : "login");
  });

  document.getElementById("auth-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mode = e.target.dataset.mode;
    const email = document.getElementById("auth-email").value.trim();
    const password = document.getElementById("auth-password").value;
    const name = document.getElementById("auth-name").value.trim();
    const phone = document.getElementById("auth-phone").value.trim();
    try {
      if (mode === "register") {
        await registerCustomer({ name, email, password, phone });
        showToast("Account created!", "success");
      } else {
        await loginUser(email, password);
        showToast("Welcome back!", "success");
      }
      closeModal("auth-modal");
      e.target.reset();
    } catch (err) {
      showToast(err.message || "Authentication failed", "error");
    }
  });

  document.getElementById("checkout-form")?.addEventListener("submit", handleCheckoutSubmit);
  document.getElementById("profile-form")?.addEventListener("submit", handleProfileSave);
}

function observeReveal(){const els=document.querySelectorAll(".reveal:not(.visible)");if(!("IntersectionObserver" in window)){els.forEach(e=>e.classList.add("visible"));return;}const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add("visible");io.unobserve(e.target);}}),{threshold:0.08});els.forEach(e=>io.observe(e));}
