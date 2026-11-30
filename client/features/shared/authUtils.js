
export function getToken() {
  return localStorage.getItem("token");
}

/** Decode JWT payload (base64url); handles missing padding so atob does not fail. */
function decodeJwtPayload(token) {
  if (!token) return null;
  try {
    const parts = String(token).split(".");
    if (parts.length < 2) return null;
    let base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4) base64 += "=";
    const payloadJson = atob(base64);
    return JSON.parse(payloadJson);
  } catch {
    return null;
  }
}

/**
 * Lấy userId từ token
 */
export function getUserIdFromToken(token) {
  const payload = decodeJwtPayload(token);
  if (!payload) return null;
  return payload?.userId ?? payload?.id ?? payload?._id ?? payload?.sub ?? null;
}

/**
 * Kiểm tra token có hợp lệ không (chưa hết hạn)
 */
export function isTokenValid(token) {
  if (!token) {
    return false;
  }

  const payload = decodeJwtPayload(token);
  if (!payload) {
    console.warn("Token không đúng format hoặc không decode được");
    return false;
  }

  if (payload.exp) {
    const expTime = payload.exp * 1000;
    if (Date.now() >= expTime) {
      console.warn("Token đã hết hạn");
      return false;
    }
  }

  return true;
}

/**
 * Validate token với server (optional - chỉ khi cần)
 */
export async function validateTokenWithServer(token) {
  if (!token) return false;
  
  try {
    const res = await fetch(`${API_URL}/api/users/me`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    
    if (res.status === 401 || res.status === 403) {
      return false;
    }
    
    return res.ok;
  } catch {
    // Nếu không kết nối được server, giả định token hợp lệ nếu chưa hết hạn
    return isTokenValid(token);
  }
}

/**
 * Lưu thông tin đăng nhập
 */
export function saveAuthData(token, user) {
  try {
    localStorage.setItem("token", token);
    if (user?.name) localStorage.setItem("userName", user.name);
    if (user?.email) localStorage.setItem("userEmail", user.email);
    
    // Lưu userId từ token
    const userId = getUserIdFromToken(token);
    if (userId) {
      localStorage.setItem("currentUserId", userId);
    }
    
    // Lưu thời gian đăng nhập để track session
    localStorage.setItem("loginTime", Date.now().toString());
    
    return true;
  } catch (e) {
    console.error("Failed to save auth data:", e);
    return false;
  }
}

/**
 * Xóa tất cả thông tin đăng nhập
 */
export function clearAuthData() {
  try {
    localStorage.removeItem("token");
    localStorage.removeItem("userName");
    localStorage.removeItem("userEmail");
    localStorage.removeItem("currentUserId");
    localStorage.removeItem("loginTime");
    // Xóa cache user options
    localStorage.removeItem("userOptionsCache");
    localStorage.removeItem("userOptionsCacheTime");
  } catch (e) {
    console.warn("Could not clear auth data:", e);
  }
}

/**
 * Kiểm tra và redirect nếu chưa đăng nhập
 */
export function requireAuth(redirectTo = "/login") {
  const token = getToken();
  
  if (!token) {
    window.location.href = redirectTo;
    return false;
  }
  
  // Kiểm tra token hợp lệ (không cần validate với server mỗi lần để tránh chậm)
  if (!isTokenValid(token)) {
    clearAuthData();
    window.location.href = redirectTo;
    return false;
  }
  
  return true;
}

/**
 * Lấy thông tin user hiện tại
 */
export function getCurrentUser() {
  return {
    token: getToken(),
    userName: localStorage.getItem("userName") || "",
    userEmail: localStorage.getItem("userEmail") || "",
    userId: localStorage.getItem("currentUserId") || getUserIdFromToken(getToken())
  };
}

/**
 * Kiểm tra xem user đã đăng nhập chưa (không redirect)
 */
export function isAuthenticated() {
  const token = getToken();
  if (!token) {
    return false;
  }
  
  // Kiểm tra token hợp lệ
  const isValid = isTokenValid(token);
  
  // Debug log (có thể xóa sau)
  if (!isValid && token) {
    console.log("Token tồn tại nhưng không hợp lệ:", token.substring(0, 20) + "...");
  }
  
  return isValid;
}
