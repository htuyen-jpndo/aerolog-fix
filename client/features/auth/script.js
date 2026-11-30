// Luôn dùng window.API_URL từ config.js
const getApiUrl = () => window.API_URL || "";

// TOAST UI
function showToast(message, type = "success") {
    const container = document.getElementById("toast-container");

    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.innerText = message;

    container.appendChild(toast);

    setTimeout(() => {
        toast.remove();
    }, 4000);
}



function getLoginRedirectFromUrl() {
    try {
        const r = new URLSearchParams(window.location.search).get("redirect");
        if (r && r.startsWith("/") && !r.startsWith("//")) return r;
    } catch (_) {}
    return null;
}

// LOGIN
async function login() {
    const email = document.getElementById("loginEmail").value;
    const password = document.getElementById("loginPassword").value;

    if (!email || !password) {
        showToast("全ての項目を入力してください。", "error");
        return;
    }

    const redirectTo = getLoginRedirectFromUrl();
    sessionStorage.setItem(
        "pendingAuth",
        JSON.stringify({
            type: "login",
            email,
            password,
            createdAt: Date.now(),
            ...(redirectTo ? { redirectTo } : {}),
        })
    );
    window.location.href = "/loading";
}



// SIGNUP
async function signup() {
    const name = document.getElementById("signupName").value;
    const email = document.getElementById("signupEmail").value;
    const password = document.getElementById("signupPassword").value;

    if (!name || !email || !password) {
        showToast("全ての項目を入力してください。", "error");
        return;
    }

    const res = await fetch(`${getApiUrl()}/api/users/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password })
    });

    const data = await res.json();

    if (!res.ok) {
        showToast(data.error || "登録失敗", "error");
        return;
    }

    showToast("登録成功！", "success");
    // setTimeout(() => window.location.href = "login.html", 1200);
    setTimeout(() => window.location.href = "/login", 700);
}



// FORGOT PASSWORD
// async function forgotPassword() {
//     const email = document.getElementById("forgotEmail").value;

//     if (!email) {
//         showToast("メールアドレスを入力してください。", "error");
//         return;
//     }

//     const res = await fetch(`${API_URL}/forgot-password`, {
//         method: "POST",
//         headers: { "Content-Type": "application/json" },
//         body: JSON.stringify({ email })
//     });

//     const data = await res.json();

//     if (!res.ok) {
//         showToast(data.error || "エラーが発生しました", "error");
//         return;
//     }

//     showToast("認証コードをメールに送信しました！", "success");

//     // setTimeout(() => window.location.href = "reset.html", 1500);
//     setTimeout(() => window.location.href = "/reset", 1500);
// }
async function forgotPassword() {
  console.log(">>> clicked forgotPassword");

  const emailInput = document.getElementById("forgotEmail"); // ĐÚNG id với HTML

  if (!emailInput) {
    console.error("Không tìm thấy input #forgotEmail");
    showToast("Không tìm thấy ô nhập email (check lại id trong HTML).", "error");
    return;
  }

  const email = emailInput.value.trim();

  if (!email) {
    showToast("Vui lòng nhập email", "error");
    return;
  }

  try {
    const res = await fetch(`${getApiUrl()}/api/users/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });

    const data = await res.json().catch(() => ({}));
    console.log("Forgot response:", res.status, data);

    if (!res.ok) {
      showToast(data.error || `Server error (${res.status})`, "error");
      return;
    }

    showToast(data.message || "認証コードをメールに送信しました！", "success");
    // Chuyển ngay (0s) sang màn hình nhập mã từ mail
    const params = new URLSearchParams({ email });
    window.location.href = `/reset-code?${params.toString()}`;
  } catch (err) {
    console.error("Network error:", err);
    showToast("Không kết nối được tới server", "error");
  }
}





// RESET CODE (màn hình nhập mã từ mail) → chuyển sang màn hình đổi mật khẩu
async function goToResetPassword() {
    const emailInput = document.getElementById("resetCodeEmail");
    const codeInput = document.getElementById("resetCodeInput");
    if (!emailInput || !codeInput) return;
    const email = emailInput.value.trim();
    const code = codeInput.value.trim();
    if (!email) {
        showToast("メールアドレスがありません。", "error");
        return;
    }
    if (!code || code.length !== 6) {
        showToast("認証コード（6桁）を入力してください。", "error");
        return;
    }
    try {
        const res = await fetch(`${getApiUrl()}/api/users/verify-reset-code`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, code })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(data.error || "認証コードが正しくありません。", "error");
            return;
        }
        sessionStorage.setItem("resetPending", JSON.stringify({ email, code }));
        window.location.href = "/reset";
    } catch (err) {
        console.error("Verify code error:", err);
        showToast("サーバーに接続できません。", "error");
    }
}

// RESEND RESET CODE (limit 1 minute)
let resendCooldownTimer = null;
let resendCooldownRemaining = 0;

function updateResendButtonState() {
    const btn = document.getElementById("resendCodeBtn");
    if (!btn) return;
    if (resendCooldownRemaining > 0) {
        btn.setAttribute("aria-disabled", "true");
        btn.style.pointerEvents = "none";
        btn.style.opacity = "0.6";
        btn.textContent = `コードを再送 (${resendCooldownRemaining}s)`;
    } else {
        btn.setAttribute("aria-disabled", "false");
        btn.style.pointerEvents = "auto";
        btn.style.opacity = "1";
        btn.textContent = "コードを再送";
    }
}

