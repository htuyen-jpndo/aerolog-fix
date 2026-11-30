// features/shared/toast.js
// Toast Notification System - Thông báo không chặn UI

/**
 * Hiển thị toast notification
 * @param {string} message - Nội dung thông báo
 * @param {string} type - Loại toast: "success", "error", "warning", "info" (mặc định: "success")
 */
export function showToast(message, type = "success") {
  // Tạo hoặc lấy toast container
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    document.body.appendChild(container);
  }

  // Tạo toast element
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.innerText = message;

  // Thêm vào container
  container.appendChild(toast);

  // Force reflow để trigger animation
  toast.offsetHeight;

  // Tự động xóa sau 3 giây (hoặc 4 giây cho error)
  const duration = type === "error" ? 4000 : 3000;
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(60px)";
    toast.style.transition = "opacity 0.3s ease, transform 0.3s ease";
    setTimeout(() => {
      toast.remove();
    }, 300);
  }, duration);
}

// Export default
export default showToast;
