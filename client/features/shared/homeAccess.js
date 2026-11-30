/**
 * Quyền truy cập /home và các trang yêu cầu cùng điều kiện (ví dụ /guide).
 */
function getApiBase() {
  if (typeof window === "undefined") return "";
  const raw = window.API_URL;
  return raw ? String(raw).replace(/\/+$/, "") : "";
}

export function isAdminFromMe(me) {
  const role = (
    me?.role ||
    me?.userRole ||
    me?.user?.role ||
    me?.user?.userRole ||
    ""
  )
    .toString()
    .toLowerCase();
  return (
    me?.isAdmin === true ||
    me?.user?.isAdmin === true ||
    role === "admin"
  );
}

export function hasActiveSubscriptionFromMe(me) {
  const subscription = me?.subscription ?? me?.user?.subscription ?? null;

  if (subscription === true) return true;
  if (typeof subscription === "string") {
    const normalized = subscription.toLowerCase();
    if (["active", "trialing", "paid"].includes(normalized)) return true;
  }
  if (subscription && typeof subscription === "object") {
    if (subscription.active === true || subscription.isActive === true)
      return true;
    const status = (subscription.status || subscription.state || "")
      .toString()
      .toLowerCase();
    if (["active", "trialing", "paid"].includes(status)) return true;
  }

  const latestPaid = me?.payments?.latestPaid ?? me?.payment ?? null;
  if (!latestPaid) return false;

  const paidStatus = (latestPaid.status || "").toString().toLowerCase();
  if (!paidStatus) return true;
  return ["paid", "succeeded", "success", "active", "completed"].includes(
    paidStatus
  );
}

export function hasHomeDashboardAccessFromMe(me) {
  return isAdminFromMe(me) || hasActiveSubscriptionFromMe(me);
}

/**
 * @returns {Promise<boolean>}
 */
export async function enforceHomeAccess(token) {
  const API_URL = getApiBase();
  if (!API_URL) {
    window.location.href = "/";
    return false;
  }

  try {
    const res = await fetch(`${API_URL}/api/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        window.location.href = "/login";
        return false;
      }
      window.location.href = "/";
      return false;
    }

    const me = await res.json().catch(() => ({}));
    if (hasHomeDashboardAccessFromMe(me)) {
      if (me?.user?.name) localStorage.setItem("userName", me.user.name);
      if (me?.user?.email) localStorage.setItem("userEmail", me.user.email);
      return true;
    }

    window.location.href = "/";
    return false;
  } catch (e) {
    console.warn("Failed to verify home access:", e);
    window.location.href = "/";
    return false;
  }
}
