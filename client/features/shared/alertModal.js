// features/shared/alertModal.js
// Alert Modal System - Thay thế alert() mặc định của browser

/**
 * Hiển thị alert modal
 * @param {string} message - Nội dung thông báo
 * @param {string} title - Tiêu đề (mặc định: "お知らせ")
 * @param {string} type - Loại alert: "info", "warning", "error", "success" (mặc định: "info")
 * @returns {Promise<void>}
 */
export function showAlert(message, title = "お知らせ", type = "info") {
  return new Promise((resolve) => {
    // Tạo hoặc lấy modal container
    let modalContainer = document.getElementById("alertModalContainer");
    if (!modalContainer) {
      modalContainer = document.createElement("div");
      modalContainer.id = "alertModalContainer";
      document.body.appendChild(modalContainer);
    }

    // Tạo modal
    const modal = document.createElement("div");
    modal.className = "alert-modal";
    modal.innerHTML = `
      <div class="alert-box">
        <div class="alert-header">
          <span class="alert-icon alert-icon-${type}">${getIcon(type)}</span>
          <h3 class="alert-title">${escapeHtml(title)}</h3>
        </div>
        <div class="alert-content">
          ${formatMessage(message)}
        </div>
        <div class="alert-actions">
          <button class="btn-alert-ok" onclick="this.closest('.alert-modal').remove(); window.__alertResolve?.();">
            OK
          </button>
        </div>
      </div>
    `;

    // Thêm vào container
    modalContainer.appendChild(modal);

    // Lưu resolve function để gọi khi đóng
    window.__alertResolve = () => {
      resolve();
      delete window.__alertResolve;
    };

    // Hiển thị modal với animation
    setTimeout(() => {
      modal.classList.add("show");
    }, 10);

    // Đóng khi click vào backdrop
    modal.addEventListener("click", (e) => {
      if (e.target === modal) {
        modal.remove();
        if (window.__alertResolve) {
          window.__alertResolve();
        }
      }
    });

    // Đóng khi nhấn ESC
    const handleEsc = (e) => {
      if (e.key === "Escape") {
        modal.remove();
        document.removeEventListener("keydown", handleEsc);
        if (window.__alertResolve) {
          window.__alertResolve();
        }
      }
    };
    document.addEventListener("keydown", handleEsc);
  });
}

/**
 * Format message - hỗ trợ newline
 */
function formatMessage(message) {
  if (typeof message !== "string") {
    message = String(message);
  }
  // Trim đầu và cuối để loại bỏ khoảng trắng thừa
  message = message.trim();
  // Thay thế \n thành <br>
  return escapeHtml(message).replace(/\n/g, "<br>");
}

/**
 * Get icon theo type
 */
function getIcon(type) {
  switch (type) {
    case "error":
    case "warning":
      return "⚠";
    case "success":
      return "✓";
    case "info":
    default:
      return "ℹ";
  }
}

/**
 * Escape HTML để tránh XSS
 */
function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

/**
 * Export các hàm tiện ích
 */
export const alert = {
  info: (message, title = "お知らせ") => showAlert(message, title, "info"),
  warning: (message, title = "警告") => showAlert(message, title, "warning"),
  error: (message, title = "エラー") => showAlert(message, title, "error"),
  success: (message, title = "成功") => showAlert(message, title, "success"),
};

/**
 * Hiển thị confirm modal (2 nút)
 * @param {string} message - Nội dung
 * @param {string} title - Tiêu đề (mặc định: "削除の確認")
 * @param {{ confirmText?: string, cancelText?: string, confirmClass?: string }} options - confirmText/cancelText nhãn nút (mặc định: 削除する / キャンセル). confirmClass: "btn-alert-danger" (đỏ) hoặc "btn-alert-primary" (xanh)
 * @returns {Promise<boolean>} - true nếu user bấm nút xác nhận, false nếu キャンセル hoặc đóng
 */
export function showConfirm(message, title = "削除の確認", options = {}) {
  const cancelText = options.cancelText ?? "キャンセル";
  const confirmText = options.confirmText ?? "削除する";
  const confirmClass = options.confirmClass ?? "btn-alert-danger";

  return new Promise((resolve) => {
    let modalContainer = document.getElementById("alertModalContainer");
    if (!modalContainer) {
      modalContainer = document.createElement("div");
      modalContainer.id = "alertModalContainer";
      document.body.appendChild(modalContainer);
    }

    const modal = document.createElement("div");
    modal.className = "alert-modal";
    modal.innerHTML = `
      <div class="alert-box">
        <div class="alert-header">
          <span class="alert-icon alert-icon-warning">⚠</span>
          <h3 class="alert-title">${escapeHtml(title)}</h3>
        </div>
        <div class="alert-content">
          ${formatMessage(message)}
        </div>
        <div class="alert-actions">
          <button type="button" class="btn-alert-cancel">${escapeHtml(cancelText)}</button>
          <button type="button" class="btn-alert-confirm ${confirmClass}">${escapeHtml(confirmText)}</button>
        </div>
      </div>
    `;

    const resolveAndRemove = (value) => {
      modal.remove();
      document.removeEventListener("keydown", handleEsc);
      resolve(value);
    };

    modal.querySelector(".btn-alert-cancel").addEventListener("click", () => resolveAndRemove(false));
    modal.querySelector(".btn-alert-confirm").addEventListener("click", () => resolveAndRemove(true));

    modalContainer.appendChild(modal);

    setTimeout(() => modal.classList.add("show"), 10);

    modal.addEventListener("click", (e) => {
      if (e.target === modal) resolveAndRemove(false);
    });

    const handleEsc = (e) => {
      if (e.key === "Escape") {
        resolveAndRemove(false);
      }
    };
    document.addEventListener("keydown", handleEsc);
  });
}

// Export default để có thể dùng như alert() cũ
export default showAlert;
