/**
 * Access rules for /guide: logged-in user with a subscription signal that is still valid.
 * Paid orders use periodEndAt (same semantics as profile.js); subscription-only fallbacks when no order row.
 */

function isDateOnly(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || "").trim());
}

function resolveOrderPeriodEndDate(order) {
  if (!order || typeof order !== "object") return null;
  const raw = order.periodEndAt ?? order.period_end_at;
  if (raw == null || String(raw).trim() === "") return null;
  const s = String(raw).trim();
  if (!isDateOnly(s)) {
    const norm = s.includes(" ") ? s.replace(" ", "T") : s;
    const d = new Date(norm);
    if (Number.isNaN(d.getTime()) || d.getTime() <= 0) return null;
    return d;
  }
  const paidAt = order.paidAt ? String(order.paidAt) : "";
  if (!paidAt) return null;
  const paidNorm = paidAt.includes(" ") ? paidAt.replace(" ", "T") : paidAt;
  const paidDate = new Date(paidNorm);
  if (Number.isNaN(paidDate.getTime())) return null;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d0 = Number(s.slice(8, 10));
  return new Date(
    y,
    m - 1,
    d0,
    paidDate.getHours(),
    paidDate.getMinutes(),
    paidDate.getSeconds(),
    0
  );
}

function periodEndTimeMs(order) {
  const d = resolveOrderPeriodEndDate(order);
  if (!d) return null;
  const t = d.getTime();
  return Number.isFinite(t) && t > 0 ? t : null;
}

function paidLikeOrderStatus(status) {
  const s = String(status || "").toLowerCase().trim();
  if (!s) return true;
  return ["paid", "succeeded", "success", "active", "completed", "trialing"].includes(s);
}

function isOrderPaidAndNotExpired(order) {
  if (!order || typeof order !== "object") return false;
  if (!paidLikeOrderStatus(order.status)) return false;
  const endMs = periodEndTimeMs(order);
  if (endMs == null) return true;
  return endMs > Date.now();
}

function subscriptionSignalsActive(me) {
  const subscription = me?.subscription ?? me?.user?.subscription ?? null;

  if (subscription === true) return true;
  if (typeof subscription === "string") {
    const normalized = subscription.toLowerCase();
    if (["active", "trialing", "paid"].includes(normalized)) return true;
  }
  if (subscription && typeof subscription === "object") {
    if (subscription.active === true || subscription.isActive === true) return true;
    const status = (subscription.status || subscription.state || "").toString().toLowerCase();
    if (["active", "trialing", "paid"].includes(status)) return true;
  }
  return false;
}

export function hasGuideAccessFromMe(me) {
  const latestPaid = me?.payments?.latestPaid ?? me?.payment ?? null;
  if (latestPaid && typeof latestPaid === "object") {
    if (paidLikeOrderStatus(latestPaid.status)) {
      return isOrderPaidAndNotExpired(latestPaid);
    }
  }
  return subscriptionSignalsActive(me);
}

export async function checkGuideAccessFromToken(token) {
  const apiBase = String(typeof window !== "undefined" && window.API_URL ? window.API_URL : "")
    .replace(/\/+$/, "");
  if (!apiBase || !token) return false;

  try {
    const res = await fetch(`${apiBase}/api/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return false;
    const me = await res.json().catch(() => ({}));
    return hasGuideAccessFromMe(me);
  } catch {
    return false;
  }
}

export async function enforceGuidePageAccess() {
  const { requireAuth, getToken } = await import("./authUtils.js");

  if (!requireAuth("/login")) return;

  const token = getToken();
  const apiBase = String(typeof window !== "undefined" && window.API_URL ? window.API_URL : "").replace(
    /\/+$/,
    ""
  );
  if (!apiBase) {
    window.location.href = "/";
    return;
  }

  try {
    const res = await fetch(`${apiBase}/api/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      window.location.href = res.status === 401 || res.status === 403 ? "/login" : "/";
      return;
    }
    const me = await res.json().catch(() => ({}));
    if (!hasGuideAccessFromMe(me)) {
      window.location.href = "/";
      return;
    }
  } catch {
    window.location.href = "/";
    return;
  }
}
