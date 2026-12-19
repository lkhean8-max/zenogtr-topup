const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

/**
 * Helper: verify caller is an authenticated admin.
 */
async function assertAdmin(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Authentication required.");
  }
  if (request.auth.token.admin === true) return request.auth.uid;

  const adminDoc = await db.collection("admin").doc(request.auth.uid).get();
  if (adminDoc.exists && adminDoc.data().active === true) {
    return request.auth.uid;
  }
  throw new HttpsError("permission-denied", "Administrator access required.");
}

/**
 * Helper: format YYYY-MM and YYYY-MM-DD keys in UTC.
 */
function getDateKeys(date = new Date()) {
  const iso = date.toISOString();
  return {
    monthKey: iso.slice(0, 7),
    dayKey: iso.slice(0, 10),
  };
}

/**
 * Trusted server-side order creation.
 * Validates prices, stock, and totals directly from Firestore product docs.
 * Never trusts client-submitted prices, totals, or payment confirmations.
 */
exports.createOrder = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Please sign in to place an order.");
  }

  const uid = request.auth.uid;
  const { items, shipping, paymentMethod, notes } = request.data || {};

  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw new HttpsError("invalid-argument", "Order must include 1 to 50 items.");
  }

  const allowedMethods = ["cod", "bank_transfer", "card_pending"];
  const method = allowedMethods.includes(paymentMethod) ? paymentMethod : "cod";

  // Verify customer profile is active
  const userSnap = await db.collection("users").doc(uid).get();
  if (!userSnap.exists) {
    throw new HttpsError("failed-precondition", "User profile not found.");
  }
  const userData = userSnap.data();
  if (userData.status === "suspended") {
    throw new HttpsError("permission-denied", "Account is suspended.");
  }

  // Load shipping & tax settings from server
  const settingsSnap = await db.collection("settings").doc("public").get();
  const settings = settingsSnap.exists ? settingsSnap.data() : {};
  const defaultShippingFee = Number(settings.shippingFee || 0);
  const taxRate = Number(settings.taxRate || 0);

  const result = await db.runTransaction(async (tx) => {
    let subtotal = 0;
    let totalCost = 0;
    let hasPhysical = false;
    const verifiedItems = [];

    for (const rawItem of items) {
      const productId = String(rawItem.productId || "").trim();
      const qty = Math.floor(Number(rawItem.quantity || 0));

      if (!productId || !Number.isFinite(qty) || qty < 1 || qty > 99) {
        throw new HttpsError("invalid-argument", "Invalid item or quantity.");
      }

      const prodRef = db.collection("products").doc(productId);
      const prodSnap = await tx.get(prodRef);
      if (!prodSnap.exists) {
        throw new HttpsError("not-found", `Product ${productId} not found.`);
      }

      const prod = prodSnap.data();
      if (!prod.enabled) {
        throw new HttpsError("failed-precondition", `${prod.name} is currently unavailable.`);
      }

      if (prod.type === "physical") {
        hasPhysical = true;
        if (Number(prod.stock || 0) < qty) {
          throw new HttpsError(
            "failed-precondition",
            `Insufficient stock for ${prod.name}. Available: ${prod.stock}`
          );
        }
        tx.update(prodRef, {
          stock: FieldValue.increment(-qty),
          soldCount: FieldValue.increment(qty),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        tx.update(prodRef, {
          soldCount: FieldValue.increment(qty),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const unitPrice = Number(prod.price || 0);
      const unitCost = Number(prod.costPrice || 0);
      const lineTotal = round2(unitPrice * qty);
      const lineCost = round2(unitCost * qty);

      subtotal = round2(subtotal + lineTotal);
      totalCost = round2(totalCost + lineCost);

      verifiedItems.push({
        productId,
        name: prod.name,
        type: prod.type,
        sku: prod.sku || "",
        image: Array.isArray(prod.images) && prod.images.length > 0 ? prod.images[0] : "",
        unitPrice,
        unitCost,
        quantity: qty,
        lineTotal,
        lineCost,
      });
    }

    if (hasPhysical) {
      if (!shipping || !shipping.fullName || !shipping.phone || !shipping.address) {
        throw new HttpsError(
          "invalid-argument",
          "Shipping name, phone, and address are required for physical items."
        );
      }
    }

    const shippingFee = hasPhysical ? defaultShippingFee : 0;
    const tax = round2(subtotal * (taxRate / 100));
    const total = round2(subtotal + shippingFee + tax);
    const expenses = round2(shippingFee); // Shipping/fulfillment cost tracked as applicable expense

    const orderRef = db.collection("orders").doc();
    const orderNumber = `ZENO-${Date.now().toString(36).toUpperCase()}-${orderRef.id.slice(0, 4).toUpperCase()}`;
    const { monthKey, dayKey } = getDateKeys();

    const orderDoc = {
      orderId: orderRef.id,
      orderNumber,
      userId: uid,
      customerName: userData.name || shipping?.fullName || "Customer",
      customerEmail: userData.email || request.auth.token.email || "",
      customerPhone: String(shipping?.phone || userData.phone || "").slice(0, 40),
      shipping: hasPhysical
        ? {
            fullName: String(shipping.fullName).slice(0, 120),
            phone: String(shipping.phone).slice(0, 40),
            address: String(shipping.address).slice(0, 300),
            city: String(shipping.city || "").slice(0, 80),
          }
        : null,
      items: verifiedItems,
      hasPhysical,
      subtotal,
      shippingFee,
      tax,
      total,
      totalCost,
      applicableExpenses: expenses,
      estimatedProfit: round2(total - totalCost - expenses),
      paymentMethod: method,
      paymentStatus: "pending",
      status: "pending",
      notes: String(notes || "").slice(0, 500),
      monthKey,
      dayKey,
      statusHistory: [
        {
          status: "pending",
          at: new Date().toISOString(),
          by: uid,
          note: "Order created",
        },
      ],
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    tx.set(orderRef, orderDoc);

    // Create corresponding server-controlled payment record
    const paymentRef = db.collection("payments").doc(orderRef.id);
    tx.set(paymentRef, {
      paymentId: paymentRef.id,
      orderId: orderRef.id,
      orderNumber,
      userId: uid,
      amount: total,
      method,
      status: "pending",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    // Clear user's cart
    for (const item of verifiedItems) {
      tx.delete(db.collection("users").doc(uid).collection("cart").doc(item.productId));
    }

    return { orderId: orderRef.id, orderNumber, total, status: "pending", paymentStatus: "pending" };
  });

  await recalculateAnalytics();
  return result;
});

/**
 * Admin-only: Update order status and/or verify payment status.
 * Restores stock when cancelling/rejecting a pending/processing order.
 * Only completed & paid transactions count toward confirmed revenue and profit.
 */
exports.updateOrderStatus = onCall(async (request) => {
  const adminUid = await assertAdmin(request);
  const { orderId, status, paymentStatus, note } = request.data || {};

  if (!orderId) {
    throw new HttpsError("invalid-argument", "orderId is required.");
  }

  const validStatuses = ["pending", "accepted", "processing", "shipped", "completed", "cancelled", "rejected"];
  const validPayments = ["pending", "paid", "failed", "refunded"];

  if (status && !validStatuses.includes(status)) {
    throw new HttpsError("invalid-argument", "Invalid order status.");
  }
  if (paymentStatus && !validPayments.includes(paymentStatus)) {
    throw new HttpsError("invalid-argument", "Invalid payment status.");
  }

  const orderRef = db.collection("orders").doc(orderId);
  const paymentRef = db.collection("payments").doc(orderId);

  await db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "Order not found.");
    }
    const order = orderSnap.data();
    const prevStatus = order.status;
    const nextStatus = status || prevStatus;
    const nextPayment = paymentStatus || order.paymentStatus;

    // Restore stock once when moving from non-cancelled to cancelled/rejected
    const isNowCancelled = ["cancelled", "rejected"].includes(nextStatus);
    const wasCancelled = ["cancelled", "rejected"].includes(prevStatus);
    if (isNowCancelled && !wasCancelled) {
      for (const item of order.items || []) {
        if (item.type === "physical") {
          const prodRef = db.collection("products").doc(item.productId);
          tx.update(prodRef, {
            stock: FieldValue.increment(Number(item.quantity || 0)),
            soldCount: FieldValue.increment(-Number(item.quantity || 0)),
          });
        }
      }
    }

    const historyEntry = {
      status: nextStatus,
      paymentStatus: nextPayment,
      at: new Date().toISOString(),
      by: adminUid,
      note: String(note || `Updated to ${nextStatus}`).slice(0, 300),
    };

    tx.update(orderRef, {
      status: nextStatus,
      paymentStatus: nextPayment,
      statusHistory: FieldValue.arrayUnion(historyEntry),
      updatedAt: FieldValue.serverTimestamp(),
      completedAt: nextStatus === "completed" ? FieldValue.serverTimestamp() : order.completedAt || null,
    });

    tx.set(
      paymentRef,
      {
        status: nextPayment,
        verifiedBy: adminUid,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    // Update customer total spending ONLY for confirmed completed+paid transitions
    const wasConfirmed = prevStatus === "completed" && order.paymentStatus === "paid";
    const isNowConfirmed = nextStatus === "completed" && nextPayment === "paid";
    const userRef = db.collection("users").doc(order.userId);
    if (!wasConfirmed && isNowConfirmed) {
      tx.update(userRef, {
        totalSpent: FieldValue.increment(Number(order.total || 0)),
        completedOrders: FieldValue.increment(1),
      });
    } else if (wasConfirmed && !isNowConfirmed) {
      tx.update(userRef, {
        totalSpent: FieldValue.increment(-Number(order.total || 0)),
        completedOrders: FieldValue.increment(-1),
      });
    }
  });

  await recalculateAnalytics();
  return { ok: true, orderId };
});

/**
 * Recalculates authoritative store financial & user analytics from Firestore.
 * Writes summary to /analytics/summary (readable only by admins).
 */
async function recalculateAnalytics() {
  const [usersSnap, productsSnap, ordersSnap] = await Promise.all([
    db.collection("users").get(),
    db.collection("products").get(),
    db.collection("orders").get(),
  ]);

  let totalCustomers = 0;
  usersSnap.forEach((doc) => {
    if (doc.data().role !== "admin") totalCustomers++;
  });

  let totalOrders = 0;
  let pendingOrders = 0;
  let completedOrders = 0;
  let totalSales = 0;
  let totalRevenue = 0;
  let completedRevenue = 0;
  let totalProductCosts = 0;
  let totalExpenses = 0;
  let pendingPayments = 0;

  const monthly = {};
  const daily = {};

  ordersSnap.forEach((doc) => {
    const o = doc.data();
    totalOrders++;
    const orderTotal = Number(o.total || 0);
    const orderCost = Number(o.totalCost || 0);
    const orderExp = Number(o.applicableExpenses || 0);

    if (["pending", "accepted", "processing", "shipped"].includes(o.status)) {
      pendingOrders++;
    }
    if (!["cancelled", "rejected"].includes(o.status)) {
      totalSales = round2(totalSales + orderTotal);
    }
    if (o.paymentStatus === "pending" && !["cancelled", "rejected"].includes(o.status)) {
      pendingPayments = round2(pendingPayments + orderTotal);
    }

    // Confirmed Revenue & Profit ONLY count completed + paid orders
    if (o.status === "completed" && o.paymentStatus === "paid") {
      completedOrders++;
      totalRevenue = round2(totalRevenue + orderTotal);
      completedRevenue = round2(completedRevenue + orderTotal);
      totalProductCosts = round2(totalProductCosts + orderCost);
      totalExpenses = round2(totalExpenses + orderExp);

      const mKey = o.monthKey || "unknown";
      const dKey = o.dayKey || "unknown";
      monthly[mKey] = round2((monthly[mKey] || 0) + orderTotal);
      daily[dKey] = round2((daily[dKey] || 0) + orderTotal);
    }
  });

  const grossProfit = round2(totalRevenue - totalProductCosts - totalExpenses);

  await db.collection("analytics").doc("summary").set({
    totalUsers: usersSnap.size,
    totalCustomers,
    totalProducts: productsSnap.size,
    totalOrders,
    pendingOrders,
    completedOrders,
    totalSales,
    totalRevenue,
    completedRevenue,
    totalProductCosts,
    totalExpenses,
    estimatedProfit: grossProfit,
    grossProfit,
    pendingPayments,
    monthlyRevenue: monthly,
    dailyRevenue: daily,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

exports.refreshAnalytics = onCall(async (request) => {
  await assertAdmin(request);
  await recalculateAnalytics();
  return { ok: true };
});

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