function startResendCooldown(seconds = 60) {
    resendCooldownRemaining = seconds;
    updateResendButtonState();
    if (resendCooldownTimer) clearInterval(resendCooldownTimer);
    resendCooldownTimer = setInterval(() => {
        resendCooldownRemaining -= 1;
        updateResendButtonState();
        if (resendCooldownRemaining <= 0) {
            clearInterval(resendCooldownTimer);
            resendCooldownTimer = null;
        }
    }, 1000);
}

async function resendResetCode() {
    const emailInput = document.getElementById("resetCodeEmail");
    if (!emailInput) return;
    const email = emailInput.value.trim();
    if (!email) {
        showToast("メールアドレスがありません。", "error");
        return;
    }
    if (resendCooldownRemaining > 0) {
        showToast("しばらくお待ちください。", "error");
        return;
    }

    try {
        // const res = await fetch(`${API_URL}/forgot-password`, {
        const res = await fetch(`${getApiUrl()}/api/users/forgot-password`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(data.error || "再送に失敗しました。", "error");
            return;
        }
        showToast(data.message || "認証コードを再送しました！", "success");
        startResendCooldown(60);
    } catch (err) {
        console.error("Resend code error:", err);
        showToast("サーバーに接続できません。", "error");
    }
}

// RESET PASSWORD
async function submitReset() {
    const emailInput = document.getElementById("resetEmail");
    const codeInput = document.getElementById("resetCode");
    const newPasswordInput = document.getElementById("resetNewPass");

    const pending = sessionStorage.getItem("resetPending");
    let pendingEmail = "";
    let pendingCode = "";
    if (pending) {
        try {
            const parsed = JSON.parse(pending);
            pendingEmail = parsed.email || "";
            pendingCode = parsed.code || "";
        } catch (_) {}
    }

    const email = (emailInput?.value || pendingEmail || "").trim();
    const code = (codeInput?.value || pendingCode || "").trim();
    const newPassword = (newPasswordInput?.value || "").trim();

    if (!email || !code || !newPassword) {
        showToast("全ての項目を入力してください。", "error");
        return;
    }

    // const res = await fetch(`${API_URL}/reset-password`, {
    const res = await fetch(`${getApiUrl()}/api/users/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code, newPassword })
    });

    const data = await res.json();

    if (!res.ok) {
        showToast(data.error || "パスワード変更失敗", "error");
        return;
    }

    sessionStorage.removeItem("resetPending");
    showToast("パスワードを更新しました！", "success");
    setTimeout(() => window.location.href = "/login", 700);
}

// PASSWORD VISIBILITY TOGGLE (login)
document.addEventListener("DOMContentLoaded", () => {
    const authError = sessionStorage.getItem("authError");
    if (authError) {
        sessionStorage.removeItem("authError");
        showToast(authError, "error");
    }

    // Trang reset-code: điền email từ URL
    const resetCodeEmailInput = document.getElementById("resetCodeEmail");
    if (resetCodeEmailInput) {
        const params = new URLSearchParams(window.location.search);
        const emailFromUrl = params.get("email");
        if (emailFromUrl) resetCodeEmailInput.value = emailFromUrl;
        updateResendButtonState();
    }

    // Trang reset: điền từ URL hoặc từ sessionStorage (sau bước nhập mã)
    const resetEmailInput = document.getElementById("resetEmail");
    const resetCodeInput = document.getElementById("resetCode");
    if (resetEmailInput || resetCodeInput) {
        const pending = sessionStorage.getItem("resetPending");
        if (pending) {
            try {
                const { email, code } = JSON.parse(pending);
                if (resetEmailInput && email) resetEmailInput.value = email;
                if (resetCodeInput && code) {
                    resetCodeInput.value = code;
                    resetCodeInput.readOnly = true;
                    const codeLabel = resetCodeInput.closest(".container")?.querySelector('label[for="resetCode"]') || resetCodeInput.previousElementSibling;
                    if (codeLabel?.tagName === "LABEL") codeLabel.textContent = "認証コード（入力済み）";
                }
            } catch (_) {}
        } else {
            const params = new URLSearchParams(window.location.search);
            const emailFromUrl = params.get("email");
            if (resetEmailInput && emailFromUrl) resetEmailInput.value = emailFromUrl;
        }
    }

    const toggles = document.querySelectorAll("button[data-toggle-password]");
    if (!toggles.length) return;

    toggles.forEach((btn) => {
        const selector = btn.getAttribute("data-toggle-password");
        if (!selector) return;
        const input = document.querySelector(selector);
        if (!(input instanceof HTMLInputElement)) return;

        btn.addEventListener("click", () => {
            const isPassword = input.type === "password";
            input.type = isPassword ? "text" : "password";

            const icon = btn.querySelector("i");
            if (icon) {
                icon.classList.toggle("ri-eye-line", !isPassword);
                icon.classList.toggle("ri-eye-off-line", isPassword);
            }

            btn.setAttribute("aria-label", isPassword ? "パスワードを非表示" : "パスワードを表示");
        });
    });
});
