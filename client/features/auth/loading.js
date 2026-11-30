
function setMessage(text) {
    const el = document.getElementById("loadingMessage");
    if (el) el.textContent = text;
}

function safeRedirect(path) {
    window.location.replace(path);
}

function isSafeInternalPath(path) {
    return typeof path === "string" && path.startsWith("/") && !path.startsWith("//");
}

function isAdminFromMe(me) {
    const role = (me?.role || me?.userRole || me?.user?.role || me?.user?.userRole || "").toString().toLowerCase();
    return me?.isAdmin === true || me?.user?.isAdmin === true || role === "admin";
}

function hasActiveSubscriptionFromMe(me) {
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

    const latestPaid = me?.payments?.latestPaid ?? me?.payment ?? null;
    if (!latestPaid) return false;
    const paidStatus = (latestPaid.status || "").toString().toLowerCase();
    if (!paidStatus) return true;
    return ["paid", "succeeded", "success", "active", "completed"].includes(paidStatus);
}

async function resolveRedirectForExistingToken(token) {
    try {
        const res = await fetch(`${API_URL}/api/users/me`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return null;
        const me = await res.json().catch(() => ({}));
        if (isAdminFromMe(me) || hasActiveSubscriptionFromMe(me)) return "/home";
        return "/";
    } catch {
        return null;
    }
}

function readPendingAuth() {
    try {
        const raw = sessionStorage.getItem("pendingAuth");
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object") return null;

        const createdAt = Number(parsed.createdAt);
        if (!Number.isFinite(createdAt)) return null;

        // Expire quickly to avoid stale credentials.
        if (Date.now() - createdAt > 2 * 60 * 1000) return null;

        return parsed;
    } catch {
        return null;
    }
}
function clearStoredAuth() {
    try {
        localStorage.removeItem("token");
        localStorage.removeItem("userName");
        localStorage.removeItem("userEmail");
        localStorage.removeItem("currentUserId");
        localStorage.removeItem("loginTime");
        localStorage.removeItem("userOptionsCache");
        localStorage.removeItem("userOptionsCacheTime");
    } catch {
        // Ignore storage errors and continue login flow.
    }
}
(async function init() {
    const params = new URLSearchParams(window.location.search);
    const messageParam = params.get("message");
    if (messageParam) setMessage(messageParam);

    const existingToken = localStorage.getItem("token");
    if (existingToken) {
        const existingUserRedirect = await resolveRedirectForExistingToken(existingToken);
        if (existingUserRedirect) {
            safeRedirect(existingUserRedirect);
            return;
        }

        // Fallback cũ nếu không verify được quyền truy cập
        safeRedirect("/home");
        return;
    }

    const pending = readPendingAuth();
    if (!pending || pending.type !== "login") {
        sessionStorage.removeItem("pendingAuth");
        setMessage("ログイン情報がありません。ログイン画面へ戻ります…");
        setTimeout(() => safeRedirect("/login"), 700);
        return;
    }

    try {
        if (typeof API_URL === "undefined" || !API_URL) {
            sessionStorage.setItem("authError", "APIの設定がありません。config.jsを確認してください。");
            sessionStorage.removeItem("pendingAuth");
            safeRedirect("/login");
            return;
        }
        const res = await fetch(`${API_URL}/api/users/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: pending.email, password: pending.password }),
        });

        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
            sessionStorage.setItem("authError", data.error || "ログイン失敗");
            sessionStorage.removeItem("pendingAuth");
            safeRedirect("/login");
            return;
        }

        // Sử dụng authUtils để lưu thông tin đăng nhập
        try {
            const { saveAuthData } = await import("/features/shared/authUtils.js");
            saveAuthData(data.token, data.user);
        } catch (e) {
            console.warn("Failed to import authUtils, using fallback:", e);
            // Fallback: lưu trực tiếp
            localStorage.setItem("token", data.token);
            localStorage.setItem("userName", data.user?.name || "");
            localStorage.setItem("userEmail", data.user?.email || "");
            
            // Lưu userId từ token
            try {
                const parts = String(data.token).split(".");
                if (parts.length >= 2) {
                    const payloadJson = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
                    const payload = JSON.parse(payloadJson);
                    const userId = payload?.userId ?? payload?.id ?? payload?._id ?? payload?.sub ?? null;
                    if (userId) {
                        localStorage.setItem("currentUserId", userId);
                    }
                }
            } catch (e2) {
                console.warn("Could not extract userId from token:", e2);
            }
        }
        
        // Optional: Clear flights data của user cũ khi đăng nhập user mới
        try {
            const allFlights = JSON.parse(localStorage.getItem("flights") || "[]");
            const currentUserName = data.user?.name || "";
            const currentUserId = localStorage.getItem("currentUserId");
            
            const filteredFlights = allFlights.filter(flight => {
                const flightUserId = flight.userId || flight.user?.id;
                // Giữ lại nếu userId khớp
                if (currentUserId && flightUserId && flightUserId === currentUserId) return true;
                // Hoặc nếu _owner/pilot khớp với user hiện tại
                if (currentUserName && (flight._owner === currentUserName || flight.pilot === currentUserName)) {
                    return true;
                }
                return false;
            });
            localStorage.setItem("flights", JSON.stringify(filteredFlights));
            console.log(`🧹 Cleaned flights data: kept ${filteredFlights.length} of ${allFlights.length} flights for user ${currentUserName}`);
        } catch (e) {
            console.warn("Could not clean flights data:", e);
        }

        sessionStorage.removeItem("pendingAuth");
        const afterLogin = isSafeInternalPath(data.redirectTo)
            ? data.redirectTo
            : isSafeInternalPath(pending?.redirectTo)
                ? pending.redirectTo
                : "/home";
        safeRedirect(afterLogin);
    } catch {
        sessionStorage.setItem("authError", "ネットワークエラーが発生しました");
        sessionStorage.removeItem("pendingAuth");
        safeRedirect("/login");
    }
})();
