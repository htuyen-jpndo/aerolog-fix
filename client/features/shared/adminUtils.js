
// Get token from localStorage
function getToken() {
  try {
    return localStorage.getItem("token");
  } catch {
    return null;
  }
}

// Get role from token payload
function getRoleFromToken(token) {
  try {
    const parts = String(token).split(".");
    if (parts.length < 2) return null;
    const payloadJson = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
    const payload = JSON.parse(payloadJson);
    return payload?.role ?? payload?.userRole ?? null;
  } catch {
    return null;
  }
}

// Check if user is admin (from token or API)
export async function isAdmin() {
  const token = getToken();
  if (!token) return false;

  // First, try to get role from token
  const roleFromToken = getRoleFromToken(token);
  if (roleFromToken === "admin") {
    return true;
  }

  // If role not in token, check from API
  try {
    const res = await fetch(`${API_URL}/api/users/me`, {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (res.ok) {
      const user = await res.json();
      const isAdminUser = user?.role === "admin" || user?.userRole === "admin" || user?.isAdmin === true;
      return isAdminUser;
    } else if (res.status === 401 || res.status === 403) {
      // Token invalid or expired
      return false;
    }
  } catch (error) {
    console.warn("Could not check admin role from API:", error);
  }

  return false;
}

// Synchronous check (from token only, for quick checks)
export function isAdminSync() {
  const token = getToken();
  if (!token) return false;
  
  const role = getRoleFromToken(token);
  return role === "admin";
}
