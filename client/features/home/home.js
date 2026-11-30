// Ẩn card admin ngay khi DOM sẵn sàng (trước khi kiểm tra quyền)
document.addEventListener("DOMContentLoaded", () => {
    const adminCard = document.querySelector(".admin-card");
    const templateGrid = document.querySelector(".template-grid");
    if (adminCard) {
        adminCard.classList.add("hidden");
    }
    if (templateGrid) {
        templateGrid.classList.remove("has-admin");
    }
});

// Load user info
window.onload = async () => {
    const { enforceHomeAccess } = await import("/features/shared/homeAccess.js");
    // Đảm bảo card admin bị ẩn mặc định
    const adminCard = document.querySelector(".admin-card");
    const templateGrid = document.querySelector(".template-grid");
    if (adminCard) {
        adminCard.classList.add("hidden");
    }
    if (templateGrid) {
        templateGrid.classList.remove("has-admin");
    }

    // Sử dụng authUtils để kiểm tra authentication
    try {
        const { requireAuth, getCurrentUser } = await import("/features/shared/authUtils.js");
        
        // Kiểm tra và redirect nếu chưa đăng nhập
        if (!requireAuth()) {
            return;
        }
        
        const user = getCurrentUser();
        if (!user.token || !(await enforceHomeAccess(user.token))) {
            return;
        }

        const userName = user.userName;
        const email = user.userEmail;
        
        // GẮN GIÁ TRỊ AN TOÀN CHO ELEMENT (KHÔNG LỖI KHI ELEMENT KHÔNG TỒN TẠI)
        const userNameEl = document.getElementById("userName");
        const userNameMenuEl = document.getElementById("userNameMenu");
        const userEmailMenuEl = document.getElementById("userEmailMenu");

        if (userNameEl) userNameEl.innerText = userName || "User";
        if (userNameMenuEl) userNameMenuEl.innerText = userName || "User";
        if (userEmailMenuEl) userEmailMenuEl.innerText = email || "";
        
        // Kiểm tra quyền admin và hiển thị card admin CHỈ KHI LÀ ADMIN
        try {
            const { isAdmin } = await import("/features/shared/adminUtils.js");
            const adminStatus = await isAdmin();
            const adminCardEl = document.querySelector(".admin-card");
            const templateGrid = document.querySelector(".template-grid");
            if (adminCardEl) {
                if (adminStatus === true) {
                    // CHỈ hiển thị khi thực sự là admin
                    adminCardEl.classList.remove("hidden");
                    // Thêm class để grid chuyển sang 4 cột
                    if (templateGrid) templateGrid.classList.add("has-admin");
                } else {
                    // Đảm bảo ẩn nếu không phải admin
                    adminCardEl.classList.add("hidden");
                    // Xóa class để grid giữ 3 cột
                    if (templateGrid) templateGrid.classList.remove("has-admin");
                }
            }
        } catch (e) {
            console.warn("Failed to check admin status:", e);
            // Ẩn card admin nếu không thể kiểm tra (an toàn hơn)
            const adminCardEl = document.querySelector(".admin-card");
            const templateGrid = document.querySelector(".template-grid");
            if (adminCardEl) adminCardEl.classList.add("hidden");
            if (templateGrid) templateGrid.classList.remove("has-admin");
        }
        
        return;
    } catch (e) {
        console.warn("Failed to load authUtils, using fallback:", e);
    }
    
    // Fallback: kiểm tra token cũ
    const userName = localStorage.getItem("userName");
    const email = localStorage.getItem("userEmail");
    const token = localStorage.getItem("token");

    // Nếu không có token, chuyển về trang login
    if (!token) {
        window.location.href = "/login";
        return;
    }

    if (!(await enforceHomeAccess(token))) {
        return;
    }

    // GẮN GIÁ TRỊ AN TOÀN CHO ELEMENT (KHÔNG LỖI KHI ELEMENT KHÔNG TỒN TẠI)
    const userNameEl = document.getElementById("userName");
    const userNameMenuEl = document.getElementById("userNameMenu");
    const userEmailMenuEl = document.getElementById("userEmailMenu");

    if (userNameEl) userNameEl.innerText = userName || "User";
    if (userNameMenuEl) userNameMenuEl.innerText = userName || "User";
    if (userEmailMenuEl) userEmailMenuEl.innerText = email || "";
    
    // Kiểm tra quyền admin (fallback) - CHỈ HIỂN THỊ KHI LÀ ADMIN
    try {
        const { isAdmin } = await import("/features/shared/adminUtils.js");
        const adminStatus = await isAdmin();
        const adminCardEl = document.querySelector(".admin-card");
        const templateGrid = document.querySelector(".template-grid");
        if (adminCardEl) {
            if (adminStatus === true) {
                // CHỈ hiển thị khi thực sự là admin
                adminCardEl.classList.remove("hidden");
                // Thêm class để grid chuyển sang 4 cột
                if (templateGrid) templateGrid.classList.add("has-admin");
            } else {
                // Đảm bảo ẩn nếu không phải admin
                adminCardEl.classList.add("hidden");
                // Xóa class để grid giữ 3 cột
                if (templateGrid) templateGrid.classList.remove("has-admin");
            }
        }
    } catch (e) {
        console.warn("Failed to check admin status:", e);
        // Ẩn card admin nếu không thể kiểm tra (an toàn hơn)
        const adminCardEl = document.querySelector(".admin-card");
        const templateGrid = document.querySelector(".template-grid");
        if (adminCardEl) adminCardEl.classList.add("hidden");
        if (templateGrid) templateGrid.classList.remove("has-admin");
    }
};


// Toggle user dropdown
function toggleUserMenu() {
    const menu = document.getElementById("userMenu");
    if (menu) menu.classList.toggle("hidden");
}


// Click outside to close
document.addEventListener("click", (event) => {
    const menu = document.getElementById("userMenu");
    const box = document.querySelector(".user-box");

    // NẾU KHÔNG CÓ ELEMENT (Ở TRANG PROFILE) → KHÔNG LỖI
    if (!menu || !box) return;

    if (!menu.contains(event.target) && !box.contains(event.target)) {
        menu.classList.add("hidden");
    }
});


// Logout
async function logout() {
    try {
        const { clearAuthData } = await import("/features/shared/authUtils.js");
        clearAuthData();
    } catch (e) {
        console.warn("Failed to import authUtils, using fallback:", e);
        // Fallback
        localStorage.removeItem("token");
        localStorage.removeItem("userName");
        localStorage.removeItem("userEmail");
        localStorage.removeItem("currentUserId");
    }

    if (typeof showToast === "function") {
        showToast("ログアウトしました");
    }

    setTimeout(() => {
        window.location.href = "/login";
    }, 1000);
}


// Open template
function openTemplate(id) {
    switch (id) {
        case 1:
            // window.location.href = "/client/pages/template/template1/template1.html";
            window.location.href = "/template1";
            break;
        case 2:
            // window.location.href = "/client/pages/template/template2/template2.html";
            window.location.href = "/template2";
            break;
        case 3:
            // window.location.href = "/client/features/reports/maintenance/maintenance.html";
            window.location.href = "/template3";
            break;
        case 4:
            // Personal record template
            window.location.href = "/template4";
            break;
        default:
            import("../shared/toast.js").then(({ showToast }) => {
                showToast("テンプレートが見つかりません", "error");
            });
    }
}
