import { showToast } from "../shared/toast.js";
import { showAlert, showConfirm } from "../shared/alertModal.js";

// API_URL từ config.js (load trước admin.js)
const API_URL = typeof window !== "undefined" ? (window.API_URL || "") : "";

// Get token from localStorage
function getToken() {
  try {
    return localStorage.getItem("token");
  } catch {
    return null;
  }
}

// Get user ID from token
function getUserIdFromToken(token) {
  try {
    const parts = String(token).split(".");
    if (parts.length < 2) return null;
    const payloadJson = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
    const payload = JSON.parse(payloadJson);
    return payload?.userId ?? payload?.id ?? payload?._id ?? payload?.sub ?? null;
  } catch {
    return null;
  }
}

// Check if user is admin (you may need to adjust this based on your backend)
async function checkAdminAccess() {
  const token = getToken();
  if (!token) {
    window.location.href = "/login";
    return false;
  }
  
  // Import admin utils
  const { isAdmin } = await import("/features/shared/adminUtils.js");
  const adminStatus = await isAdmin();
  
  if (!adminStatus) {
    showToast("管理者権限が必要です", "error");
    setTimeout(() => {
      window.location.href = "/home";
    }, 1500);
    return false;
  }
  
  return true;
}


/** admin タブ ↔ URL hash（例: #user, #payments） */
const ADMIN_TAB_HASH_ALIASES = {
  user: "users",
  users: "users",
  flight: "flights",
  flights: "flights",
  maintenance: "maintenance",
  maintain: "maintenance",
  payment: "payments",
  payments: "payments",
  contract: "payments",
  cancellation: "paymentCancellations",
  cancellations: "paymentCancellations",
  paymentcancellations: "paymentCancellations",
  "payment-cancellations": "paymentCancellations",
  notifications: "systemNotifications",
  notification: "systemNotifications",
  systemnotifications: "systemNotifications",
  "system-notifications": "systemNotifications",
  alerts: "systemNotifications",
};

const ADMIN_TAB_TO_HASH = {
  users: "user",
  flights: "flights",
  maintenance: "maintenance",
  payments: "payments",
  paymentCancellations: "cancellation",
  systemNotifications: "notifications",
};

const ADMIN_TAB_IDS = [
  "users",
  "flights",
  "maintenance",
  "payments",
  "paymentCancellations",
  "systemNotifications",
];

function resolveAdminTabFromHash(rawHash) {
  const key = String(rawHash || "")
    .replace(/^#/, "")
    .trim()
    .toLowerCase();
  if (!key) return null;
  if (ADMIN_TAB_HASH_ALIASES[key]) return ADMIN_TAB_HASH_ALIASES[key];
  if (ADMIN_TAB_IDS.includes(key)) return key;
  return null;
}

function syncAdminTabHash(tabName, replace = true) {
  const hash = ADMIN_TAB_TO_HASH[tabName] || tabName;
  const next = `${location.pathname}${location.search}#${hash}`;
  if (replace) history.replaceState(null, "", next);
  else history.pushState(null, "", next);
}

function switchTabFromLocationHash() {
  const tabName = resolveAdminTabFromHash(location.hash) || "users";
  switchTab(tabName, { skipHash: true });
}

// Tab switching（URL hash と同期: /admin#user など）
window.switchTab = function (tabName, options) {
  const opts = options && typeof options === "object" ? options : {};
  if (!ADMIN_TAB_IDS.includes(tabName)) return;

  adminActiveTab = tabName;

  document.querySelectorAll(".admin-tabs .tab-btn").forEach((btn) => {
    const on = btn.dataset.tab === tabName;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  });

  document.querySelectorAll(".tab-content").forEach((content) => {
    content.classList.remove("active");
  });
  document.getElementById(`${tabName}Tab`)?.classList.add("active");

  if (!opts.skipHash) syncAdminTabHash(tabName);

  switch (tabName) {
    case "users":
      loadUsers();
      break;
    case "flights":
      loadFlights();
      break;
    case "maintenance":
      loadMaintenance();
      break;
    case "payments":
      loadPaymentsDetailTab();
      if (userPaymentsHydrateState === "done" && allUsers.length) {
        refreshAllUserPaymentSummariesQuiet();
      }
      break;
    case "paymentCancellations":
      loadPaymentCancellations();
      break;
    case "systemNotifications":
      loadSystemNotifications();
      break;
  }
};

// ============================================================
// USERS MANAGEMENT
// ============================================================

let allUsers = [];

/** @type {string | null} */
let userPaymentModalUserId = null;

/** @type {Map<string, { planLabel: string | null, periodEndAt: string | null, status: string | null, paymentMethod?: string | null, hasOrder?: boolean, autoRenew: boolean | null, planType?: string | null, accountType?: string | null, publishStatus?: string | null, temporaryLocked?: boolean | null, error?: boolean }>} */
const userPaymentSummaryById = new Map();

/** @type {Map<string, Record<string, unknown>[]>} ユーザーごとの全 payment-order（一覧は契約ごとに1行） */
const userPaymentOrdersById = new Map();

/** 決済・契約タブで行インライン編集中のユーザーID */
let paymentDetailEditingUserId = null;

/** 一覧下に新規契約ドラフト行を表示（ユーザーは「名前」列のセレクトで選ぶ） */
let paymentsManualNewContractDraftActive = false;
/** 行内ユーザー選択の保持（再描画・メール表示用） */
let paymentsManualNewContractUserId = null;

/** 登録直後の契約行を一覧先頭に出す（order の dedupe key） */
let paymentsHighlightCreatedOrderKey = null;
/** @type {string | null} */
let paymentsHighlightCreatedUserId = null;

/**
 * 手動新規契約の既定値
 * @returns {{ planType: string, accountType: string, status: string, paymentMethod: string, autoRenew: boolean, periodEndAt: string }}
 */
function buildDefaultNewContractPaymentFields() {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return {
    planType: "monthly",
    accountType: "personal",
    status: "paid",
    paymentMethod: "FREE",
    autoRenew: false,
    periodEndAt: d.toISOString(),
  };
}

/** 'idle' | 'loading' | 'done' | 'error' */
let userPaymentsHydrateState = "idle";
let adminActiveTab = "users";
/** @type {ReturnType<typeof setInterval> | null} */
let userPaymentUiRefreshTimer = null;
/** @type {ReturnType<typeof setInterval> | null} */
let userPaymentDataRefreshTimer = null;
let userPaymentDataRefreshInFlight = false;
const USER_PAYMENT_UI_REFRESH_MS = 60_000;
const USER_PAYMENT_DATA_REFRESH_MS = 180_000;
let paymentsDetailMethodFilter = "";
const PAYMENTS_DETAIL_TABLE_COLSPAN = 10;
/** @type {Set<string>} */
const paymentMethodOptionsSet = new Set();
/** @type {Record<string, unknown>[]} */
let paymentCancellationLogs = [];
const AUTO_CREATE_ALLOWED_METHODS = new Set(["FREE", "BANK_TRANSFER"]);
const ADMIN_USER_PUBLISH_STATUS_STORAGE_KEY = "admin-user-publish-status-map";

function randomAlphaNumeric(length = 8) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function generateAdminPassword(length = 12) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function resetAutoCreateUserForm() {
  const name = document.getElementById("autoCreateUserName");
  const email = document.getElementById("autoCreateUserEmail");
  const password = document.getElementById("autoCreateUserPassword");
  const paymentMethod = document.getElementById("autoCreateUserPaymentMethod");
  const accountType = document.getElementById("autoCreateUserAccountType");
  const planType = document.getElementById("autoCreateUserPlanType");
  const periodEndAt = document.getElementById("autoCreateUserPeriodEndAt");
  if (name) name.value = "";
  if (email) email.value = "";
  if (password) password.value = "";
  if (paymentMethod) paymentMethod.value = "FREE";
  if (accountType) accountType.value = "";
  if (planType) planType.value = "";
  if (periodEndAt) periodEndAt.value = "";
}

function parseIsoTime(iso) {
  if (!iso) return 0;
  const t = Date.parse(String(iso));
  return Number.isFinite(t) ? t : 0;
}

function isoToLocalDatetimeValue(iso) {
  if (!iso) return "";
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function localDatetimeValueToIso(localValue) {
  const raw = String(localValue ?? "").trim();
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function readAdminUserPublishStatusMap() {
  try {
    const raw = localStorage.getItem(ADMIN_USER_PUBLISH_STATUS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeAdminUserPublishStatusMap(map) {
  try {
    localStorage.setItem(ADMIN_USER_PUBLISH_STATUS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage errors and keep the admin page usable.
  }
}

function normalizeAdminUserPublishStatus(value) {
  if (typeof value === "boolean") return value ? "published" : "stopped";
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const s = raw.toLowerCase();
  if (s === "published" || s === "publish" || s === "public" || s === "active" || s.includes("公開")) {
    return "published";
  }
  if (
    s === "stopped" ||
    s === "stop" ||
    s === "paused" ||
    s === "inactive" ||
    s === "locked" ||
    s === "disabled" ||
    s === "suspended" ||
    s.includes("停止")
  ) {
    return "stopped";
  }
  return "";
}

function getStoredAdminUserPublishStatus(userId) {
  const map = readAdminUserPublishStatusMap();
  return normalizeAdminUserPublishStatus(map[String(userId)]);
}

function setStoredAdminUserPublishStatus(userId, status) {
  const sid = String(userId);
  const normalized = normalizeAdminUserPublishStatus(status);
  const map = readAdminUserPublishStatusMap();
  if (!normalized || normalized === "published") delete map[sid];
  else map[sid] = normalized;
  writeAdminUserPublishStatusMap(map);
}

function resolveAdminUserPublishStatus(userId, summary, user) {
  const fromUser = normalizeAdminUserPublishStatus(
    user?.status ?? user?.accountStatus ?? user?.userStatus
  );
  if (fromUser) return fromUser;
  const directStatus = normalizeAdminUserPublishStatus(
    summary?.publishStatus ??
      summary?.accountPublishStatus ??
      summary?.visibilityStatus ??
      summary?.publicationStatus
  );
  if (directStatus) return directStatus;
  if (summary?.temporaryLocked === true) return "stopped";
  if (summary?.temporaryLocked === false) return "published";
  const storedStatus = getStoredAdminUserPublishStatus(userId);
  return storedStatus || "published";
}

function formatAdminUserPublishStatusJa(status) {
  return normalizeAdminUserPublishStatus(status) === "stopped" ? "停止中" : "公開中";
}

/**
 * 登録プラン表示（profile の planLabelFromOrder と同系）
 * @param {Record<string, unknown>} order
 * @returns {string | null}
 */
function planLabelFromOrderAdmin(order) {
  if (!order) return null;
  const subscriptionPlanRaw = order.subscriptionPlan ?? order.subscription_plan;
  if (typeof subscriptionPlanRaw === "string" && subscriptionPlanRaw.trim()) {
    const sp = subscriptionPlanRaw.trim();
    const map = {
      personal_monthly: "個人プラン（月額）",
      personal_yearly: "個人プラン（年額）",
      company_monthly: "法人プラン（月額）",
      company_yearly: "法人プラン（年額）",
      monthly: "月額プラン",
      yearly: "年額プラン",
    };
    return map[sp] || sp;
  }
  if (typeof order.planName === "string" && order.planName.trim()) return order.planName.trim();
  const dj = order.displayJa;
  if (dj && typeof dj === "object" && typeof dj.plan === "string" && dj.plan.trim()) {
    return dj.plan.trim();
  }
  if (typeof dj === "string" && dj.trim()) return dj.trim();
  if (dj && typeof dj === "object") {
    const plan = dj.plan != null ? String(dj.plan) : "";
    const period = dj.period != null ? String(dj.period) : "";
    const s = `${plan} ${period}`.trim();
    if (s) return s;
  }
  const ptRaw = order.planType ?? order.plan_type;
  const atRaw = order.accountType ?? order.account_type;
  const pt = String(ptRaw || "").toLowerCase();
  const at = String(atRaw || "").toLowerCase();
  const planTypeLabel =
    pt === "monthly" ? "月額" : pt === "yearly" ? "年額" : ptRaw ? String(ptRaw) : "—";
  const accountLabel =
    at === "personal" ? "個人" : at === "company" ? "法人" : atRaw ? String(atRaw) : "—";
  const amt = order.expectedAmount ?? order.am ?? order.expected_amount;
  const n = Number(amt);
  const yen = Number.isFinite(n) && n > 0 ? `${n.toLocaleString("ja-JP")}円` : "—";
  return `${accountLabel}プラン（${planTypeLabel}） / ${yen}`;
}

/**
 * summary 表示用: planLabel が空でも account/planType から読みやすく補完する
 * @param {string | null | undefined} planType
 * @param {string | null | undefined} accountType
 * @returns {string | null}
 */
function fallbackPlanLabelFromTypes(planType, accountType) {
  const pt = String(planType ?? "").trim().toLowerCase();
  const at = String(accountType ?? "").trim().toLowerCase();
  const planTypeLabel = pt === "monthly" ? "月額" : pt === "yearly" ? "年額" : "";
  const accountLabel = at === "personal" ? "個人" : at === "company" ? "法人" : "";
  if (accountLabel && planTypeLabel) return `${accountLabel}プラン（${planTypeLabel}）`;
  if (accountLabel) return `${accountLabel}プラン`;
  if (planTypeLabel) return `${planTypeLabel}プラン`;
  return null;
}

/**
 * FE の選択値を BE 互換の payment フィールドへ補完
 * @param {Record<string, unknown>} payload
 * @param {string} planTypeRaw
 * @param {string} accountTypeRaw
 */
function enrichPaymentPayloadForBackend(payload, planTypeRaw, accountTypeRaw) {
  const pt = String(planTypeRaw || "").toLowerCase().trim();
  const at = String(accountTypeRaw || "").toLowerCase().trim();
  if (!pt && !at) return;

  const normalizedPlanType = pt === "monthly" || pt === "yearly" ? pt : "";
  const normalizedAccountType = at === "personal" || at === "company" ? at : "";
  if (!payload.planType && normalizedPlanType) payload.planType = normalizedPlanType;
  if (!payload.accountType && normalizedAccountType) payload.accountType = normalizedAccountType;

  if (normalizedPlanType && normalizedAccountType) {
    const sp = `${normalizedAccountType}_${normalizedPlanType}`;
    payload.subscriptionPlan = sp;
    payload.subscription_plan = sp;
  } else if (normalizedPlanType) {
    payload.subscriptionPlan = normalizedPlanType;
    payload.subscription_plan = normalizedPlanType;
  }
}

/** select の value 属性用 */
function escapeHtmlAttr(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;");
}

let paymentsDetailTableEventsBound = false;

function bindPaymentsDetailTableEvents() {
  const tbody = document.getElementById("paymentsDetailTableBody");
  if (!tbody || paymentsDetailTableEventsBound) return;
  paymentsDetailTableEventsBound = true;
  tbody.addEventListener("change", (e) => {
    const t = e.target;
    if (t && t.id === "payNewContractUserSelect") {
      paymentsNewContractDraftUserChanged();
    }
  });
}

function focusPaymentsNewContractUserSelect() {
  requestAnimationFrame(() => {
    document.getElementById("payNewContractUserSelect")?.focus();
  });
}

const EMPTY_PLAN_LABEL_SENTINEL = "—プラン（—） / —";
const EMPTY_PLAN_LABEL_SHORT = "—プラン（—）";

/** 一覧表示用: 「… / 2,980円」など金額部分を除く */
function stripPriceFromPlanLabel(str) {
  if (!str || typeof str !== "string") return "";
  return str
    .replace(/\s*\/\s*[\d,]+円\s*$/u, "")
    .replace(/\s*\/\s*—\s*$/u, "")
    .trim();
}

/**
 * プラン未登録・プレースホルダーだけのときは「なし」と同等
 * @param {string} stripped stripPriceFromPlanLabel 後など
 */
function isMeaninglessPlanLabelForList(stripped) {
  if (stripped == null || typeof stripped !== "string") return true;
  const s = stripped.trim();
  if (s === "" || s === "—" || s === EMPTY_PLAN_LABEL_SHORT) return true;
  // 「—」だけのプラン名・記号のみ
  if (/^[—ー・\s（）]+$/.test(s)) return true;
  // 口座種別なしで組み立てた —プラン（月額/年額/—）
  if (/^—プラン（/.test(s)) return true;
  // 月額/年額が取れない: 個人プラン（—） / 法人プラン（—）
  if (/プラン（[—ー]\s*）/.test(s)) return true;
  // API が plan 名にダッシュだけ返す
  if (/^[—ー\s-]+$/.test(s)) return true;
  return false;
}

/**
 * 一覧の「登録プラン」文字列は「支払いが実際に成立した」注文だけから作る。
 * API が profile 既定の planType だけ返す・pending だけ返す場合はプラン名を出さない（なし）。
 * @param {Record<string, unknown>} order
 */
function hasDisplayablePaidPlan(order) {
  if (!order || typeof order !== "object") return false;
  const st = String(order.status ?? "").toLowerCase().trim();
  if (st === "paid" || st === "active" || st === "completed" || st === "succeeded") return true;
  if (order.paidAt) {
    const t = Date.parse(String(order.paidAt));
    if (Number.isFinite(t)) return true;
  }
  if (String(order._slot || "") === "subscription") {
    if (order.active === true || order.isActive === true) return true;
    const subSt = String(order.status ?? "").toLowerCase();
    if (subSt === "active" || subSt === "trialing" || subSt === "paid") return true;
  }
  return false;
}

function isDateOnlyPeriodEnd(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || "").trim());
}

/** profile.js / guideSubscriptionAccess と同系（admin は currentPeriodEnd / endsAt も参照） */
function resolveOrderPeriodEndDateAdmin(order) {
  if (!order || typeof order !== "object") return null;
  const raw =
    order.periodEndAt ??
    order.period_end_at ??
    order.currentPeriodEnd ??
    order.endsAt ??
    order.periodEnd;
  if (raw == null || String(raw).trim() === "") return null;
  const s = String(raw).trim();
  if (!isDateOnlyPeriodEnd(s)) {
    const norm = s.includes(" ") ? s.replace(" ", "T") : s;
    const d = new Date(norm);
    if (Number.isNaN(d.getTime()) || d.getTime() <= 0) return null;
    return d;
  }
  const paidAt = order.paidAt ? String(order.paidAt) : "";
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d0 = Number(s.slice(8, 10));
  if (!paidAt) {
    return new Date(y, m - 1, d0, 23, 59, 59, 999);
  }
  const paidNorm = paidAt.includes(" ") ? paidAt.replace(" ", "T") : paidAt;
  const paidDate = new Date(paidNorm);
  if (Number.isNaN(paidDate.getTime())) {
    return new Date(y, m - 1, d0, 23, 59, 59, 999);
  }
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

function orderPeriodEndTimeMs(order) {
  const d = resolveOrderPeriodEndDateAdmin(order);
  if (!d) return null;
  const t = d.getTime();
  return Number.isFinite(t) && t > 0 ? t : null;
}

/** 最新 paid が契約期間内か（periodEndAt 未設定の場合は有効とみなす） */
function isPaidOrderWithinPeriod(order) {
  if (!hasDisplayablePaidPlan(order)) return false;
  const st = String(order.status ?? "").toLowerCase().trim();
  if (st === "expired" || st === "cancelled" || st === "canceled" || st === "failed") return false;
  const endMs = orderPeriodEndTimeMs(order);
  if (endMs == null) return true;
  return endMs > Date.now();
}

/**
 * ユーザー一覧「決済」列: 最新 paid が期間内のときだけプラン名（描画時に再評価）
 * @param {Record<string, unknown>[] | undefined} orders
 * @returns {string | null}
 */
function planLabelFromOrdersForUserList(orders) {
  const latestPaid = pickLatestPaidOrder(orders || []);
  if (!latestPaid || !isPaidOrderWithinPeriod(latestPaid)) return null;
  const rawLabel = planLabelFromOrderAdmin(latestPaid);
  if (!rawLabel || !rawLabel.trim() || rawLabel.trim() === EMPTY_PLAN_LABEL_SENTINEL) return null;
  const stripped = stripPriceFromPlanLabel(rawLabel.trim()) || rawLabel.trim();
  if (!stripped || isMeaninglessPlanLabelForList(stripped)) return null;
  return stripped;
}

/** 支払確定済みの注文から最新を選択（プラン表示用） */
function pickLatestPaidOrder(orders) {
  if (!orders?.length) return null;
  const paid = orders.filter(hasDisplayablePaidPlan);
  if (!paid.length) return null;
  const scored = paid.map((o) => ({
    o,
    t: Math.max(
      parseIsoTime(o.paidAt),
      parseIsoTime(o.periodStartAt),
      parseIsoTime(o.createdAt)
    ),
  }));
  scored.sort((a, b) => b.t - a.t);
  return scored[0]?.o ?? null;
}

/**
 * 優先: latestPaid → legacy payment → subscription → latestPending → 時系列
 * @param {Record<string, unknown>[]} orders
 */
function pickLatestRegisteredPlanOrder(orders) {
  if (!orders?.length) return null;
  const paid = orders.find((o) => o._slot === "latestPaid");
  if (paid) return paid;
  const legacy = orders.find((o) => o._slot === "legacyPayment");
  if (legacy) return legacy;
  const sub = orders.find((o) => o._slot === "subscription");
  if (sub) return sub;
  const pending = orders.find((o) => o._slot === "latestPending");
  if (pending) return pending;
  const scored = orders.map((o) => {
    const t = Math.max(
      parseIsoTime(o.paidAt),
      parseIsoTime(o.periodStartAt),
      parseIsoTime(o.createdAt)
    );
    return { o, t };
  });
  scored.sort((a, b) => b.t - a.t);
  return scored[0]?.o ?? null;
}

function paymentOrderSortTime(order) {
  if (!order || typeof order !== "object") return 0;
  return Math.max(
    parseIsoTime(order.paidAt),
    parseIsoTime(order.periodStartAt),
    parseIsoTime(order.createdAt),
    parseIsoTime(order.periodEndAt)
  );
}

function paymentOrderDedupeKey(order) {
  if (!order || typeof order !== "object") return "";
  const id = order.id ?? order._id ?? order.orderCod ?? order.cod;
  if (id != null && String(id).trim()) return `id:${String(id).trim()}`;
  const pe = order.periodEndAt ?? order.currentPeriodEnd ?? order.endsAt;
  const slot = order._slot ?? "";
  return `x:${slot}:${String(pe ?? "")}:${String(order.status ?? "")}`;
}

function dedupePaymentOrders(orders) {
  const seen = new Set();
  /** @type {Record<string, unknown>[]} */
  const out = [];
  for (const o of orders || []) {
    if (!o || typeof o !== "object") continue;
    const key = paymentOrderDedupeKey(o);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(o);
  }
  return out;
}

function getSortedPaymentOrdersForUser(sid) {
  const orders = userPaymentOrdersById.get(sid) || [];
  return [...orders].sort((a, b) => paymentOrderSortTime(b) - paymentOrderSortTime(a));
}

function orderMatchesPaymentsMethodFilter(order) {
  if (!paymentsDetailMethodFilter) return true;
  return normalizePaymentMethod(extractPaymentMethod(order)) === paymentsDetailMethodFilter;
}

function userHasMatchingPaymentMethodForList(sid) {
  if (!paymentsDetailMethodFilter) return true;
  const orders = userPaymentOrdersById.get(sid) || [];
  if (orders.some(orderMatchesPaymentsMethodFilter)) return true;
  const sum = userPaymentSummaryById.get(sid);
  const method = normalizePaymentMethod(sum?.paymentMethod);
  const methodForFilter = method || (sum?.hasOrder ? "CREDIT_CARD" : "");
  return methodForFilter === paymentsDetailMethodFilter;
}

/**
 * @param {Record<string, unknown> | null | undefined} order
 * @returns {string}
 */
function extractOrderCod(order) {
  if (!order || typeof order !== "object") return "—";
  const c = order.cod ?? order.orderCod;
  return c != null && String(c).trim() !== "" ? String(c).trim() : "—";
}

/** @param {Record<string, unknown> | null | undefined} order */
function extractPaymentOrderId(order) {
  if (!order || typeof order !== "object") return "";
  return String(
    order.paymentOrderId ?? order.orderId ?? order.id ?? order._id ?? ""
  ).trim();
}

/** @param {Record<string, unknown> | null | undefined} order */
function canGatewayRefundPaymentOrder(order) {
  if (!order || typeof order !== "object") return false;
  if (!extractPaymentOrderId(order)) return false;
  const status = String(order.status ?? "").toLowerCase().trim();
  if (status !== "paid") return false;
  return normalizePaymentMethod(extractPaymentMethod(order)) === "CREDIT_CARD";
}

function escapeForJsSingleQuotedAttr(value) {
  return String(value).replace(/'/g, "&#39;");
}

/** @param {string} sid @param {Record<string, unknown> | null | undefined} order */
function buildGatewayRefundButtonHtml(sid, order) {
  if (!canGatewayRefundPaymentOrder(order)) return "";
  const orderId = extractPaymentOrderId(order);
  const sidEsc = escapeForJsSingleQuotedAttr(sid);
  const oidEsc = escapeForJsSingleQuotedAttr(orderId);
  return `<button type="button" class="btn btn-sm btn-warning payments-gateway-refund-btn" data-payment-user-id="${escapeHtmlAttr(sid)}" data-payment-order-id="${escapeHtmlAttr(orderId)}" onclick="gatewayRefundPaymentOrder('${sidEsc}','${oidEsc}')"><i class="ri-refund-2-line"></i> 返金</button>`;
}

/**
 * @param {Record<string, unknown> | null} order
 */
function paymentDetailDisplayFieldsFromOrder(order) {
  if (!order) {
    return {
      codText: "—",
      planText: "なし",
      statusText: "—",
      endText: "—",
      renewText: "—",
      paymentMethodText: "—",
      stNorm: "",
      ptRaw: "",
      atRaw: "",
      pmRaw: "",
      arRaw: "",
      peRaw: "",
    };
  }
  const rawLabel = planLabelFromOrderAdmin(order);
  let planText = "なし";
  if (rawLabel && rawLabel.trim() && rawLabel.trim() !== EMPTY_PLAN_LABEL_SENTINEL) {
    const stripped = stripPriceFromPlanLabel(rawLabel.trim()) || rawLabel.trim();
    if (stripped && !isMeaninglessPlanLabelForList(stripped)) planText = stripped;
  } else {
    planText = fallbackPlanLabelFromTypes(order.planType, order.accountType) || "なし";
  }
  const pe = order.periodEndAt ?? order.currentPeriodEnd ?? order.endsAt;
  const statusText = formatPaymentStatusJa(order.status);
  const endText = formatDateJa(pe ? String(pe) : null);
  const pmRaw = normalizePaymentMethod(extractPaymentMethod(order));
  const paymentMethodText = getPaymentMethodForDisplay(pmRaw, true);
  let renewText = "—";
  if (order.autoRenew === true) renewText = "はい";
  else if (order.autoRenew === false) renewText = "いいえ";
  const stNorm = String(order.status ?? "").toLowerCase().trim();
  const ptRaw = String(order.planType ?? order.plan_type ?? "").trim();
  const atRaw = String(order.accountType ?? order.account_type ?? "").trim();
  const arRaw = order.autoRenew === true ? "true" : order.autoRenew === false ? "false" : "";
  const peRaw = pe ? String(pe) : "";
  return {
    codText: extractOrderCod(order),
    planText,
    statusText,
    endText,
    renewText,
    paymentMethodText,
    stNorm,
    ptRaw,
    atRaw,
    pmRaw,
    arRaw,
    peRaw,
  };
}

/**
 * @returns {{ user: Record<string, unknown>, order: Record<string, unknown> | null, isPrimary: boolean, isHistory: boolean, isJustCreated: boolean }[]}
 */
function buildPaymentsDetailDisplayRows() {
  /** @type {{ user: Record<string, unknown>, order: Record<string, unknown> | null, isPrimary: boolean, isHistory: boolean, isJustCreated: boolean }[]} */
  const rows = [];
  for (const user of getPaymentsDetailFilteredUsers()) {
    const sid = String(user.id || user._id || "");
    if (!sid || sid === "-") continue;
    const isAdminAccount = (user.role || "user") === "admin";
    if (isAdminAccount) {
      rows.push({ user, order: null, isPrimary: true, isHistory: false, isJustCreated: false });
      continue;
    }
    let orders = getSortedPaymentOrdersForUser(sid);
    if (paymentsDetailMethodFilter) {
      orders = orders.filter(orderMatchesPaymentsMethodFilter);
    }
    if (!orders.length) {
      rows.push({ user, order: null, isPrimary: true, isHistory: false, isJustCreated: false });
      continue;
    }
    const allOrders = getSortedPaymentOrdersForUser(sid);
    const primary = pickLatestRegisteredPlanOrder(allOrders);
    const primaryKey = primary ? paymentOrderDedupeKey(primary) : "";
    for (const order of orders) {
      const isPrimary = primaryKey !== "" && paymentOrderDedupeKey(order) === primaryKey;
      const orderKey = paymentOrderDedupeKey(order);
      const isJustCreated =
        paymentsHighlightCreatedOrderKey != null && orderKey === paymentsHighlightCreatedOrderKey;
      rows.push({ user, order, isPrimary, isHistory: !isPrimary, isJustCreated });
    }
  }
  return pinJustCreatedContractRowToTop(rows);
}

/**
 * @param {unknown} data
 * @returns {Record<string, unknown> | null}
 */
function extractCreatedPaymentOrderFromResponse(data) {
  if (!data || typeof data !== "object") return null;
  const d = /** @type {Record<string, unknown>} */ (data);
  for (const key of ["order", "paymentOrder", "payment_order"]) {
    const c = d[key];
    if (c && typeof c === "object") return /** @type {Record<string, unknown>} */ (c);
  }
  if (d.data && typeof d.data === "object") {
    const inner = /** @type {Record<string, unknown>} */ (d.data);
    for (const key of ["order", "paymentOrder", "payment_order"]) {
      const c = inner[key];
      if (c && typeof c === "object") return /** @type {Record<string, unknown>} */ (c);
    }
    if (inner.id != null || inner._id != null || inner.periodEndAt != null) return inner;
  }
  if (d.id != null || d._id != null || d.periodEndAt != null) return d;
  return null;
}

function setPaymentsHighlightAfterContractCreate(userId, responseData) {
  const sid = String(userId).trim();
  paymentsHighlightCreatedUserId = sid;
  const fromRes = extractCreatedPaymentOrderFromResponse(responseData);
  if (fromRes) {
    paymentsHighlightCreatedOrderKey = paymentOrderDedupeKey(fromRes);
    return;
  }
  const orders = getSortedPaymentOrdersForUser(sid);
  paymentsHighlightCreatedOrderKey = orders[0] ? paymentOrderDedupeKey(orders[0]) : null;
}

function clearPaymentsHighlightCreatedContract() {
  paymentsHighlightCreatedOrderKey = null;
  paymentsHighlightCreatedUserId = null;
}

/**
 * @param {{ user: Record<string, unknown>, order: Record<string, unknown> | null, isPrimary: boolean, isHistory: boolean, isJustCreated: boolean }[]} rows
 */
function pinJustCreatedContractRowToTop(rows) {
  if (!paymentsHighlightCreatedOrderKey) return rows;
  let targetIdx = rows.findIndex(
    (r) => r.order && paymentOrderDedupeKey(r.order) === paymentsHighlightCreatedOrderKey
  );
  if (targetIdx < 0 && paymentsHighlightCreatedUserId) {
    targetIdx = rows.findIndex((r) => {
      const usid = String(r.user?.id || r.user?._id || "");
      return usid === paymentsHighlightCreatedUserId && r.order;
    });
  }
  if (targetIdx > 0) {
    const [row] = rows.splice(targetIdx, 1);
    rows.unshift(row);
    row.isJustCreated = true;
  }
  return rows;
}

function scrollToJustCreatedContractRow() {
  requestAnimationFrame(() => {
    const container = document.querySelector("#paymentsTab .table-container");
    if (container) container.scrollTop = 0;
    document.querySelector("tr.payments-row--just-created")?.scrollIntoView({
      block: "nearest",
      behavior: "smooth",
    });
  });
}

/**
 * @param {{ orders: Record<string, unknown>[] }} normalized
 */
function buildPaymentSummaryFromNormalized(normalized) {
  const orders = normalized.orders || [];
  mergePaymentMethodOptions(normalized.paymentMethodOptions || []);
  orders.forEach((o) => addPaymentMethodOption(extractPaymentMethod(o)));
  const latestPaid = pickLatestPaidOrder(orders);
  const latestAny = pickLatestRegisteredPlanOrder(orders);

  const planLabel = planLabelFromOrdersForUserList(orders);

  const source = latestPaid ?? latestAny;
  const paymentMethod = extractPaymentMethod(source);
  let autoRenew = null;
  if (source && typeof source.autoRenew === "boolean") autoRenew = source.autoRenew;
  let periodEndAt = source?.periodEndAt ? String(source.periodEndAt) : null;
  if (!periodEndAt && source && typeof source === "object") {
    const pe =
      source.currentPeriodEnd ?? source.endsAt ?? source.period_end_at ?? source.periodEnd;
    if (pe) periodEndAt = String(pe);
  }
  const pt = source?.planType ?? source?.plan_type;
  const at = source?.accountType ?? source?.account_type;
  const publishStatus =
    source?.publishStatus ?? source?.accountPublishStatus ?? source?.visibilityStatus ?? source?.publicationStatus;
  let temporaryLocked = null;
  if (typeof source?.temporaryLocked === "boolean") temporaryLocked = source.temporaryLocked;
  else if (typeof source?.accountLocked === "boolean") temporaryLocked = source.accountLocked;
  else if (typeof source?.isStopped === "boolean") temporaryLocked = source.isStopped;
  else if (typeof source?.isPublished === "boolean") temporaryLocked = !source.isPublished;
  return {
    planLabel,
    periodEndAt,
    status: source?.status ? String(source.status) : null,
    paymentMethod: paymentMethod || null,
    hasOrder: Boolean(source),
    autoRenew,
    planType: pt != null && String(pt).trim() ? String(pt) : null,
    accountType: at != null && String(at).trim() ? String(at) : null,
    publishStatus: publishStatus != null && String(publishStatus).trim() ? String(publishStatus) : null,
    temporaryLocked,
  };
}

function formatDateJa(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("ja-JP", { year: "numeric", month: "short", day: "numeric" });
}

function formatPaymentStatusJa(status) {
  if (!status) return "—";
  const s = String(status).toLowerCase().trim();
  if (s === "paid") return "支払済み";
  if (s === "pending") return "保留中";
  if (s === "failed") return "失敗";
  if (s === "expired") return "期限切れ";
  if (s === "cancelled" || s === "canceled") return "キャンセル済み";
  return String(status);
}

function normalizePaymentMethod(value) {
  const v = String(value ?? "").trim().toUpperCase();
  return v || "";
}

function paymentMethodLabelJa(value) {
  const v = normalizePaymentMethod(value);
  if (v === "CREDIT_CARD") return "クレジットカード";
  if (v === "BANK_TRANSFER") return "銀行振込";
  if (v === "FREE") return "決済免除";
  return v || "—";
}

function addPaymentMethodOption(value) {
  const v = normalizePaymentMethod(value);
  if (!v) return;
  paymentMethodOptionsSet.add(v);
}

function mergePaymentMethodOptions(values) {
  if (!Array.isArray(values)) return;
  values.forEach((v) => addPaymentMethodOption(v));
}

function extractPaymentMethod(order) {
  if (!order || typeof order !== "object") return "";
  return normalizePaymentMethod(order.paymentMethod ?? order.payment_method);
}

function getPaymentMethodForDisplay(value, hasOrder) {
  const normalized = normalizePaymentMethod(value);
  if (normalized) return paymentMethodLabelJa(normalized);
  return hasOrder ? paymentMethodLabelJa("CREDIT_CARD") : "—";
}

function getPaymentMethodOptionsForRender(extraValue = "") {
  const options = Array.from(paymentMethodOptionsSet);
  const extra = normalizePaymentMethod(extraValue);
  if (extra && !options.includes(extra)) options.push(extra);
  return options.sort();
}

function renderPaymentMethodSelectOptions(currentValue, includeNoChange = false, includeAll = false) {
  const current = normalizePaymentMethod(currentValue);
  const options = getPaymentMethodOptionsForRender(current);
  const heads = [];
  if (includeAll) {
    heads.push(`<option value="">すべて</option>`);
  } else if (includeNoChange) {
    heads.push(`<option value="">（変更なし）</option>`);
  } else {
    heads.push(`<option value="">（未設定）</option>`);
  }
  return heads
    .concat(
      options.map(
        (v) => `<option value="${v}"${v === current ? " selected" : ""}>${paymentMethodLabelJa(v)}</option>`
      )
    )
    .join("");
}

function renderPaymentsMethodFilterOptions() {
  const el = document.getElementById("paymentsMethodFilter");
  if (!el) return;
  const current = normalizePaymentMethod(paymentsDetailMethodFilter);
  el.innerHTML = renderPaymentMethodSelectOptions(current, false, true);
  renderPaymentsMethodFilterCustomUi();
}

let paymentsMethodFilterUiBound = false;

function closePaymentsMethodFilterCustomUi() {
  const field = document.getElementById("paymentsMethodFilterField");
  const selected = document.getElementById("paymentsMethodFilterSelected");
  const dropdown = document.getElementById("paymentsMethodFilterDropdown");
  if (field) field.classList.remove("open");
  if (selected) selected.setAttribute("aria-expanded", "false");
  if (dropdown) dropdown.classList.remove("show");
}

function syncPaymentsMethodFilterCustomUi() {
  const select = document.getElementById("paymentsMethodFilter");
  const selected = document.getElementById("paymentsMethodFilterSelected");
  const dropdown = document.getElementById("paymentsMethodFilterDropdown");
  if (!select || !selected || !dropdown) return;

  const currentOption = select.options[select.selectedIndex] || select.options[0];
  selected.textContent = currentOption?.textContent?.trim() || "決済方法";

  dropdown.querySelectorAll(".option").forEach((optionEl) => {
    const isSelected = optionEl.dataset.value === String(select.value ?? "");
    optionEl.classList.toggle("is-selected", isSelected);
    optionEl.setAttribute("aria-selected", isSelected ? "true" : "false");
  });
}

function renderPaymentsMethodFilterCustomUi() {
  const select = document.getElementById("paymentsMethodFilter");
  if (!select) return;

  let field = document.getElementById("paymentsMethodFilterField");
  if (!field) {
    field = document.createElement("div");
    field.id = "paymentsMethodFilterField";
    field.className = "form-field payments-method-filter-field";
    select.parentNode?.insertBefore(field, select);
    field.appendChild(select);
  }

  select.classList.add("payments-method-filter-native");

  let custom = field.querySelector(".payments-method-filter-select");
  let selected = document.getElementById("paymentsMethodFilterSelected");
  let dropdown = document.getElementById("paymentsMethodFilterDropdown");

  if (!custom) {
    custom = document.createElement("div");
    custom.className = "custom-select payments-method-filter-select";

    selected = document.createElement("div");
    selected.id = "paymentsMethodFilterSelected";
    selected.className = "selected";
    selected.setAttribute("role", "button");
    selected.setAttribute("tabindex", "0");
    selected.setAttribute("aria-haspopup", "listbox");
    selected.setAttribute("aria-expanded", "false");

    dropdown = document.createElement("div");
    dropdown.id = "paymentsMethodFilterDropdown";
    dropdown.className = "dropdown payments-method-filter-dropdown";
    dropdown.setAttribute("role", "listbox");

    custom.appendChild(selected);
    custom.appendChild(dropdown);
    field.appendChild(custom);

    selected.addEventListener("click", (event) => {
      event.stopPropagation();
      const isOpen = field.classList.contains("open");
      closePaymentsMethodFilterCustomUi();
      if (!isOpen) {
        field.classList.add("open");
        selected.setAttribute("aria-expanded", "true");
        dropdown.classList.add("show");
      }
    });

    selected.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selected.click();
      } else if (event.key === "Escape") {
        closePaymentsMethodFilterCustomUi();
      }
    });
  }

  if (!dropdown || !selected) return;
  dropdown.innerHTML = "";

  Array.from(select.options).forEach((opt) => {
    const optionEl = document.createElement("div");
    optionEl.className = "option";
    optionEl.dataset.value = String(opt.value ?? "");
    optionEl.setAttribute("role", "option");

    const textEl = document.createElement("span");
    textEl.className = "option-text";
    textEl.textContent = opt.textContent?.trim() || "";
    optionEl.appendChild(textEl);

    optionEl.addEventListener("click", () => {
      select.value = opt.value;
      closePaymentsMethodFilterCustomUi();
      window.filterPaymentsDetailByMethod();
    });

    dropdown.appendChild(optionEl);
  });

  if (!paymentsMethodFilterUiBound) {
    document.addEventListener("click", (event) => {
      const fieldEl = document.getElementById("paymentsMethodFilterField");
      if (!fieldEl || fieldEl.contains(event.target)) return;
      closePaymentsMethodFilterCustomUi();
    });
    paymentsMethodFilterUiBound = true;
  }

  syncPaymentsMethodFilterCustomUi();
}

function renderUserPaymentMethodFieldOptions() {
  const el = document.getElementById("userPaymentFieldPaymentMethod");
  if (!el) return;
  const current = normalizePaymentMethod(el.value);
  el.innerHTML = renderPaymentMethodSelectOptions(current, true, false);
}

window.filterPaymentsDetailByMethod = function () {
  const el = document.getElementById("paymentsMethodFilter");
  paymentsDetailMethodFilter = normalizePaymentMethod(el?.value);
  syncPaymentsMethodFilterCustomUi();
  renderPaymentsDetailTab();
};

/**
 * 1行の決済データから所有ユーザーIDを推定（/api/user/payments が全件返す場合のフィルタ用）
 * @param {Record<string, unknown>} order
 * @returns {string | null}
 */
function paymentOrderOwnerId(order) {
  if (!order || typeof order !== "object") return null;
  const direct = order.userId ?? order.user_id ?? order.uid;
  if (direct != null && String(direct).trim() !== "") return String(direct).trim();
  const u = order.user;
  if (u && typeof u === "object") {
    const uid = /** @type {{ id?: unknown, _id?: unknown }} */ (u).id ?? /** @type {{ id?: unknown, _id?: unknown }} */ (u)._id;
    if (uid != null && String(uid).trim() !== "") return String(uid).trim();
  }
  return null;
}

/**
 * @param {{ orders: Record<string, unknown>[], meta?: { total?: number, limit?: number, offset?: number }, raw: unknown }} normalized
 * @param {string|number} requestedUserId
 * @param {{ trustUserScoped?: boolean }} [options]
 */
function filterOrdersForRequestedUser(normalized, requestedUserId, options = {}) {
  if (options.trustUserScoped) return normalized;
  const req = String(requestedUserId);
  const withOwnerFlag = normalized.orders.map((o) => ({ o, owner: paymentOrderOwnerId(o) }));
  const hasOwnerInfo = withOwnerFlag.some((x) => x.owner != null);
  if (!hasOwnerInfo) return normalized;
  const filtered = withOwnerFlag
    .filter((x) => x.owner === req)
    .map((x) => x.o);
  return { ...normalized, orders: filtered };
}

/**
 * payment-orders を優先し、legacy / user 詳細も常にマージ（期限切れ履歴の消失を防ぐ）
 * @returns {Promise<{ orders: Record<string, unknown>[], paymentMethodOptions?: string[], meta?: { total?: number, limit?: number, offset?: number }, raw: unknown }>}
 */
async function fetchUserPaymentsData(userId) {
  const token = getToken();
  if (!token) throw new Error("ログインが必要です");
  const headers = { Authorization: `Bearer ${token}` };
  /** @type {Record<string, unknown>[]} */
  const accumulated = [];
  /** @type {{ total?: number, limit?: number, offset?: number } | undefined} */
  let meta;
  let raw = null;

  /** @param {unknown} data @param {{ trustUserScoped?: boolean }} [options] */
  const mergeSource = (data, options = {}) => {
    const normalized = filterOrdersForRequestedUser(normalizePaymentsList(data), userId, options);
    mergePaymentMethodOptions(normalized.paymentMethodOptions || []);
    accumulated.push(...normalized.orders);
    if (normalized.meta) meta = normalized.meta;
    if (normalized.raw != null) raw = normalized.raw;
  };

  const paymentOrdersUrl = `${API_URL}/api/user/users/${encodeURIComponent(userId)}/payment-orders?limit=500&offset=0`;
  const poRes = await fetch(paymentOrdersUrl, { headers });
  if (poRes.ok) {
    const data = await poRes.json();
    mergeSource(data, { trustUserScoped: true });
    raw = data;
  } else if (poRes.status !== 404) {
    const err = await poRes.json().catch(() => ({}));
    throw new Error(err.message || err.error || `HTTP ${poRes.status}`);
  }

  const legacyUrls = [
    `${API_URL}/api/user/payments?userId=${encodeURIComponent(userId)}`,
    `${API_URL}/api/user/payments?user_id=${encodeURIComponent(userId)}`,
  ];
  for (const url of legacyUrls) {
    const res = await fetch(url, { headers });
    if (res.ok) {
      mergeSource(await res.json());
    } else if (res.status !== 404) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || err.error || `HTTP ${res.status}`);
    }
  }

  const userUrl = `${API_URL}/api/user/users/${encodeURIComponent(userId)}`;
  const userRes = await fetch(userUrl, { headers });
  if (userRes.ok) {
    const data = await userRes.json();
    const payload = data && typeof data === "object" ? data.user ?? data : data;
    mergeSource(payload, { trustUserScoped: true });
    if (raw == null) raw = data;
  } else if (userRes.status !== 404) {
    const err = await userRes.json().catch(() => ({}));
    throw new Error(err.message || err.error || `HTTP ${userRes.status}`);
  }

  return {
    orders: dedupePaymentOrders(accumulated),
    meta,
    raw,
    paymentMethodOptions: [...paymentMethodOptionsSet],
  };
}

async function hydrateUserPaymentSummaries(users) {
  const token = getToken();
  if (!token) return;
  userPaymentSummaryById.clear();
  userPaymentOrdersById.clear();
  const list = Array.isArray(users) ? users : [];
  const chunkSize = 6;
  for (let i = 0; i < list.length; i += chunkSize) {
    const chunk = list.slice(i, i + chunkSize);
    await Promise.all(
      chunk.map(async (u) => {
        const id = u.id || u._id;
        if (!id) return;
        const sid = String(id);
        /** 管理者アカウントは契約プランの対象外（API が別ユーザーの決済を返す例があるため取得しない） */
        if ((u.role || "user") === "admin") {
          userPaymentSummaryById.set(sid, {
            planLabel: null,
            periodEndAt: null,
            status: null,
            autoRenew: null,
            planType: null,
            accountType: null,
            skipPayment: true,
          });
          return;
        }
        try {
          const normalized = await fetchUserPaymentsData(sid);
          userPaymentOrdersById.set(sid, normalized.orders);
          userPaymentSummaryById.set(sid, buildPaymentSummaryFromNormalized(normalized));
        } catch (e) {
          console.warn("Payment summary for user", sid, e);
          userPaymentSummaryById.set(sid, {
            planLabel: null,
            periodEndAt: null,
            status: null,
            autoRenew: null,
            error: true,
          });
        }
      })
    );
  }
}

function startHydratePaymentsAfterUsersLoad() {
  paymentDetailEditingUserId = null;
  paymentsManualNewContractDraftActive = false;
  paymentsManualNewContractUserId = null;
  clearPaymentsHighlightCreatedContract();
  paymentMethodOptionsSet.clear();
  if (!allUsers.length) {
    userPaymentsHydrateState = "done";
    userPaymentSummaryById.clear();
    userPaymentOrdersById.clear();
    renderUsers();
    renderPaymentsDetailTab();
    return;
  }
  userPaymentsHydrateState = "loading";
  renderPaymentsMethodFilterOptions();
  renderUserPaymentMethodFieldOptions();
  renderUsers();
  renderPaymentsDetailTab();
  hydrateUserPaymentSummaries(allUsers)
    .then(() => {
      userPaymentsHydrateState = "done";
      renderUsers();
      renderPaymentsDetailTab();
    })
    .catch((e) => {
      console.error("hydrateUserPaymentSummaries", e);
      userPaymentsHydrateState = "error";
      renderUsers();
      renderPaymentsDetailTab();
    });
}

async function refreshSingleUserPaymentSummary(userId) {
  const sid = String(userId);
  const u = allUsers.find((x) => String(x.id || x._id) === sid);
  if (u && (u.role || "user") === "admin") {
    userPaymentOrdersById.delete(sid);
    userPaymentSummaryById.set(sid, {
      planLabel: null,
      periodEndAt: null,
      status: null,
      autoRenew: null,
      planType: null,
      accountType: null,
      skipPayment: true,
    });
    return;
  }
  try {
    const normalized = await fetchUserPaymentsData(sid);
    userPaymentOrdersById.set(sid, normalized.orders);
    userPaymentSummaryById.set(sid, buildPaymentSummaryFromNormalized(normalized));
  } catch (e) {
    console.warn("refreshSingleUserPaymentSummary", sid, e);
  }
}

function isPaymentAwareAdminTab(tab) {
  return tab === "users" || tab === "payments";
}

/** キャッシュ済み orders から有効期限を再評価して一覧を更新（API 不要） */
function refreshUserPaymentDisplayFromCache() {
  if (userPaymentsHydrateState !== "done") return;
  if (!isPaymentAwareAdminTab(adminActiveTab)) return;
  renderUsers();
  if (adminActiveTab === "payments") renderPaymentsDetailTab();
}

/** 全ユーザーの決済を管理者トークンで再取得（ログインし直し不要） */
async function refreshAllUserPaymentSummariesQuiet() {
  const token = getToken();
  if (!token || !allUsers.length || userPaymentsHydrateState === "loading") return;
  if (userPaymentDataRefreshInFlight) return;
  userPaymentDataRefreshInFlight = true;
  try {
    const chunkSize = 6;
    for (let i = 0; i < allUsers.length; i += chunkSize) {
      const chunk = allUsers.slice(i, i + chunkSize);
      await Promise.all(
        chunk.map(async (u) => {
          const id = u.id || u._id;
          if (!id) return;
          await refreshSingleUserPaymentSummary(String(id));
        })
      );
    }
    refreshUserPaymentDisplayFromCache();
  } catch (e) {
    console.warn("refreshAllUserPaymentSummariesQuiet", e);
  } finally {
    userPaymentDataRefreshInFlight = false;
  }
}

function stopUserPaymentAutoRefresh() {
  if (userPaymentUiRefreshTimer) clearInterval(userPaymentUiRefreshTimer);
  if (userPaymentDataRefreshTimer) clearInterval(userPaymentDataRefreshTimer);
  userPaymentUiRefreshTimer = null;
  userPaymentDataRefreshTimer = null;
}

function startUserPaymentAutoRefresh() {
  stopUserPaymentAutoRefresh();
  userPaymentUiRefreshTimer = setInterval(refreshUserPaymentDisplayFromCache, USER_PAYMENT_UI_REFRESH_MS);
  userPaymentDataRefreshTimer = setInterval(() => {
    if (isPaymentAwareAdminTab(adminActiveTab)) {
      refreshAllUserPaymentSummariesQuiet();
    }
  }, USER_PAYMENT_DATA_REFRESH_MS);
}

function loadPaymentsDetailTab() {
  const tbody = document.getElementById("paymentsDetailTableBody");
  if (!allUsers.length) {
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="${PAYMENTS_DETAIL_TABLE_COLSPAN}" style="text-align: center; padding: 20px;">
            <i class="ri-loader-4-line spin"></i> 読み込み中...
          </td>
        </tr>
      `;
    }
    loadUsers();
    return;
  }
  if (userPaymentsHydrateState === "idle") {
    startHydratePaymentsAfterUsersLoad();
    return;
  }
  renderPaymentsDetailTab();
}

function getPaymentsDetailFilteredUsers() {
  if (!allUsers.length) return [];
  if (!paymentsDetailMethodFilter) return allUsers;
  return allUsers.filter((user) => {
    const sid = String(user.id || user._id || "");
    if (!sid || sid === "-") return false;
    return userHasMatchingPaymentMethodForList(sid);
  });
}

/** 新規契約のユーザー選択肢（管理者以外の全ユーザー・契約の有無は問わない） */
function getPaymentsDetailUsersEligibleForNewContract() {
  return allUsers.filter((user) => {
    const sid = String(user.id || user._id || "").trim();
    if (!sid || sid === "-") return false;
    return (user.role || "user") !== "admin";
  });
}

window.startPaymentsNewContractDraftRow = function () {
  const eligible = getPaymentsDetailUsersEligibleForNewContract();
  if (!eligible.length) {
    showToast(
      "選択できるユーザーがいません。ユーザー管理タブで一覧を読み込んでください（管理者アカウントは除きます）。",
      "warning"
    );
    return;
  }
  if (paymentsManualNewContractDraftActive) {
    renderPaymentsDetailTab();
    focusPaymentsNewContractUserSelect();
    return;
  }
  clearPaymentsHighlightCreatedContract();
  paymentsManualNewContractDraftActive = true;
  paymentsManualNewContractUserId = null;
  paymentDetailEditingUserId = null;
  renderPaymentsDetailTab();
  requestAnimationFrame(() => {
    const row = document.querySelector("tr.payments-row--new-contract");
    const container = document.querySelector("#paymentsTab .table-container");
    if (container) container.scrollLeft = 0;
    row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    focusPaymentsNewContractUserSelect();
  });
};

window.paymentsNewContractDraftUserChanged = function () {
  const el = document.getElementById("payNewContractUserSelect");
  const sid = String(el?.value ?? "").trim();
  paymentsManualNewContractUserId = sid || null;
  const user = sid ? allUsers.find((u) => String(u.id || u._id) === sid) : null;
  const idEl = document.getElementById("payNewContractIdPreview");
  const emEl = document.getElementById("payNewContractEmailPreview");
  if (idEl) idEl.textContent = sid || "—";
  if (emEl) emEl.textContent = (user?.email && String(user.email).trim()) || "—";
};

/**
 * 一覧テーブル先頭に付ける「新規契約」入力行（ユーザーは「名前」列のセレクトで選択）
 */
function buildPaymentsNewContractDraftRowHtml(escapeHtml, optSel) {
  const eligible = getPaymentsDetailUsersEligibleForNewContract();
  const selectedSid =
    paymentsManualNewContractUserId &&
    eligible.some((u) => String(u.id || u._id) === String(paymentsManualNewContractUserId))
      ? String(paymentsManualNewContractUserId).trim()
      : "";

  let userOptions = `<option value="">${escapeHtml("ユーザーを選択…")}</option>`;
  eligible.forEach((u) => {
    const id = String(u.id || u._id || "").trim();
    const name = String(u.name || "").trim();
    const label = name || "（名前なし）";
    userOptions += `<option value="${escapeHtmlAttr(id)}"${optSel(id, selectedSid)}>${escapeHtml(label)}</option>`;
  });

  const selUser = selectedSid ? allUsers.find((u) => String(u.id || u._id) === selectedSid) : null;
  const emailPreview =
    selUser && selUser.email && String(selUser.email).trim()
      ? escapeHtml(String(selUser.email).trim())
      : "—";

  const idPreview = selectedSid ? escapeHtml(selectedSid) : "—";
  const idCell = `<span class="payments-new-contract-badge">新規</span> <span id="payNewContractIdPreview" class="payments-new-contract-id-preview">${idPreview}</span>`;
  const nameCell = `<div class="payments-new-contract-user-field">
              <select id="payNewContractUserSelect" class="pay-row-select pay-new-contract-user-select" aria-label="新規契約のユーザー">${userOptions}</select>
            </div>`;

  const def = buildDefaultNewContractPaymentFields();
  const ptRaw = def.planType;
  const atRaw = def.accountType;
  const stNorm = String(def.status || "paid").toLowerCase().trim();
  let pmRaw = normalizePaymentMethod(def.paymentMethod || "FREE");
  if (!AUTO_CREATE_ALLOWED_METHODS.has(pmRaw)) pmRaw = "FREE";
  const arRaw = def.autoRenew ? "true" : "false";
  const peRaw = def.periodEndAt ? String(def.periodEndAt) : "";

  const planCell = `<div class="pay-row-edit-grid">
            <label>プラン種別<select id="payNewContractPlanType" class="pay-row-select">
              <option value="monthly"${optSel("monthly", ptRaw)}>月額</option>
              <option value="yearly"${optSel("yearly", ptRaw)}>年額</option>
            </select></label>
            <label>アカウント種別<select id="payNewContractAccountType" class="pay-row-select">
              <option value="personal"${optSel("personal", atRaw)}>個人</option>
              <option value="company"${optSel("company", atRaw)}>法人</option>
            </select></label>
          </div>`;

  const statusCell = `<select id="payNewContractStatus" class="pay-row-select">
            <option value="paid"${optSel("paid", stNorm)}>支払済み</option>
            <option value="pending"${optSel("pending", stNorm)}>保留中</option>
            <option value="failed"${optSel("failed", stNorm)}>失敗</option>
            <option value="expired"${optSel("expired", stNorm)}>期限切れ</option>
            <option value="cancelled"${optSel("cancelled", stNorm)}${optSel("canceled", stNorm)}>キャンセル済み</option>
          </select>`;

  const paymentMethodCell = `<select id="payNewContractPaymentMethod" class="pay-row-select">
            <option value="FREE"${optSel("FREE", pmRaw)}>決済免除</option>
            <option value="BANK_TRANSFER"${optSel("BANK_TRANSFER", pmRaw)}>銀行振込</option>
          </select>`;

  const renewCell = `<select id="payNewContractAutoRenew" class="pay-row-select">
            <option value="false"${optSel("false", arRaw)}>いいえ</option>
            <option value="true"${optSel("true", arRaw)}>はい</option>
          </select>`;

  const endCell = `<input type="datetime-local" id="payNewContractPeriodEnd" class="pay-row-select" value="${escapeHtml(
    isoToLocalDatetimeValue(peRaw)
  )}" />`;

  const actionsCell = `<div class="payments-row-actions">
            <button type="button" class="btn btn-sm btn-success" id="payNewContractSubmitBtn" onclick="submitPaymentsNewContractDraftRow()"><i class="ri-add-line"></i> 登録する</button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="cancelPaymentsNewContractDraftRow()">キャンセル</button>
          </div>`;

  return `
      <tr data-new-contract="1" class="payments-row--new-contract payments-row--editing">
        <td class="payments-new-contract-id-cell">${idCell}</td>
        <td class="payments-new-contract-name-cell">${nameCell}</td>
        <td class="payments-new-contract-email-cell"><span id="payNewContractEmailPreview" class="payments-new-contract-preview">${emailPreview}</span></td>
        <td class="payments-order-cod-cell">—</td>
        <td>${planCell}</td>
        <td>${paymentMethodCell}</td>
        <td>${statusCell}</td>
        <td>${endCell}</td>
        <td>${renewCell}</td>
        <td>${actionsCell}</td>
      </tr>`;
}

window.cancelPaymentsNewContractDraftRow = function () {
  paymentsManualNewContractDraftActive = false;
  paymentsManualNewContractUserId = null;
  clearPaymentsHighlightCreatedContract();
  renderPaymentsDetailTab();
};

window.submitPaymentsNewContractDraftRow = async function () {
  const sid = String(document.getElementById("payNewContractUserSelect")?.value ?? "").trim();
  if (!sid) {
    showToast("ユーザーを選択してください", "warning");
    return;
  }
  const pt = document.getElementById("payNewContractPlanType")?.value ?? "";
  const at = document.getElementById("payNewContractAccountType")?.value ?? "";
  const st = document.getElementById("payNewContractStatus")?.value ?? "";
  const pm = normalizePaymentMethod(document.getElementById("payNewContractPaymentMethod")?.value ?? "");
  const ar = document.getElementById("payNewContractAutoRenew")?.value ?? "";
  const pe = document.getElementById("payNewContractPeriodEnd")?.value ?? "";

  if (!pm || !AUTO_CREATE_ALLOWED_METHODS.has(pm)) {
    showToast("決済方法は「決済免除」または「銀行振込」を選んでください", "error");
    return;
  }
  if (!pt || !at) {
    showToast("プラン種別とアカウント種別を選んでください", "error");
    return;
  }
  const peIso = localDatetimeValueToIso(pe);
  if (!pe || !peIso) {
    showToast("有効期限を正しく入力してください", "error");
    return;
  }

  const token = getToken();
  if (!token) {
    showToast("ログインが必要です", "error");
    return;
  }

  /** 新規契約: POST で payment-order を追加（編集行の PATCH /payment とは別） */
  /** @type {Record<string, unknown>} */
  const payload = {
    planType: pt,
    accountType: at,
    paymentMethod: pm,
    status: st || "paid",
    periodEndAt: peIso,
    currentPeriodEnd: peIso,
    endsAt: peIso,
  };
  if (ar === "true") payload.autoRenew = true;
  else if (ar === "false") payload.autoRenew = false;
  enrichPaymentPayloadForBackend(payload, pt, at);

  const btn = document.getElementById("payNewContractSubmitBtn");
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(
      `${API_URL}/api/user/users/${encodeURIComponent(sid)}/payment-orders`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || data.error || `HTTP ${res.status}`);
    }
    showToast("新規契約を登録しました", "success");
    paymentsManualNewContractDraftActive = false;
    paymentsManualNewContractUserId = null;
    await refreshSingleUserPaymentSummary(sid);
    setPaymentsHighlightAfterContractCreate(sid, data);
    renderUsers();
    renderPaymentsDetailTab();
    scrollToJustCreatedContractRow();
  } catch (e) {
    const msg = e instanceof Error ? e.message : "登録に失敗しました";
    showToast(msg, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
};

function getPaymentsDetailRowForExport(user, order) {
  const userId = user.id || user._id || "-";
  const sid = String(userId);
  const name = user.name || "—";
  const email = user.email || "—";
  const isAdminAccount = (user.role || "user") === "admin";
  if (isAdminAccount) {
    return [sid, name, email, "—", "なし", "—", "—", "—", "—"];
  }
  const sum = userPaymentSummaryById.get(sid);
  if (userPaymentsHydrateState === "error" || sum?.error) {
    return [sid, name, email, "—", "なし", "—", "—", "—", "—"];
  }
  const fields = paymentDetailDisplayFieldsFromOrder(order);
  return [
    sid,
    name,
    email,
    fields.codText,
    fields.planText,
    fields.paymentMethodText,
    fields.statusText,
    fields.endText,
    fields.renewText,
  ];
}

function renderPaymentsDetailTab() {
  const tbody = document.getElementById("paymentsDetailTableBody");
  if (!tbody) return;
  bindPaymentsDetailTableEvents();
  renderPaymentsMethodFilterOptions();
  renderUserPaymentMethodFieldOptions();

  if (!allUsers.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${PAYMENTS_DETAIL_TABLE_COLSPAN}" style="text-align: center; padding: 20px;">
          <div class="empty-state"><i class="ri-user-line"></i><p>ユーザーを読み込んでください（ユーザー管理タブで更新）</p></div>
        </td>
      </tr>
    `;
    return;
  }

  const escapeHtml = (str) => {
    const div = document.createElement("div");
    div.textContent = str == null ? "" : String(str);
    return div.innerHTML;
  };

  const optSel = (value, current) =>
    String(value) === String(current == null ? "" : current) ? " selected" : "";

  const eligibleForNew =
    paymentsManualNewContractDraftActive ? getPaymentsDetailUsersEligibleForNewContract() : [];
  if (paymentsManualNewContractDraftActive && !eligibleForNew.length) {
    paymentsManualNewContractDraftActive = false;
    paymentsManualNewContractUserId = null;
  }
  const draftSelSid = paymentsManualNewContractUserId ? String(paymentsManualNewContractUserId).trim() : "";
  if (draftSelSid && eligibleForNew.length && !eligibleForNew.some((u) => String(u.id || u._id) === draftSelSid)) {
    paymentsManualNewContractUserId = null;
  }

  const showNewContractDraft =
    paymentsManualNewContractDraftActive && eligibleForNew.length > 0;
  const draftHtml = showNewContractDraft
    ? buildPaymentsNewContractDraftRowHtml(escapeHtml, optSel)
    : "";
  const displayRows =
    userPaymentsHydrateState === "loading" ? [] : buildPaymentsDetailDisplayRows();

  if (userPaymentsHydrateState === "loading") {
    tbody.innerHTML =
      draftHtml +
      `<tr>
        <td colspan="${PAYMENTS_DETAIL_TABLE_COLSPAN}" style="text-align: center; padding: 20px;">
          <i class="ri-loader-4-line spin"></i> 決済情報を読み込み中...
        </td>
      </tr>`;
    return;
  }

  if (!displayRows.length && !showNewContractDraft) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${PAYMENTS_DETAIL_TABLE_COLSPAN}" style="text-align: center; padding: 20px;">
          <div class="empty-state"><i class="ri-filter-line"></i><p>該当する決済データがありません</p></div>
        </td>
      </tr>
    `;
    return;
  }

  const dataRowsHtml = displayRows
    .map(({ user, order, isPrimary, isHistory, isJustCreated }) => {
      const userId = user.id || user._id || "-";
      const sid = String(userId);
      const name = user.name || "—";
      const email = user.email || "—";
      const userRole = user.role || "user";
      const isAdminAccount = userRole === "admin";
      const isEditing =
        !isAdminAccount && !isHistory && isPrimary && paymentDetailEditingUserId === sid;
      const fields = isAdminAccount
        ? paymentDetailDisplayFieldsFromOrder(null)
        : paymentDetailDisplayFieldsFromOrder(order);
      const {
        codText,
        planText,
        statusText,
        endText,
        renewText,
        paymentMethodText,
        stNorm,
        ptRaw,
        atRaw,
        pmRaw,
        arRaw,
        peRaw,
      } = fields;

      const historyBadge = isHistory
        ? `<span class="payments-contract-history-badge">履歴</span> `
        : isPrimary && order
          ? `<span class="payments-contract-latest-badge">最新</span> `
          : "";

      const planCell = isEditing
        ? `<div class="pay-row-edit-grid">
            <label>プラン種別<select id="payRowPlanType-${escapeHtml(sid)}" class="pay-row-select">
              <option value=""${optSel("", ptRaw)}>（未設定）</option>
              <option value="monthly"${optSel("monthly", ptRaw)}>月額</option>
              <option value="yearly"${optSel("yearly", ptRaw)}>年額</option>
            </select></label>
            <label>アカウント種別<select id="payRowAccountType-${escapeHtml(sid)}" class="pay-row-select">
              <option value=""${optSel("", atRaw)}>（未設定）</option>
              <option value="personal"${optSel("personal", atRaw)}>個人</option>
              <option value="company"${optSel("company", atRaw)}>法人</option>
            </select></label>
          </div>`
        : `<span class="user-payment-plan-cell">${historyBadge}${escapeHtml(planText)}</span>`;

      const statusCell = isEditing
        ? `<select id="payRowStatus-${escapeHtml(sid)}" class="pay-row-select">
            <option value=""${optSel("", stNorm)}>（変更なし）</option>
            <option value="paid"${optSel("paid", stNorm)}>支払済み</option>
            <option value="pending"${optSel("pending", stNorm)}>保留中</option>
            <option value="failed"${optSel("failed", stNorm)}>失敗</option>
            <option value="expired"${optSel("expired", stNorm)}>期限切れ</option>
            <option value="cancelled"${optSel("cancelled", stNorm)}${optSel("canceled", stNorm)}>キャンセル済み</option>
          </select>`
        : escapeHtml(statusText);

      const paymentMethodCell = isEditing
        ? `<select id="payRowPaymentMethod-${escapeHtml(sid)}" class="pay-row-select">
            ${renderPaymentMethodSelectOptions(pmRaw)}
          </select>`
        : escapeHtml(paymentMethodText);

      const renewCell = isEditing
        ? `<select id="payRowAutoRenew-${escapeHtml(sid)}" class="pay-row-select">
            <option value=""${optSel("", arRaw)}>（変更なし）</option>
            <option value="true"${optSel("true", arRaw)}>はい</option>
            <option value="false"${optSel("false", arRaw)}>いいえ</option>
          </select>`
        : escapeHtml(renewText);
      const endCell = isEditing
        ? `<input type="datetime-local" id="payRowPeriodEnd-${escapeHtml(sid)}" class="pay-row-select" value="${escapeHtml(
            isoToLocalDatetimeValue(peRaw)
          )}" />`
        : escapeHtml(endText);

      const refundBtn = buildGatewayRefundButtonHtml(sid, order);
      const sidEsc = escapeForJsSingleQuotedAttr(sid);
      const actionsCell = isAdminAccount
        ? `<span class="user-payment-none payments-admin-skip" title="管理者アカウントは決済・契約の編集対象外です">—</span>`
        : isHistory
          ? refundBtn
            ? `<div class="payments-row-actions">${refundBtn}</div>`
            : `<span class="payments-contract-history-actions" title="過去の契約（参照のみ）">—</span>`
          : isEditing
            ? `<div class="payments-row-actions">
            <button type="button" class="btn btn-sm btn-success" onclick="savePaymentDetailRow('${sidEsc}')"><i class="ri-save-line"></i> 保存</button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="cancelPaymentDetailEdit()">キャンセル</button>
          </div>`
            : isPrimary
              ? `<div class="payments-row-actions">
            ${refundBtn}
            <button type="button" class="btn btn-sm btn-edit-user" onclick="startPaymentDetailEdit('${sidEsc}')"><i class="ri-edit-line"></i> 編集</button>
            <button type="button" class="btn btn-sm btn-danger" onclick="deleteUserPayment('${sidEsc}')"><i class="ri-delete-bin-line"></i> 削除</button>
          </div>`
              : refundBtn
                ? `<div class="payments-row-actions">${refundBtn}</div>`
                : `<span class="payments-contract-history-actions">—</span>`;

      const rowClass = [
        isEditing ? "payments-row--editing" : "",
        isAdminAccount ? "payments-row--admin" : "",
        isHistory ? "payments-row--contract-history" : "",
        isJustCreated ? "payments-row--just-created" : "",
      ]
        .filter(Boolean)
        .join(" ");

      return `
      <tr data-user-id="${escapeHtml(sid)}" class="${rowClass}">
        <td>${escapeHtml(sid)}</td>
        <td>${escapeHtml(name)}</td>
        <td>${escapeHtml(email)}</td>
        <td class="payments-order-cod-cell">${escapeHtml(codText)}</td>
        <td>${planCell}</td>
        <td>${paymentMethodCell}</td>
        <td>${statusCell}</td>
        <td>${endCell}</td>
        <td>${renewCell}</td>
        <td>${actionsCell}</td>
      </tr>
    `;
    })
    .join("");
  tbody.innerHTML = draftHtml + dataRowsHtml;
}

window.startPaymentDetailEdit = function (userId) {
  const sid = String(userId);
  paymentsManualNewContractDraftActive = false;
  paymentsManualNewContractUserId = null;
  clearPaymentsHighlightCreatedContract();
  paymentDetailEditingUserId = sid;
  renderPaymentsDetailTab();
};

window.cancelPaymentDetailEdit = function () {
  paymentDetailEditingUserId = null;
  renderPaymentsDetailTab();
};

window.toggleUserPublishStatus = async function (userId) {
  const sid = String(userId);
  const userRecord = allUsers.find((u) => String(u.id || u._id) === sid);
  const currentSummary = userPaymentSummaryById.get(sid);
  const currentStatus = resolveAdminUserPublishStatus(sid, currentSummary, userRecord);
  const nextStatus = currentStatus === "stopped" ? "published" : "stopped";
  const apiStatus = nextStatus === "stopped" ? "suspended" : "active";

  const token = getToken();
  if (!token) {
    showToast("ログインが必要です", "error");
    return;
  }

  const btn = document.getElementById(`togglePublishBtn-${sid}`);
  if (btn) btn.disabled = true;

  try {
    const res = await fetch(`${API_URL}/api/user/users/${encodeURIComponent(sid)}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status: apiStatus }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }
    if (res.status === 403) {
      showToast(data.message || "アクセスが拒否されました", "error");
      return;
    }
    if (!res.ok) {
      throw new Error(data.message || data.error || `HTTP ${res.status}`);
    }

    const listIdx = allUsers.findIndex((u) => String(u.id || u._id) === sid);
    if (listIdx >= 0) {
      allUsers[listIdx] = { ...allUsers[listIdx], status: apiStatus };
    }

    setStoredAdminUserPublishStatus(sid, nextStatus);
    const prev = userPaymentSummaryById.get(sid) || {
      planLabel: null,
      periodEndAt: null,
      status: null,
      paymentMethod: null,
      hasOrder: false,
      autoRenew: null,
      planType: null,
      accountType: null,
    };
    userPaymentSummaryById.set(sid, {
      ...prev,
      publishStatus: apiStatus,
      temporaryLocked: nextStatus === "stopped",
    });

    showToast(
      nextStatus === "stopped"
        ? "アカウントを一時停止しました。現在、このアカウントは一時的にロックされています。"
        : "アカウントを再公開しました。ステータスは公開中です。",
      nextStatus === "stopped" ? "warning" : "success"
    );

    await refreshSingleUserPaymentSummary(sid);
    renderUsers();
    renderPaymentsDetailTab();
  } catch (error) {
    const msg = error instanceof Error ? error.message : "ステータスの更新に失敗しました";
    showToast(msg, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.savePaymentDetailRow = async function (userId) {
  const sid = String(userId);
  const st = document.getElementById(`payRowStatus-${sid}`)?.value ?? "";
  const pt = document.getElementById(`payRowPlanType-${sid}`)?.value ?? "";
  const at = document.getElementById(`payRowAccountType-${sid}`)?.value ?? "";
  const pm = normalizePaymentMethod(document.getElementById(`payRowPaymentMethod-${sid}`)?.value ?? "");
  const ar = document.getElementById(`payRowAutoRenew-${sid}`)?.value ?? "";
  const pe = document.getElementById(`payRowPeriodEnd-${sid}`)?.value ?? "";

  const peIso = localDatetimeValueToIso(pe);
  if (pe && !peIso) {
    showToast("有効期限の形式が正しくありません", "error");
    return;
  }

  const token = getToken();
  if (!token) {
    showToast("ログインが必要です", "error");
    return;
  }

  try {
    /** @type {Record<string, unknown>} */
    const payload = {};
    if (st) payload.status = st;
    if (pt) payload.planType = pt;
    if (at) payload.accountType = at;
    if (pm) payload.paymentMethod = pm;
    if (ar === "true") payload.autoRenew = true;
    if (ar === "false") payload.autoRenew = false;
    if (peIso) {
      payload.periodEndAt = peIso;
      payload.currentPeriodEnd = peIso;
      payload.endsAt = peIso;
    }
    enrichPaymentPayloadForBackend(payload, pt, at);

    if (Object.keys(payload).length === 0) {
      showToast("変更する項目を選択してください", "warning");
      return;
    }

    const res = await fetch(`${API_URL}/api/user/users/${encodeURIComponent(sid)}/payment`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || data.error || `HTTP ${res.status}`);
    }
    showToast("保存しました", "success");
    paymentDetailEditingUserId = null;
    await refreshSingleUserPaymentSummary(sid);
    renderUsers();
    renderPaymentsDetailTab();
  } catch (e) {
    const msg = e instanceof Error ? e.message : "保存に失敗しました";
    showToast(msg, "error");
  }
};

window.deleteUserPayment = async function (userId) {
  const sid = String(userId);
  const ok = await showConfirm(
    "このユーザーの決済・契約情報を削除しますか？この操作は取り消せません。",
    "削除の確認"
  );
  if (!ok) return;

  const token = getToken();
  if (!token) {
    showToast("ログインが必要です", "error");
    return;
  }

  try {
    const res = await fetch(`${API_URL}/api/user/users/${encodeURIComponent(sid)}/payment`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || data.error || `削除に失敗しました (${res.status})`);
    }
    showToast("削除しました", "success");
    paymentDetailEditingUserId = null;
    await refreshSingleUserPaymentSummary(sid);
    renderUsers();
    renderPaymentsDetailTab();
  } catch (e) {
    const msg = e instanceof Error ? e.message : "削除に失敗しました";
    showToast(msg, "error");
  }
};

window.gatewayRefundPaymentOrder = async function (userId, orderId) {
  const sid = String(userId ?? "").trim();
  const oid = String(orderId ?? "").trim();
  if (!sid || !oid) {
    showToast("返金対象の注文が特定できません", "error");
    return;
  }

  const ok = await showConfirm(
    "この決済をゲートウェイ経由で返金しますか？この操作は取り消せません。",
    "返金の確認",
    { confirmText: "返金", confirmClass: "btn-alert-danger" }
  );
  if (!ok) return;

  const token = getToken();
  if (!token) {
    showToast("ログインが必要です", "error");
    return;
  }

  const btn = document.querySelector(
    `.payments-gateway-refund-btn[data-payment-user-id="${CSS.escape(sid)}"][data-payment-order-id="${CSS.escape(oid)}"]`
  );
  if (btn) btn.disabled = true;

  try {
    const res = await fetch(
      `${API_URL}/api/user/users/${encodeURIComponent(sid)}/payment-orders/${encodeURIComponent(oid)}/gateway-refund`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }
    if (res.status === 403) {
      showToast(data.message || "アクセスが拒否されました", "error");
      return;
    }
    if (!res.ok) {
      throw new Error(data.message || data.error || `HTTP ${res.status}`);
    }
    showToast(typeof data.message === "string" && data.message.trim() ? data.message : "返金しました", "success");
    paymentDetailEditingUserId = null;
    await refreshSingleUserPaymentSummary(sid);
    renderUsers();
    renderPaymentsDetailTab();
  } catch (e) {
    const msg = e instanceof Error ? e.message : "返金に失敗しました";
    showToast(msg, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.refreshPaymentsDetail = function () {
  if (!allUsers.length) {
    loadUsers();
    return;
  }
  startHydratePaymentsAfterUsersLoad();
};

async function loadUsers() {
  const tbody = document.getElementById("usersTableBody");
  if (!tbody) return;

  const token = getToken();
  if (!token) {
    window.location.href = "/login";
    return;
  }

  try {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; padding: 20px;">
          <i class="ri-loader-4-line spin"></i> 読み込み中...
        </td>
      </tr>
    `;

    const res = await fetch(`${API_URL}/api/user/users`, {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }

    if (res.status === 403) {
      showToast("管理者権限が必要です", "error");
      tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align: center; padding: 20px; color: red;">
            <i class="ri-error-warning-line"></i> 管理者権限が必要です
          </td>
        </tr>
      `;
      return;
    }

    if (res.status === 404) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align: center; padding: 20px; color: orange;">
            <i class="ri-information-line"></i> ユーザー管理機能は現在利用できません<br>
            <small>この機能は後日実装予定です</small>
          </td>
        </tr>
      `;
      return;
    }

    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      throw new Error(errorData.message || errorData.error || `ユーザー取得エラー (${res.status})`);
    }

    const data = await res.json();
    allUsers = Array.isArray(data.users) ? data.users : [];

    startHydratePaymentsAfterUsersLoad();
  } catch (error) {
    console.error("Error loading users:", error);
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; padding: 20px; color: red;">
          <i class="ri-error-warning-line"></i> エラー: ${error.message}
        </td>
      </tr>
    `;
  }
}

function renderUsers(users = allUsers) {
  const tbody = document.getElementById("usersTableBody");
  if (!tbody) return;

  // Get current logged-in user ID
  const token = getToken();
  const currentUserId = token ? getUserIdFromToken(token) : null;

  // Client-side filtering by search input
  const searchInput = document.getElementById("userSearch");
  const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : "";
  const filteredUsers = searchTerm 
    ? users.filter(user => {
        const name = (user.name || "").toLowerCase();
        const email = (user.email || "").toLowerCase();
        const id = (user.id || user._id || "").toString().toLowerCase();
        return name.includes(searchTerm) || email.includes(searchTerm) || id.includes(searchTerm);
      })
    : users;

  if (filteredUsers.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; padding: 20px;">
          <div class="empty-state">
            <i class="ri-user-line"></i>
            <p>ユーザーが見つかりません</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filteredUsers.map(user => {
    const createdAt = user.createdAt 
      ? new Date(user.createdAt).toLocaleDateString("ja-JP")
      : "-";
    
    const stats = user.stats || {};
    const flightsCount = stats.flights || 0;
    const maintenancesCount = stats.maintenances || 0;
    const role = user.role || "user";
    const roleDisplay = role === "admin" ? "管理者" : "ユーザー";
    
    // Escape HTML to prevent XSS
    const escapeHtml = (str) => {
      if (!str || str === "-") return "-";
      const div = document.createElement("div");
      div.textContent = String(str);
      return div.innerHTML;
    };

    const userId = user.id || user._id || "-";
    const userName = escapeHtml(user.name || "-");
    const userEmail = escapeHtml(user.email || "-");
    const safeUserName = (user.name || user.email || "ユーザー").replace(/'/g, "&#39;").replace(/"/g, "&quot;");
    const safeUserEmail = (user.email || "").replace(/'/g, "&#39;").replace(/"/g, "&quot;");
    const sid = String(userId);
    const paymentSummary = userPaymentSummaryById.get(sid);
    const publishStatus = role === "admin" ? "" : resolveAdminUserPublishStatus(sid, paymentSummary, user);
    const isTemporarilyLocked = publishStatus === "stopped";
    const stoppedLabel = isTemporarilyLocked
      ? `<span class="user-stopped-badge">停止中</span>`
      : "";
    
    // Check if this is the current logged-in admin
    const isCurrentUser = currentUserId && String(userId) === String(currentUserId);
    
    // Hide edit/delete buttons for admin users (管理者)
    const editButton = role === "admin"
      ? ''
      : `<button class="btn btn-sm btn-edit-user" onclick="toggleEditUser('${String(userId).replace(/'/g, "&#39;")}')">
          編集
         </button>`;
    
    const deleteButton = role === "admin" 
      ? ''
      : `<button class="btn btn-sm btn-delete-user" onclick="deleteUser('${String(userId).replace(/'/g, "&#39;")}', '${safeUserName}')">
          削除
         </button>`;
    
    // Login as button - show for all users except current admin
    const loginAsButton = isCurrentUser
      ? ''
      : `<button class="btn btn-sm btn-login-as" onclick="loginAsUser('${String(userId).replace(/'/g, "&#39;")}', '${safeUserEmail}', '${safeUserName}')" title="${isTemporarilyLocked ? "一時停止中のアカウントです" : "ユーザーとしてログイン"}">
          ログイン
         </button>`;
    let paymentInner = "";
    if (role === "admin") {
      paymentInner = `<span class="user-payment-none" title="管理者アカウントは契約プランの表示対象外です">なし</span>`;
    } else if (userPaymentsHydrateState === "loading") {
      paymentInner = `<span class="user-payment-plan-loading"><i class="ri-loader-4-line spin"></i> 読み込み中…</span>`;
    } else if (userPaymentsHydrateState === "error") {
      paymentInner = `<span class="user-payment-none">なし</span>`;
    } else {
      const sum = userPaymentSummaryById.get(sid);
      const livePlanLabel = planLabelFromOrdersForUserList(userPaymentOrdersById.get(sid));
      if (sum?.error) {
        paymentInner = `<span class="user-payment-none">なし</span>`;
      } else if (livePlanLabel) {
        paymentInner = `<span class="user-payment-plan-text">${escapeHtml(livePlanLabel)}</span>`;
      } else {
        paymentInner = `<span class="user-payment-none">なし</span>`;
      }
    }
    const paymentCell = `<td class="user-payment-col"><div class="user-payment-plan-wrap">${paymentInner}</div></td>`;
    
    // Inline editing for name and email (not for admin) - initially not editable
    const nameCell = role === "admin"
      ? userName
      : `<div class="user-name-with-status${isTemporarilyLocked ? " is-stopped" : ""}">
          <span class="editable-cell" data-field="name" data-user-id="${String(userId).replace(/'/g, "&#39;")}" data-editing="false">${userName}</span>${stoppedLabel}
        </div>`;
    
    const emailCell = role === "admin"
      ? userEmail
      : `<span class="editable-cell" data-field="email" data-user-id="${String(userId).replace(/'/g, "&#39;")}" data-editing="false">${userEmail}</span>`;
    
    const saveButton = role === "admin"
      ? ''
      : `<button class="btn btn-sm btn-success" onclick="saveUserChanges('${String(userId).replace(/'/g, "&#39;")}')" style="display: none;" id="saveUserBtn-${String(userId).replace(/'/g, "&#39;")}">
           <i class="ri-save-line"></i> 保存
         </button>`;
    
    const cancelButton = role === "admin"
      ? ''
      : `<button class="btn btn-sm btn-secondary" onclick="cancelUserChanges('${String(userId).replace(/'/g, "&#39;")}')" style="display: none;" id="cancelUserBtn-${String(userId).replace(/'/g, "&#39;")}">
           キャンセル
         </button>`;
    
    const togglePublishButton = role === "admin"
      ? ''
      : `<button type="button" class="btn btn-sm ${publishStatus === "stopped" ? "btn-republish-user" : "btn-stop-user"}" id="togglePublishBtn-${sid.replace(/'/g, "&#39;")}" onclick="toggleUserPublishStatus('${sid.replace(/'/g, "&#39;")}')">
          ${publishStatus === "stopped" ? "再公開" : "停止"}
         </button>`;
    
    // Keep count columns visually aligned whether "詳細" is shown or not
    const flightsDetail = flightsCount > 0
      ? `<a href="javascript:void(0)" onclick="showUserFlights('${String(userId).replace(/'/g, "&#39;")}', '${escapeHtml(userName)}')" style="color: #28a745; text-decoration: underline; cursor: pointer; font-size: 13px; font-weight: 500; white-space: nowrap;" title="ユーザーの飛行記録を表示">詳細</a>`
      : `<span class="count-detail-placeholder">詳細</span>`;
    const flightsCountCell = `<div class="count-with-detail"><span>${flightsCount}</span>${flightsDetail}</div>`;
    
    // Keep count columns visually aligned whether "詳細" is shown or not
    const maintenancesDetail = maintenancesCount > 0
      ? `<a href="javascript:void(0)" onclick="showUserMaintenance('${String(userId).replace(/'/g, "&#39;")}', '${escapeHtml(userName)}')" style="color: #28a745; text-decoration: underline; cursor: pointer; font-size: 13px; font-weight: 500; white-space: nowrap;" title="ユーザーの点検記録を表示">詳細</a>`
      : `<span class="count-detail-placeholder">詳細</span>`;
    const maintenancesCountCell = `<div class="count-with-detail"><span>${maintenancesCount}</span>${maintenancesDetail}</div>`;
    
    return `
      <tr data-user-id="${String(userId).replace(/'/g, "&#39;")}">
        <td>${escapeHtml(userId)}</td>
        <td>${nameCell}</td>
        <td>${emailCell}</td>
        <td><span class="badge-soft">${roleDisplay}</span></td>
        <td>${flightsCountCell}</td>
        <td>${maintenancesCountCell}</td>
        <td>${createdAt}</td>
        ${paymentCell}
        <td>
          <div class="action-buttons">
            ${editButton}
            ${saveButton}
            ${cancelButton}
            ${loginAsButton}
            ${togglePublishButton}
            ${deleteButton}
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

function resetUserPaymentForm() {
  ["userPaymentFieldStatus", "userPaymentFieldPlanType", "userPaymentFieldAccountType", "userPaymentFieldPaymentMethod", "userPaymentFieldAutoRenew", "userPaymentFieldPeriodEndAt"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  const ta = document.getElementById("userPaymentFieldExtraJson");
  if (ta) ta.value = "";
}

function escapePaymentCell(v) {
  if (v == null || v === "") return "—";
  if (typeof v === "object") {
    try {
      const s = JSON.stringify(v);
      const d = document.createElement("div");
      d.textContent = s;
      return d.innerHTML;
    } catch {
      return "—";
    }
  }
  const s = String(v);
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

function extractPaymentMethodOptionsFromData(data) {
  if (!data || typeof data !== "object") return [];
  const direct = /** @type {Record<string, unknown>} */ (data).paymentMethodOptions;
  if (Array.isArray(direct)) return direct.map((x) => normalizePaymentMethod(x)).filter(Boolean);
  return [];
}

/**
 * orders / payments.latestPaid / payment / subscription / user ネストなどを統合
 * @param {unknown} data
 * @returns {{ orders: Record<string, unknown>[], paymentMethodOptions?: string[], meta?: { total?: number, limit?: number, offset?: number }, raw: unknown }}
 */
function normalizePaymentsList(data) {
  const optionCandidates = extractPaymentMethodOptionsFromData(data);
  if (data == null) return { orders: [], paymentMethodOptions: optionCandidates, raw: data };
  if (Array.isArray(data)) {
    return { orders: data.map((o) => (typeof o === "object" && o ? { ...o } : {})), paymentMethodOptions: optionCandidates, raw: data };
  }
  if (typeof data !== "object") return { orders: [], paymentMethodOptions: optionCandidates, raw: data };

  const d = /** @type {Record<string, unknown>} */ (data);

  /** @type {Record<string, unknown>[]} */
  const merged = [];
  /** @type {{ total?: number, limit?: number, offset?: number } | undefined} */
  let meta;

  const orderListKeys = ["orders", "paymentOrders", "payment_orders"];
  for (const key of orderListKeys) {
    const arr = d[key];
    if (!Array.isArray(arr) || !arr.length) continue;
    const rootSubscriptionPlan = d.subscriptionPlan ?? d.subscription_plan;
    arr.forEach((row) => {
      if (!row || typeof row !== "object") return;
      merged.push({
        ...row,
        subscriptionPlan: row.subscriptionPlan ?? row.subscription_plan ?? rootSubscriptionPlan ?? null,
        paymentMethod: row.paymentMethod ?? row.payment_method ?? d.paymentMethod ?? d.payment_method ?? null,
        _slot: row._slot || key,
      });
    });
    meta = { total: d.total, limit: d.limit, offset: d.offset };
    break;
  }

  if (Array.isArray(d.items) && d.items.length) {
    d.items.forEach((row) => {
      if (typeof row === "object" && row) {
        merged.push({ .../** @type {Record<string, unknown>} */ (row), _slot: "item" });
      }
    });
  }

  const payRoot = d.payments;
  if (payRoot && typeof payRoot === "object") {
    const p = /** @type {{ latestPaid?: Record<string, unknown>, latestPending?: Record<string, unknown> }} */ (payRoot);
    if (p.latestPaid && typeof p.latestPaid === "object") {
      merged.push({ ...p.latestPaid, _slot: "latestPaid" });
    }
    if (p.latestPending && typeof p.latestPending === "object") {
      merged.push({ ...p.latestPending, _slot: "latestPending" });
    }
  }

  if (d.payment && typeof d.payment === "object") {
    merged.push({ .../** @type {Record<string, unknown>} */ (d.payment), _slot: "legacyPayment" });
  }

  const sub = d.subscription;
  if (sub && typeof sub === "object") {
    const s = /** @type {Record<string, unknown>} */ (sub);
    merged.push({
      ...s,
      _slot: "subscription",
      periodEndAt: s.periodEndAt ?? s.currentPeriodEnd ?? s.endsAt,
      planType: s.planType ?? s.interval,
      accountType: s.accountType,
    });
  }

  if (merged.length) {
    return { orders: dedupePaymentOrders(merged), paymentMethodOptions: optionCandidates, meta, raw: data };
  }

  if (d.data != null && d.data !== data) {
    const inner = normalizePaymentsList(d.data);
    if (inner.orders.length) {
      return {
        orders: inner.orders,
        paymentMethodOptions: [...new Set([...(inner.paymentMethodOptions || []), ...optionCandidates])],
        meta: inner.meta,
        raw: data,
      };
    }
  }

  if (d.user && typeof d.user === "object") {
    const inner = normalizePaymentsList(d.user);
    if (inner.orders.length) {
      return {
        orders: inner.orders,
        paymentMethodOptions: [...new Set([...(inner.paymentMethodOptions || []), ...optionCandidates])],
        meta: inner.meta,
        raw: data,
      };
    }
  }

  if (d.result != null && d.result !== data) {
    const inner = normalizePaymentsList(d.result);
    if (inner.orders.length) {
      return {
        orders: inner.orders,
        paymentMethodOptions: [...new Set([...(inner.paymentMethodOptions || []), ...optionCandidates])],
        meta: inner.meta,
        raw: data,
      };
    }
  }

  return { orders: [], paymentMethodOptions: optionCandidates, raw: data };
}

function renderPaymentsTable(orders) {
  if (!orders.length) {
    return '<p class="user-payment-loading">決済レコードがありません</p>';
  }
  const cols = [
    { key: "_slot", label: "区分" },
    { key: "cod", label: "cod" },
    { key: "orderCod", label: "orderCod" },
    { key: "status", label: "status" },
    { key: "planType", label: "planType" },
    { key: "accountType", label: "accountType" },
    { key: "paymentMethod", label: "paymentMethod" },
    { key: "expectedAmount", label: "expectedAmount" },
    { key: "am", label: "am" },
    { key: "paidAt", label: "paidAt" },
    { key: "periodStartAt", label: "periodStart" },
    { key: "periodEndAt", label: "periodEnd" },
    { key: "gid", label: "gid" },
  ];
  const header = `<thead><tr>${cols.map((c) => `<th>${escapePaymentCell(c.label)}</th>`).join("")}</tr></thead>`;
  const rows = orders
    .map((o) => {
      return `<tr>${cols.map((c) => `<td>${escapePaymentCell(o[c.key])}</td>`).join("")}</tr>`;
    })
    .join("");
  return `<table class="user-payment-table">${header}<tbody>${rows}</tbody></table>`;
}

function escapeJsonPre(obj) {
  try {
    const s = JSON.stringify(obj, null, 2);
    const d = document.createElement("div");
    d.textContent = s;
    return d.innerHTML;
  } catch {
    const d = document.createElement("div");
    d.textContent = String(obj);
    return d.innerHTML;
  }
}

async function fetchAndRenderUserPaymentModalBody(userId) {
  const body = document.getElementById("userPaymentModalBody");
  if (!body) return;

  body.innerHTML = `<p class="user-payment-loading"><i class="ri-loader-4-line spin"></i> 読み込み中...</p>`;

  try {
    const { orders, meta, raw } = await fetchUserPaymentsData(userId);
    let html = "";
    if (meta && (meta.total != null || meta.limit != null || meta.offset != null)) {
      html += `<p style="margin:0 0 8px;font-size:0.85rem;color:#64748b">total: ${meta.total ?? "—"} · limit: ${meta.limit ?? "—"} · offset: ${meta.offset ?? "—"}</p>`;
    }
    if (orders.length) {
      html += renderPaymentsTable(orders);
    } else {
      html += `<pre class="user-payment-json">${escapeJsonPre(raw)}</pre>`;
    }
    body.innerHTML = html;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "取得に失敗しました";
    if (msg === "ログインが必要です") {
      body.innerHTML = `<p class="user-payment-loading" style="color:#b91c1c">ログインが必要です</p>`;
    } else {
      body.innerHTML = `<p class="user-payment-loading" style="color:#b91c1c">${escapePaymentCell(msg)}</p>`;
    }
  }
}

window.openUserPaymentModal = async function (userId, displayName, email) {
  userPaymentModalUserId = userId;
  const modal = document.getElementById("userPaymentModal");
  const sub = document.getElementById("userPaymentModalSub");
  if (!modal) return;
  if (sub) {
    sub.textContent = `${displayName || "—"} · ${email || "—"} · ID: ${userId}`;
  }
  resetUserPaymentForm();
  renderUserPaymentMethodFieldOptions();
  modal.classList.add("show");
  await fetchAndRenderUserPaymentModalBody(userId);
};

window.closeUserPaymentModal = function () {
  document.getElementById("userPaymentModal")?.classList.remove("show");
  userPaymentModalUserId = null;
};

window.saveUserPaymentFromModal = async function () {
  const userId = userPaymentModalUserId;
  if (!userId) return;
  const token = getToken();
  if (!token) {
    showToast("ログインが必要です", "error");
    return;
  }

  /** @type {Record<string, unknown>} */
  const payload = {};
  const st = document.getElementById("userPaymentFieldStatus")?.value;
  if (st) payload.status = st;
  const pt = document.getElementById("userPaymentFieldPlanType")?.value;
  if (pt) payload.planType = pt;
  const at = document.getElementById("userPaymentFieldAccountType")?.value;
  if (at) payload.accountType = at;
  const pm = normalizePaymentMethod(document.getElementById("userPaymentFieldPaymentMethod")?.value);
  if (pm) payload.paymentMethod = pm;
  const ar = document.getElementById("userPaymentFieldAutoRenew")?.value;
  if (ar === "true") payload.autoRenew = true;
  if (ar === "false") payload.autoRenew = false;
  const pe = document.getElementById("userPaymentFieldPeriodEndAt")?.value;
  const peIso = localDatetimeValueToIso(pe);
  if (pe && !peIso) {
    showToast("有効期限の形式が正しくありません", "error");
    return;
  }
  if (peIso) {
    payload.periodEndAt = peIso;
    payload.currentPeriodEnd = peIso;
    payload.endsAt = peIso;
  }
  enrichPaymentPayloadForBackend(payload, String(pt || ""), String(at || ""));
  const extra = document.getElementById("userPaymentFieldExtraJson")?.value?.trim();
  if (extra) {
    try {
      Object.assign(payload, JSON.parse(extra));
    } catch {
      showToast("追加JSONの形式が正しくありません", "error");
      return;
    }
  }
  if (Object.keys(payload).length === 0) {
    showToast("更新する項目を選択またはJSONを入力してください", "warning");
    return;
  }

  const btn = document.getElementById("userPaymentSaveBtn");
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`${API_URL}/api/user/users/${encodeURIComponent(userId)}/payment`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || data.error || `HTTP ${res.status}`);
    }
    showToast("更新しました", "success");
    await fetchAndRenderUserPaymentModalBody(userId);
    await refreshSingleUserPaymentSummary(userId);
    renderUsers();
    renderPaymentsDetailTab();
  } catch (e) {
    const msg = e instanceof Error ? e.message : "更新に失敗しました";
    showToast(msg, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.filterUsers = function() {
  // Client-side filtering
  renderUsers();
};

window.refreshUsers = function() {
  loadUsers();
};

window.openAutoCreateUserModal = function () {
  resetAutoCreateUserForm();
  const modal = document.getElementById("autoCreateUserModal");
  if (modal) modal.classList.add("show");
};

window.closeAutoCreateUserModal = function () {
  const modal = document.getElementById("autoCreateUserModal");
  if (modal) modal.classList.remove("show");
};

window.generateAutoCreateUserEmail = function () {
  const nameInput = document.getElementById("autoCreateUserName");
  const emailInput = document.getElementById("autoCreateUserEmail");
  if (!emailInput) return;
  const baseRaw = String(nameInput?.value ?? "").trim().toLowerCase();
  const base = baseRaw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
  const localPart = `${base || "aerolog.user"}.${Date.now().toString().slice(-6)}.${randomAlphaNumeric(4)}`;
  emailInput.value = `${localPart}@gmail.com`;
};

window.generateAutoCreateUserPassword = function () {
  const passwordInput = document.getElementById("autoCreateUserPassword");
  if (!passwordInput) return;
  passwordInput.value = generateAdminPassword(12);
};

window.submitAutoCreateUser = async function () {
  const token = getToken();
  if (!token) {
    showToast("認証エラー。再ログインしてください。", "error");
    return;
  }

  const name = String(document.getElementById("autoCreateUserName")?.value ?? "").trim();
  const email = String(document.getElementById("autoCreateUserEmail")?.value ?? "").trim().toLowerCase();
  const password = String(document.getElementById("autoCreateUserPassword")?.value ?? "").trim();
  const paymentMethod = normalizePaymentMethod(document.getElementById("autoCreateUserPaymentMethod")?.value ?? "");
  const accountType = String(document.getElementById("autoCreateUserAccountType")?.value ?? "").trim().toLowerCase();
  const planType = String(document.getElementById("autoCreateUserPlanType")?.value ?? "").trim().toLowerCase();
  const periodEndAtRaw = String(document.getElementById("autoCreateUserPeriodEndAt")?.value ?? "").trim();
  const periodEndAt = localDatetimeValueToIso(periodEndAtRaw);

  if (!name || !email || !password) {
    showAlert("名前・Gmail・パスワードを入力してください。", "入力エラー", "warning");
    return;
  }
  if (!email.endsWith("@gmail.com")) {
    showAlert("Gmailアドレスを入力してください（@gmail.com）。", "入力エラー", "warning");
    return;
  }
  if (password.length < 6) {
    showAlert("パスワードは6文字以上にしてください。", "入力エラー", "warning");
    return;
  }
  if (!AUTO_CREATE_ALLOWED_METHODS.has(paymentMethod)) {
    showAlert("決済方法は「決済免除」または「銀行振込」のみ選択できます。", "入力エラー", "warning");
    return;
  }
  if (accountType !== "personal" && accountType !== "company") {
    showAlert("契約種別（個人 / 法人）を選択してください。", "入力エラー", "warning");
    return;
  }
  if (planType !== "monthly" && planType !== "yearly") {
    showAlert("支払い周期（月額払い / 年額払い）を選択してください。", "入力エラー", "warning");
    return;
  }
  if (!periodEndAt) {
    showAlert("有効期限（thời hạn）を選択してください。", "入力エラー", "warning");
    return;
  }

  const submitBtn = document.getElementById("autoCreateUserSubmitBtn");
  if (submitBtn) submitBtn.disabled = true;
  try {
    const createRes = await fetch(`${API_URL}/api/users/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ name, email, password }),
    });
    const createData = await createRes.json().catch(() => ({}));
    if (!createRes.ok) {
      throw new Error(createData.message || createData.error || `アカウント作成に失敗しました (${createRes.status})`);
    }

    const createdUserId =
      createData?.user?.id ??
      createData?.user?._id ??
      createData?.id ??
      createData?._id ??
      createData?.userId ??
      null;

    if (createdUserId) {
      const paymentRes = await fetch(`${API_URL}/api/user/users/${encodeURIComponent(String(createdUserId))}/payment`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ paymentMethod, accountType, planType, periodEndAt }),
      });
      if (!paymentRes.ok) {
        const paymentData = await paymentRes.json().catch(() => ({}));
        throw new Error(paymentData.message || paymentData.error || `決済情報更新に失敗しました (${paymentRes.status})`);
      }
    }

    showToast("ユーザーアカウントを作成しました", "success");
    closeAutoCreateUserModal();
    loadUsers();
  } catch (error) {
    console.error("Error auto creating user:", error);
    showToast(error.message || "アカウント作成に失敗しました", "error");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
};

// Toggle edit mode for user
window.toggleEditUser = function(userId) {
  const row = document.querySelector(`tr[data-user-id="${userId}"]`);
  if (!row) return;
  
  const cells = row.querySelectorAll('.editable-cell[data-user-id="' + userId + '"]');
  const isEditing = cells[0]?.getAttribute('data-editing') === 'true';
  
  cells.forEach(cell => {
    if (isEditing) {
      // Disable editing
      cell.setAttribute('contenteditable', 'false');
      cell.setAttribute('data-editing', 'false');
      cell.style.cursor = '';
    } else {
      // Enable editing - only cursor
      // Save original values before editing
      const field = cell.getAttribute('data-field');
      cell.setAttribute('data-original-value', cell.textContent);
      cell.setAttribute('contenteditable', 'true');
      cell.setAttribute('data-editing', 'true');
      cell.style.cursor = 'text';
    }
  });
  
  // Highlight entire row when editing
  if (isEditing) {
    row.classList.remove('row-editing');
  } else {
    row.classList.add('row-editing');
  }
  
  // Toggle edit, save, cancel, and delete buttons
  const editBtn = row.querySelector('button[onclick*="toggleEditUser"]');
  const saveBtn = document.getElementById(`saveUserBtn-${userId}`);
  const cancelBtn = document.getElementById(`cancelUserBtn-${userId}`);
  const deleteBtn = row.querySelector('button[onclick*="deleteUser"]');
  
  if (isEditing) {
    if (editBtn) {
      editBtn.style.display = 'inline-flex';
    }
    if (saveBtn) {
      saveBtn.style.display = 'none';
    }
    if (cancelBtn) {
      cancelBtn.style.display = 'none';
    }
    if (deleteBtn) {
      deleteBtn.style.display = 'inline-flex';
    }
  } else {
    if (editBtn) {
      editBtn.style.display = 'none';
    }
    if (saveBtn) {
      saveBtn.style.display = 'inline-flex';
    }
    if (cancelBtn) {
      cancelBtn.style.display = 'inline-flex';
    }
    if (deleteBtn) {
      deleteBtn.style.display = 'none';
    }
  }
};

// Cancel user changes
window.cancelUserChanges = function(userId) {
  const row = document.querySelector(`tr[data-user-id="${userId}"]`);
  if (!row) return;
  
  // Restore original values
  const cells = row.querySelectorAll('.editable-cell[data-user-id="' + userId + '"]');
  cells.forEach(cell => {
    const originalValue = cell.getAttribute('data-original-value');
    if (originalValue !== null) {
      cell.textContent = originalValue;
    }
  });
  
  // Disable editing mode
  toggleEditUser(userId);
};

// Save all user changes
window.saveUserChanges = async function(userId) {
  const row = document.querySelector(`tr[data-user-id="${userId}"]`);
  if (!row) return;
  
  const nameCell = row.querySelector('.editable-cell[data-field="name"]');
  const emailCell = row.querySelector('.editable-cell[data-field="email"]');
  
  if (!nameCell || !emailCell) return;
  
  const name = nameCell.textContent.trim();
  const email = emailCell.textContent.trim();
  
  if (!name || !email) {
    showAlert("名前とメールを入力してください", "注意", "warning");
    return;
  }
  
  const token = getToken();
  if (!token) return;
  
  try {
    const res = await fetch(`${API_URL}/api/user/users/${userId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ name, email })
    });
    
    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }
    
    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      showToast(data.message || "アクセスが拒否されました", "error");
      return;
    }
    
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || data.error || "更新に失敗しました");
    }
    
    // Update local data
    const user = allUsers.find(u => (u.id || u._id) === userId);
    if (user) {
      user.name = name;
      user.email = email;
    }
    
    showToast("更新しました", "success");
    
    // Disable editing mode
    toggleEditUser(userId);
  } catch (error) {
    console.error("Error updating user:", error);
    showToast(error.message || "更新に失敗しました", "error");
  }
};


window.deleteUser = function(userId, userName) {
  currentDeleteId = userId;
  currentDeleteType = "user";
  document.getElementById("deleteModalMessage").textContent = 
    `ユーザー「${userName}」を削除しますか？この操作は取り消せません。`;
  document.getElementById("deleteModal").classList.add("show");
};

// Login as another user (Admin only)
window.loginAsUser = async function(userId, userEmail, userName) {
  const uid = String(userId);
  const userRecord = allUsers.find((u) => String(u.id || u._id) === uid);
  const publishStatus = resolveAdminUserPublishStatus(uid, userPaymentSummaryById.get(uid), userRecord);
  if (publishStatus === "stopped") {
    showToast("このアカウントは一時停止中のため、一時的にロックされています。", "warning");
    return;
  }
  const ok = await showConfirm(`ユーザー「${userName}」としてログインしますか？`, "ログインの確認", {
    confirmText: "ログイン",
    confirmClass: "btn-alert-primary"
  });
  if (!ok) return;

  const token = getToken();
  if (!token) {
    showToast("認証エラー。再ログインしてください。", "error");
    return;
  }

  try {
    // Call login-as endpoint
    const res = await fetch(`${API_URL}/api/user/users/${userId}/login-as`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      }
    });

    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }

    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      showToast(data.message || "管理者権限が必要です", "error");
      return;
    }

    if (res.ok) {
      const data = await res.json();
      const newToken = data.token || data.accessToken;
      
      if (newToken) {
        // Import authUtils to save auth data
        const { saveAuthData } = await import("/features/shared/authUtils.js");
        saveAuthData(newToken, data.user || { name: userName, email: userEmail });
        
        showToast(`ユーザー「${userName}」としてログインしました`, "success");
        setTimeout(() => {
          window.location.href = "/home";
        }, 1000);
        return;
      }
    }

    // Handle other error responses
    const errorData = await res.json().catch(() => ({}));
    showToast(errorData.message || errorData.error || "ログインに失敗しました", "error");
    
  } catch (error) {
    console.error("Error logging in as user:", error);
    showToast("ログイン中にエラーが発生しました: " + error.message, "error");
  }
};

// ============================================================
// FLIGHTS MANAGEMENT
// ============================================================

let allFlights = [];
let currentFlightPage = 1;
const flightsPerPage = 20;
let filteredUserId = null; // For filtering flights by user

async function loadFlights() {
  const tbody = document.getElementById("flightsTableBody");
  if (!tbody) return;

  const token = getToken();
  if (!token) {
    window.location.href = "/login";
    return;
  }

  try {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; padding: 20px;">
          <i class="ri-loader-4-line spin"></i> 読み込み中...
        </td>
      </tr>
    `;

    const res = await fetch(`${API_URL}/api/flights`, {
      headers: { Authorization: `Bearer ${token}` }
    });

    // Handle authentication errors
    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }

    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      throw new Error(errorData.message || errorData.error || "飛行記録取得エラー");
    }

    const data = await res.json();
    allFlights = Array.isArray(data) ? data : (data.flights || []);

    // Sort by takeoff time (newest first)
    allFlights.sort((a, b) => {
      const timeA = a.takeoffTime ? new Date(a.takeoffTime).getTime() : 0;
      const timeB = b.takeoffTime ? new Date(b.takeoffTime).getTime() : 0;
      return timeB - timeA;
    });

    currentFlightPage = 1;
    renderFlights();
  } catch (error) {
    console.error("Error loading flights:", error);
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; padding: 20px; color: red;">
          エラー: ${error.message}
        </td>
      </tr>
    `;
  }
}

// Helper function to get user name from userId
function getUserName(userId) {
  if (!userId) return "-";
  
  // Try to find in allUsers array
  const user = allUsers.find(u => String(u.id || u._id) === String(userId));
  if (user && user.name) {
    return user.name;
  }
  
  return userId; // Fallback to userId if name not found
}

function renderFlights(flights = allFlights) {
  const tbody = document.getElementById("flightsTableBody");
  if (!tbody) return;

  // Client-side filtering by search input and date range
  const searchInput = document.getElementById("flightSearch");
  const startDateInput = document.getElementById("flightStartDate");
  const endDateInput = document.getElementById("flightEndDate");
  
  const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : "";
  const startDate = startDateInput ? startDateInput.value : "";
  const endDate = endDateInput ? endDateInput.value : "";
  
  const filteredFlights = flights.filter(flight => {
    // Filter by userId if set
    if (filteredUserId) {
      const flightUserId = flight.userId || flight.User?.id || flight.user?.id || flight.user?._id;
      if (String(flightUserId) !== String(filteredUserId)) {
        return false;
      }
    }
    // Search filter
    if (searchTerm) {
      const flightId = (flight.flightId || flight.id || flight._id || "").toString().toLowerCase();
      const userId = (flight.userId || flight.User?.id || flight.user?.id || flight.user?._id || "").toString().toLowerCase();
      const pilot = (flight.Pilot?.fullName || flight.pilot || "").toLowerCase();
      const drone = (flight.drone || "").toLowerCase();
      const purpose = (flight.purpose || "").toLowerCase();
      const location = (flight.location || "").toLowerCase();
      
      const matchesSearch = flightId.includes(searchTerm) || 
                           userId.includes(searchTerm) ||
                           pilot.includes(searchTerm) ||
                           drone.includes(searchTerm) ||
                           purpose.includes(searchTerm) ||
                           location.includes(searchTerm);
      
      if (!matchesSearch) return false;
    }
    
    // Date range filter
    if (startDate || endDate) {
      const takeoffTime = flight.takeoffTime ? new Date(flight.takeoffTime) : null;
      if (!takeoffTime) return false;
      
      if (startDate) {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        if (takeoffTime < start) return false;
      }
      
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        if (takeoffTime > end) return false;
      }
    }
    
    return true;
  });
  
  // Pagination
  const totalPages = Math.ceil(filteredFlights.length / flightsPerPage);
  const start = (currentFlightPage - 1) * flightsPerPage;
  const end = start + flightsPerPage;
  const paginatedFlights = filteredFlights.slice(start, end);

    if (paginatedFlights.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align: center; padding: 20px;">
            <div class="empty-state">
              <i class="ri-flight-takeoff-line"></i>
              <p>飛行記録が見つかりません</p>
            </div>
          </td>
        </tr>
      `;
      renderFlightsPagination(0, 0);
      return;
    }

  tbody.innerHTML = paginatedFlights.map(flight => {
    // Use flightId (UUID) for API calls, fallback to id/_id for display
    const flightId = flight.flightId || flight.id || flight._id || "-";
    const userId = flight.userId || flight.User?.id || flight.user?.id || flight.user?._id || "-";
    const userName = flight.User?.name || flight.user?.name || getUserName(userId);
    
    // Format datetime for input (YYYY-MM-DDTHH:mm)
    const formatDateTime = (dateStr) => {
      if (!dateStr) return "";
      const date = new Date(dateStr);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, "0");
      const day = String(date.getDate()).padStart(2, "0");
      const hours = String(date.getHours()).padStart(2, "0");
      const minutes = String(date.getMinutes()).padStart(2, "0");
      return `${year}-${month}-${day}T${hours}:${minutes}`;
    };
    
    const formatDateTimeDisplay = (dateStr) => {
      if (!dateStr) return "-";
      return new Date(dateStr).toLocaleString("ja-JP");
    };

    const pilot = flight.Pilot?.fullName || flight.pilot || "";
    const drone = flight.Drone?.droneName || flight.drone || "";
    const droneId = flight.Drone?.id || flight.droneId || "";
    const purpose = flight.purpose || "";
    const location = flight.location || "";
    const takeoffTime = formatDateTime(flight.takeoffTime);
    const landTime = formatDateTime(flight.landTime);
    const takeoffTimeDisplay = formatDateTimeDisplay(flight.takeoffTime);
    const landTimeDisplay = formatDateTimeDisplay(flight.landTime);

    // Escape HTML to prevent XSS
    const escapeHtml = (str) => {
      if (!str || str === "-") return "-";
      const div = document.createElement("div");
      div.textContent = String(str);
      return div.innerHTML;
    };

    return `
      <tr data-flight-id="${flightId}">
        <td>${flightId}</td>
        <td>${escapeHtml(userName)}</td>
        <td class="cell-readonly">${escapeHtml(pilot || "-")}</td>
        <td>
          <span class="editable-cell" data-field="drone" data-flight-id="${flightId}" data-drone-id="${escapeHtml(droneId)}" data-editing="false">${drone || "-"}</span>
        </td>
        <td>
          <span class="editable-cell" data-field="purpose" data-flight-id="${flightId}" data-editing="false">${purpose || "-"}</span>
        </td>
        <td>
          <span class="editable-cell" data-field="location" data-flight-id="${flightId}" data-editing="false">${location || "-"}</span>
        </td>
        <td>
          <span class="editable-cell" data-field="takeoffTime" data-flight-id="${flightId}" data-editing="false">${escapeHtml(takeoffTimeDisplay)}</span>
          <input type="datetime-local" class="editable-input" data-field="takeoffTime" data-flight-id="${flightId}" value="${takeoffTime}" data-editing="false" step="60" style="display: none; width: 100%; padding: 4px 8px; border: 1px solid #ddd; border-radius: 4px;">
        </td>
        <td>
          <span class="editable-cell" data-field="landTime" data-flight-id="${flightId}" data-editing="false">${escapeHtml(landTimeDisplay)}</span>
          <input type="datetime-local" class="editable-input" data-field="landTime" data-flight-id="${flightId}" value="${landTime}" data-editing="false" step="60" style="display: none; width: 100%; padding: 4px 8px; border: 1px solid #ddd; border-radius: 4px;">
        </td>
        <td>
          <div class="action-buttons">
            <button class="btn btn-sm btn-edit-user" onclick="toggleEditFlight('${flightId}')">
              編集
            </button>
            <button class="btn btn-sm btn-success" onclick="saveFlightChanges('${flightId}')" style="display: none;" id="saveFlightBtn-${flightId}">
              <i class="ri-save-line"></i> 保存
            </button>
            <button class="btn btn-sm btn-secondary" onclick="cancelFlightChanges('${flightId}')" style="display: none;" id="cancelFlightBtn-${flightId}">
              キャンセル
            </button>
            <button class="btn btn-sm btn-danger" onclick="deleteFlight('${flightId}')">
              削除
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  renderFlightsPagination(filteredFlights.length, totalPages);
}

function renderFlightsPagination(total, totalPages) {
  const pagination = document.getElementById("flightsPagination");
  if (!pagination) return;

  if (totalPages <= 1) {
    pagination.innerHTML = "";
    return;
  }

  let html = `<span style="margin-right: 12px;">全 ${total} 件</span>`;
  
  html += `<button onclick="goToFlightPage(1)" ${currentFlightPage === 1 ? "disabled" : ""}>
    <i class="ri-arrow-left-s-line"></i>
  </button>`;

  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= currentFlightPage - 2 && i <= currentFlightPage + 2)) {
      html += `<button class="${i === currentFlightPage ? "active" : ""}" onclick="goToFlightPage(${i})">${i}</button>`;
    } else if (i === currentFlightPage - 3 || i === currentFlightPage + 3) {
      html += `<span>...</span>`;
    }
  }

  html += `<button onclick="goToFlightPage(${totalPages})" ${currentFlightPage === totalPages ? "disabled" : ""}>
    <i class="ri-arrow-right-s-line"></i>
  </button>`;

  pagination.innerHTML = html;
}

window.goToFlightPage = function(page) {
  currentFlightPage = page;
  renderFlights();
};

window.filterFlights = function() {
  // Client-side filtering
  currentFlightPage = 1;
  renderFlights();
};

window.refreshFlights = function() {
  loadFlights();
};

// Toggle edit mode for flight
window.toggleEditFlight = function(flightId) {
  const row = document.querySelector(`tr[data-flight-id="${flightId}"]`);
  if (!row) return;
  
  const cells = row.querySelectorAll('.editable-cell[data-flight-id="' + flightId + '"]');
  const inputs = row.querySelectorAll('.editable-input[data-flight-id="' + flightId + '"]');
  const isEditing = cells[0]?.getAttribute('data-editing') === 'true';
  
  const timeFields = ['takeoffTime', 'landTime'];

  cells.forEach(cell => {
    const field = cell.getAttribute('data-field');
    if (isEditing) {
      cell.setAttribute('contenteditable', 'false');
      cell.setAttribute('data-editing', 'false');
      cell.style.cursor = '';
      if (timeFields.includes(field)) {
        cell.style.display = '';
        const input = row.querySelector(`.editable-input[data-field="${field}"]`);
        if (input) input.style.display = 'none';
      }
    } else {
      cell.setAttribute('data-original-value', cell.textContent);
      cell.setAttribute('data-editing', 'true');
      if (timeFields.includes(field)) {
        cell.setAttribute('contenteditable', 'false');
        cell.style.cursor = '';
        cell.style.display = 'none';
        const input = row.querySelector(`.editable-input[data-field="${field}"]`);
        if (input) {
          input.style.display = 'block';
          input.style.pointerEvents = 'auto';
          input.style.backgroundColor = '';
        }
      } else {
        cell.setAttribute('contenteditable', 'true');
        cell.style.cursor = 'text';
      }
    }
  });
  
  inputs.forEach(input => {
    const field = input.getAttribute('data-field');
    if (isEditing) {
      input.style.pointerEvents = 'none';
      input.style.backgroundColor = '#f5f5f5';
      input.setAttribute('data-editing', 'false');
      input.style.display = 'none';
      const displayCell = row.querySelector(`.editable-cell[data-field="${field}"]`);
      if (displayCell) displayCell.style.display = '';
    } else {
      input.setAttribute('data-original-value', input.value);
      input.style.pointerEvents = 'auto';
      input.style.backgroundColor = '';
      input.setAttribute('data-editing', 'true');
      const displayCell = row.querySelector(`.editable-cell[data-field="${field}"]`);
      if (displayCell) displayCell.style.display = 'none';
    }
  });
  
  // Highlight entire row when editing
  if (isEditing) {
    row.classList.remove('row-editing');
  } else {
    row.classList.add('row-editing');
  }
  
  // Toggle edit, save, cancel, and delete buttons
  const editBtn = row.querySelector('button[onclick*="toggleEditFlight"]');
  const saveBtn = document.getElementById(`saveFlightBtn-${flightId}`);
  const cancelBtn = document.getElementById(`cancelFlightBtn-${flightId}`);
  const deleteBtn = row.querySelector('button[onclick*="deleteFlight"]');
  
  if (isEditing) {
    if (editBtn) {
      editBtn.style.display = 'inline-flex';
    }
    if (saveBtn) {
      saveBtn.style.display = 'none';
    }
    if (cancelBtn) {
      cancelBtn.style.display = 'none';
    }
    if (deleteBtn) {
      deleteBtn.style.display = 'inline-flex';
    }
  } else {
    if (editBtn) {
      editBtn.style.display = 'none';
    }
    if (saveBtn) {
      saveBtn.style.display = 'inline-flex';
    }
    if (cancelBtn) {
      cancelBtn.style.display = 'inline-flex';
    }
    if (deleteBtn) {
      deleteBtn.style.display = 'none';
    }
  }
};

// Cancel flight changes
window.cancelFlightChanges = function(flightId) {
  const row = document.querySelector(`tr[data-flight-id="${flightId}"]`);
  if (!row) return;
  
  // Restore original values
  const cells = row.querySelectorAll('.editable-cell[data-flight-id="' + flightId + '"]');
  cells.forEach(cell => {
    const originalValue = cell.getAttribute('data-original-value');
    if (originalValue !== null) {
      cell.textContent = originalValue;
    }
  });
  
  const inputs = row.querySelectorAll('.editable-input[data-flight-id="' + flightId + '"]');
  inputs.forEach(input => {
    const originalValue = input.getAttribute('data-original-value');
    if (originalValue !== null) {
      input.value = originalValue;
    }
  });
  
  // Disable editing mode
  toggleEditFlight(flightId);
};

// Save all flight changes
window.saveFlightChanges = async function(flightId) {
  const row = document.querySelector(`tr[data-flight-id="${flightId}"]`);
  if (!row) return;
  
  const droneCell = row.querySelector('.editable-cell[data-field="drone"]');
  const purposeCell = row.querySelector('.editable-cell[data-field="purpose"]');
  const locationCell = row.querySelector('.editable-cell[data-field="location"]');
  const takeoffTimeInput = row.querySelector('.editable-input[data-field="takeoffTime"]');
  const landTimeInput = row.querySelector('.editable-input[data-field="landTime"]');
  
  if (!droneCell || !purposeCell || !locationCell || !takeoffTimeInput || !landTimeInput) return;
  
  // BE dùng pilotId (UUID), không có cột pilot - chỉ gửi các field BE hỗ trợ
  const updates = {
    drone: droneCell.textContent.trim() || undefined,
    purpose: purposeCell.textContent.trim() || undefined,
    location: locationCell.textContent.trim() || undefined
  };
  const droneIdVal = droneCell.dataset?.droneId?.trim();
  if (droneIdVal) updates.droneId = droneIdVal;
  else updates.droneId = null;
  
  if (takeoffTimeInput.value) {
    updates.takeoffTime = new Date(takeoffTimeInput.value).toISOString();
  }
  if (landTimeInput.value) {
    updates.landTime = new Date(landTimeInput.value).toISOString();
  }
  
  const token = getToken();
  if (!token) return;
  
  try {
    const res = await fetch(`${API_URL}/api/flights/${flightId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(updates)
    });
    
    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }
    
    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      showToast(data.message || "アクセスが拒否されました", "error");
      return;
    }
    
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || data.error || "更新に失敗しました");
    }
    
    const data = await res.json();
    // Cập nhật local từ response BE (đảm bảo hiển thị đúng dữ liệu đã lưu)
    const updatedFlight = data.flight;
    if (updatedFlight) {
      const idx = allFlights.findIndex(f => (f.flightId || f.id || f._id) === flightId);
      if (idx >= 0) allFlights[idx] = updatedFlight;
    }
    renderFlights(); // Re-render đã đưa về chế độ xem bình thường
    showToast("更新しました", "success");
  } catch (error) {
    console.error("Error updating flight:", error);
    showToast(error.message || "更新に失敗しました", "error");
  }
};


window.deleteFlight = function(flightId) {
  currentDeleteId = flightId;
  currentDeleteType = "flight";
  document.getElementById("deleteModalMessage").textContent = 
    `飛行記録 ID: ${flightId} を削除しますか？この操作は取り消せません。`;
  document.getElementById("deleteModal").classList.add("show");
};

// Delete all flights (Admin only)
window.deleteAllFlights = async function() {
  const ok = await showConfirm("すべての飛行記録を削除しますか？この操作は取り消せません。", "削除の確認");
  if (!ok) return;

  const token = getToken();
  if (!token) return;

  try {
    const res = await fetch(`${API_URL}/api/flights/delete`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` }
    });

    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }

    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      showToast(data.message || "管理者権限が必要です", "error");
      return;
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || data.error || "削除に失敗しました");
    }

    const data = await res.json();
    showToast(data.message || "すべての飛行記録を削除しました", "success");
    loadFlights();
  } catch (error) {
    console.error("Error deleting all flights:", error);
    showToast(error.message, "error");
  }
};

// Reset all flights and maintenance (Admin only)
window.resetAllFlights = async function() {
  const ok = await showConfirm("すべての飛行記録と点検記録をリセットしますか？この操作は取り消せません。", "削除の確認");
  if (!ok) return;

  const token = getToken();
  if (!token) return;

  try {
    const res = await fetch(`${API_URL}/api/flights/reset`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` }
    });

    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }

    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      showToast(data.message || "管理者権限が必要です", "error");
      return;
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || data.error || "リセットに失敗しました");
    }

    const data = await res.json();
    showToast(data.message || "すべてのデータをリセットしました", "success");
    loadFlights();
    loadMaintenance();
  } catch (error) {
    console.error("Error resetting all flights:", error);
    showToast(error.message, "error");
  }
};

// ============================================================
// MAINTENANCE MANAGEMENT
// ============================================================

let allMaintenance = [];
let currentMaintenancePage = 1;
const maintenancePerPage = 20;
let filteredMaintenanceUserId = null; // For filtering maintenance by user

async function loadMaintenance() {
  const tbody = document.getElementById("maintenanceTableBody");
  if (!tbody) return;

  const token = getToken();
  if (!token) {
    window.location.href = "/login";
    return;
  }

  try {
    tbody.innerHTML = `
      <tr>
        <td colspan="12" style="text-align: center; padding: 20px;">
          <i class="ri-loader-4-line spin"></i> 読み込み中...
        </td>
      </tr>
    `;

    // Gọi API maintenance
    const res = await fetch(`${API_URL}/api/maintenance`, {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }

    if (res.status === 403) {
      showToast("管理者権限が必要です", "error");
      return;
    }

    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      throw new Error(errorData.message || errorData.error || `点検整備記録取得エラー (${res.status})`);
    }

    const data = await res.json();
    // Maintenance API trả về array hoặc object với data field
    allMaintenance = Array.isArray(data) ? data : (data.data || data.maintenance || []);

    // Sort by date (newest first)
    allMaintenance.sort((a, b) => {
      const dateA = a.date ? new Date(a.date).getTime() : 0;
      const dateB = b.date ? new Date(b.date).getTime() : 0;
      return dateB - dateA;
    });

    currentMaintenancePage = 1;
    renderMaintenance();
  } catch (error) {
    console.error("Error loading maintenance:", error);
    tbody.innerHTML = `
      <tr>
        <td colspan="12" style="text-align: center; padding: 20px; color: red;">
          エラー: ${error.message}
        </td>
      </tr>
    `;
  }
}

function renderMaintenance(maintenance = allMaintenance) {
  const tbody = document.getElementById("maintenanceTableBody");
  if (!tbody) return;

  // Client-side filtering by search input and date range
  const searchInput = document.getElementById("maintenanceSearch");
  const startDateInput = document.getElementById("maintenanceStartDate");
  const endDateInput = document.getElementById("maintenanceEndDate");
  
  const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : "";
  const startDate = startDateInput ? startDateInput.value : "";
  const endDate = endDateInput ? endDateInput.value : "";
  
  const filteredMaintenance = maintenance.filter(m => {
    // Filter by userId if set
    if (filteredMaintenanceUserId) {
      const maintenanceUserId = m.userId || m.User?.id || m.user?.id || m.user?._id || m.userId;
      if (String(maintenanceUserId) !== String(filteredMaintenanceUserId)) {
        return false;
      }
    }
    // Search filter
    if (searchTerm) {
      const maintenanceId = (m.id || m._id || "").toString().toLowerCase();
      const engineer = (m.Engineer?.fullName || m.engineer || "").toLowerCase();
      const drone = (m.drone || "").toLowerCase();
      const regId = (m.regId || "").toLowerCase();
      const place = (m.place || "").toLowerCase();
      const reason = (m.reason || "").toLowerCase();
      const remarks = (m.remarks || "").toLowerCase();
      const detail = (m.detail || "").toLowerCase();
      
      const matchesSearch = maintenanceId.includes(searchTerm) || 
                           engineer.includes(searchTerm) ||
                           drone.includes(searchTerm) ||
                           regId.includes(searchTerm) ||
                           place.includes(searchTerm) ||
                           reason.includes(searchTerm) ||
                           remarks.includes(searchTerm) ||
                           detail.includes(searchTerm);
      
      if (!matchesSearch) return false;
    }
    
    // Date range filter
    if (startDate || endDate) {
      const maintenanceDate = m.date ? new Date(m.date) : null;
      if (!maintenanceDate) return false;
      
      if (startDate) {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        if (maintenanceDate < start) return false;
      }
      
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        if (maintenanceDate > end) return false;
      }
    }
    
    return true;
  });
  
  // Pagination
  const totalPages = Math.ceil(filteredMaintenance.length / maintenancePerPage);
  const start = (currentMaintenancePage - 1) * maintenancePerPage;
  const end = start + maintenancePerPage;
  const paginatedMaintenance = filteredMaintenance.slice(start, end);

  if (paginatedMaintenance.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="12" style="text-align: center; padding: 20px;">
          <div class="empty-state">
            <i class="ri-tools-line"></i>
            <p>点検整備記録が見つかりません</p>
          </div>
        </td>
      </tr>
    `;
    renderMaintenancePagination(0, 0);
    return;
  }

  tbody.innerHTML = paginatedMaintenance.map(m => {
    // Lấy ID từ nhiều nguồn có thể
    const maintenanceId = m.id || m._id || "-";
    
    // Format date for input (YYYY-MM-DD)
    const formatDate = (dateStr) => {
      if (!dateStr) return "";
      const date = new Date(dateStr);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, "0");
      const day = String(date.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    };
    
    const formatDateDisplay = (dateStr) => {
      if (!dateStr) return "-";
      return new Date(dateStr).toLocaleDateString("ja-JP");
    };

    const engineer = m.Engineer?.fullName || m.engineer || "";
    const drone = m.Drone?.droneName || m.drone || "";
    const droneId = m.Drone?.id || m.droneId || "";
    const date = formatDate(m.date);
    const dateDisplay = formatDateDisplay(m.date);
    const place = m.place || "";
    const total = m.total || "";
    const reason = m.reason || "";
    const remarks = m.remarks || "";
    const detail = m.detail || "";

    // Escape HTML để tránh XSS
    const escapeHtml = (str) => {
      if (!str || str === "-") return "-";
      const div = document.createElement("div");
      div.textContent = String(str);
      return div.innerHTML;
    };

    // Get userId and user name from maintenance record (BE trả userId, không có User)
    const maintenanceUserId = m.userId || m.User?.id || m.user?.id || m.user?._id || "-";
    const maintenanceUserName = m.User?.name || m.user?.name || getUserName(maintenanceUserId);
    
    return `
      <tr data-maintenance-id="${String(maintenanceId).replace(/'/g, "&#39;")}">
        <td>${escapeHtml(maintenanceId)}</td>
        <td>${escapeHtml(maintenanceUserName)}</td>
        <td class="cell-readonly">${escapeHtml(engineer || "-")}</td>
        <td>
          <span class="editable-cell" data-field="drone" data-maintenance-id="${String(maintenanceId).replace(/'/g, "&#39;")}" data-drone-id="${escapeHtml(droneId)}" data-editing="false">${drone || "-"}</span>
        </td>
        <td>
          <span class="editable-cell" data-field="date" data-maintenance-id="${String(maintenanceId).replace(/'/g, "&#39;")}" data-editing="false">${escapeHtml(dateDisplay)}</span>
          <input type="date" class="editable-input" data-field="date" data-maintenance-id="${String(maintenanceId).replace(/'/g, "&#39;")}" value="${date}" data-editing="false" style="display: none; width: 100%; padding: 4px 8px; border: 1px solid #ddd; border-radius: 4px;">
        </td>
        <td style="max-width: 200px; word-wrap: break-word;">
          <span class="editable-cell" data-field="place" data-maintenance-id="${String(maintenanceId).replace(/'/g, "&#39;")}" data-editing="false">${place || "-"}</span>
        </td>
        <td>
          <span class="editable-cell" data-field="total" data-maintenance-id="${String(maintenanceId).replace(/'/g, "&#39;")}" data-editing="false">${total || "-"}</span>
        </td>
        <td style="max-width: 150px; word-wrap: break-word;">
          <span class="editable-cell" data-field="reason" data-maintenance-id="${String(maintenanceId).replace(/'/g, "&#39;")}" data-editing="false">${reason || "-"}</span>
        </td>
        <td style="max-width: 150px; word-wrap: break-word;">
          <span class="editable-cell" data-field="remarks" data-maintenance-id="${String(maintenanceId).replace(/'/g, "&#39;")}" data-editing="false">${remarks || "-"}</span>
        </td>
        <td style="max-width: 200px; word-wrap: break-word;">
          <span class="editable-cell" data-field="detail" data-maintenance-id="${String(maintenanceId).replace(/'/g, "&#39;")}" data-editing="false" title="${escapeHtml(detail)}">${detail || "-"}</span>
        </td>
        <td>
          <div class="action-buttons">
            <button class="btn btn-sm btn-edit-user" onclick="toggleEditMaintenance('${String(maintenanceId).replace(/'/g, "&#39;")}')">
              編集
            </button>
            <button class="btn btn-sm btn-success" onclick="saveMaintenanceChanges('${String(maintenanceId).replace(/'/g, "&#39;")}')" style="display: none;" id="saveMaintenanceBtn-${String(maintenanceId).replace(/'/g, "&#39;")}">
              <i class="ri-save-line"></i> 保存
            </button>
            <button class="btn btn-sm btn-secondary" onclick="cancelMaintenanceChanges('${String(maintenanceId).replace(/'/g, "&#39;")}')" style="display: none;" id="cancelMaintenanceBtn-${String(maintenanceId).replace(/'/g, "&#39;")}">
              キャンセル
            </button>
            <button class="btn btn-sm btn-danger" onclick="deleteMaintenance('${String(maintenanceId).replace(/'/g, "&#39;")}')">
              削除
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  renderMaintenancePagination(filteredMaintenance.length, totalPages);
}

function renderMaintenancePagination(total, totalPages) {
  const pagination = document.getElementById("maintenancePagination");
  if (!pagination) return;

  if (totalPages <= 1) {
    pagination.innerHTML = "";
    return;
  }

  let html = `<span style="margin-right: 12px;">全 ${total} 件</span>`;
  
  html += `<button onclick="goToMaintenancePage(1)" ${currentMaintenancePage === 1 ? "disabled" : ""}>
    <i class="ri-arrow-left-s-line"></i>
  </button>`;

  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= currentMaintenancePage - 2 && i <= currentMaintenancePage + 2)) {
      html += `<button class="${i === currentMaintenancePage ? "active" : ""}" onclick="goToMaintenancePage(${i})">${i}</button>`;
    } else if (i === currentMaintenancePage - 3 || i === currentMaintenancePage + 3) {
      html += `<span>...</span>`;
    }
  }

  html += `<button onclick="goToMaintenancePage(${totalPages})" ${currentMaintenancePage === totalPages ? "disabled" : ""}>
    <i class="ri-arrow-right-s-line"></i>
  </button>`;

  pagination.innerHTML = html;
}

window.goToMaintenancePage = function(page) {
  currentMaintenancePage = page;
  renderMaintenance();
};

window.filterMaintenance = function() {
  // Client-side filtering
  currentMaintenancePage = 1;
  renderMaintenance();
};

window.refreshMaintenance = function() {
  loadMaintenance();
};

// Toggle edit mode for maintenance
window.toggleEditMaintenance = function(maintenanceId) {
  const row = document.querySelector(`tr[data-maintenance-id="${maintenanceId}"]`);
  if (!row) return;
  
  const cells = row.querySelectorAll('.editable-cell[data-maintenance-id="' + maintenanceId + '"]');
  const inputs = row.querySelectorAll('.editable-input[data-maintenance-id="' + maintenanceId + '"]');
  const isEditing = cells[0]?.getAttribute('data-editing') === 'true';
  
  cells.forEach(cell => {
    const field = cell.getAttribute('data-field');
    if (isEditing) {
      cell.setAttribute('contenteditable', 'false');
      cell.setAttribute('data-editing', 'false');
      cell.style.cursor = '';
      if (field === 'date') {
        cell.style.display = '';
        const input = row.querySelector('.editable-input[data-field="date"]');
        if (input) input.style.display = 'none';
      }
    } else {
      cell.setAttribute('data-original-value', cell.textContent);
      cell.setAttribute('data-editing', 'true');
      if (field === 'date') {
        cell.setAttribute('contenteditable', 'false');
        cell.style.cursor = '';
        cell.style.display = 'none';
        const input = row.querySelector('.editable-input[data-field="date"]');
        if (input) {
          input.style.display = 'block';
          input.style.pointerEvents = 'auto';
          input.style.backgroundColor = '';
        }
      } else {
        cell.setAttribute('contenteditable', 'true');
        cell.style.cursor = 'text';
      }
    }
  });
  
  inputs.forEach(input => {
    if (isEditing) {
      input.style.pointerEvents = 'none';
      input.style.backgroundColor = '#f5f5f5';
      input.setAttribute('data-editing', 'false');
      input.style.display = 'none';
      const displayCell = row.querySelector('.editable-cell[data-field="date"]');
      if (displayCell) displayCell.style.display = '';
    } else {
      input.setAttribute('data-original-value', input.value);
      input.style.pointerEvents = 'auto';
      input.style.backgroundColor = '';
      input.setAttribute('data-editing', 'true');
      const displayCell = row.querySelector('.editable-cell[data-field="date"]');
      if (displayCell) displayCell.style.display = 'none';
    }
  });
  
  // Highlight entire row when editing
  if (isEditing) {
    row.classList.remove('row-editing');
  } else {
    row.classList.add('row-editing');
  }
  
  // Toggle edit, save, cancel, and delete buttons
  const editBtn = row.querySelector('button[onclick*="toggleEditMaintenance"]');
  const saveBtn = document.getElementById(`saveMaintenanceBtn-${maintenanceId}`);
  const cancelBtn = document.getElementById(`cancelMaintenanceBtn-${maintenanceId}`);
  const deleteBtn = row.querySelector('button[onclick*="deleteMaintenance"]');
  
  if (isEditing) {
    if (editBtn) {
      editBtn.style.display = 'inline-flex';
    }
    if (saveBtn) {
      saveBtn.style.display = 'none';
    }
    if (cancelBtn) {
      cancelBtn.style.display = 'none';
    }
    if (deleteBtn) {
      deleteBtn.style.display = 'inline-flex';
    }
  } else {
    if (editBtn) {
      editBtn.style.display = 'none';
    }
    if (saveBtn) {
      saveBtn.style.display = 'inline-flex';
    }
    if (cancelBtn) {
      cancelBtn.style.display = 'inline-flex';
    }
    if (deleteBtn) {
      deleteBtn.style.display = 'none';
    }
  }
};

// Cancel maintenance changes
window.cancelMaintenanceChanges = function(maintenanceId) {
  const row = document.querySelector(`tr[data-maintenance-id="${maintenanceId}"]`);
  if (!row) return;
  
  // Restore original values
  const cells = row.querySelectorAll('.editable-cell[data-maintenance-id="' + maintenanceId + '"]');
  cells.forEach(cell => {
    const originalValue = cell.getAttribute('data-original-value');
    if (originalValue !== null) {
      cell.textContent = originalValue;
    }
  });
  
  const inputs = row.querySelectorAll('.editable-input[data-maintenance-id="' + maintenanceId + '"]');
  inputs.forEach(input => {
    const originalValue = input.getAttribute('data-original-value');
    if (originalValue !== null) {
      input.value = originalValue;
    }
  });
  
  // Disable editing mode
  toggleEditMaintenance(maintenanceId);
};

// Save all maintenance changes
window.saveMaintenanceChanges = async function(maintenanceId) {
  const row = document.querySelector(`tr[data-maintenance-id="${maintenanceId}"]`);
  if (!row) return;
  
  const droneCell = row.querySelector('.editable-cell[data-field="drone"]');
  const dateInput = row.querySelector('.editable-input[data-field="date"]');
  const placeCell = row.querySelector('.editable-cell[data-field="place"]');
  const totalCell = row.querySelector('.editable-cell[data-field="total"]');
  const reasonCell = row.querySelector('.editable-cell[data-field="reason"]');
  const remarksCell = row.querySelector('.editable-cell[data-field="remarks"]');
  const detailCell = row.querySelector('.editable-cell[data-field="detail"]');
  
  if (!droneCell || !dateInput || !placeCell || !totalCell || !reasonCell || !remarksCell || !detailCell) return;
  
  // BE dùng engineerId (UUID), không có cột engineer - chỉ gửi các field BE hỗ trợ
  const updates = {
    drone: droneCell.textContent.trim() || undefined,
    droneId: droneCell.dataset?.droneId?.trim() || null,
    place: placeCell.textContent.trim() || undefined,
    total: totalCell.textContent.trim() || undefined,
    reason: reasonCell.textContent.trim() || undefined,
    remarks: remarksCell.textContent.trim() || undefined,
    detail: detailCell.textContent.trim() || undefined
  };
  
  if (dateInput.value) {
    updates.date = new Date(dateInput.value).toISOString();
  }
  
  const token = getToken();
  if (!token) return;
  
  try {
    const res = await fetch(`${API_URL}/api/maintenance/${maintenanceId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(updates)
    });
    
    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      return;
    }
    
    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      showToast(data.message || "アクセスが拒否されました", "error");
      return;
    }
    
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || data.error || "更新に失敗しました");
    }
    
    const data = await res.json();
    // Cập nhật local từ response BE (đảm bảo hiển thị đúng dữ liệu đã lưu)
    const updatedMaintenance = data.maintenance;
    if (updatedMaintenance) {
      const idx = allMaintenance.findIndex(m => String(m.id || m._id) === String(maintenanceId));
      if (idx >= 0) allMaintenance[idx] = updatedMaintenance;
    }
    renderMaintenance(); // Re-render đã đưa về chế độ xem bình thường
    showToast("更新しました", "success");
  } catch (error) {
    console.error("Error updating maintenance:", error);
    showToast(error.message || "更新に失敗しました", "error");
  }
};


window.deleteMaintenance = function(maintenanceId) {
  currentDeleteId = maintenanceId;
  currentDeleteType = "maintenance";
  document.getElementById("deleteModalMessage").textContent = 
    `点検整備記録 ID: ${maintenanceId} を削除しますか？この操作は取り消せません。`;
  document.getElementById("deleteModal").classList.add("show");
};

// ============================================================
// PAYMENT CANCELLATIONS
// ============================================================

function escapeHtmlSimple(value) {
  const div = document.createElement("div");
  div.textContent = value == null ? "" : String(value);
  return div.innerHTML;
}

function cancellationUserName(row) {
  return row?.user?.name || row?.userName || row?.name || "—";
}

function cancellationUserEmail(row) {
  return row?.user?.email || row?.userEmail || row?.email || "—";
}

function cancellationRoleJa(role) {
  const v = String(role || "").trim().toLowerCase();
  if (v === "admin") return "管理者";
  if (v === "user") return "ユーザー";
  return role ? String(role) : "—";
}

function cancellationSubscriptionPlanJa(plan) {
  const v = String(plan || "").trim().toLowerCase();
  if (!v) return "—";
  const map = {
    personal_monthly: "個人プラン（月額）",
    personal_yearly: "個人プラン（年額）",
    company_monthly: "法人プラン（月額）",
    company_yearly: "法人プラン（年額）",
    monthly: "月額プラン",
    yearly: "年額プラン"
  };
  return map[v] || String(plan);
}

function cancellationReasonJa(reason) {
  const v = String(reason || "").trim();
  if (!v) return "—";
  const map = {
    cancel_button: "解約ボタンから停止",
    popup_closed: "ポップアップを閉じた",
    too_expensive: "料金が高い",
    not_using: "あまり利用していない",
    missing_features: "必要な機能がない",
    move_to_other_service: "他サービスへ移行",
    temporary_stop: "一時停止したい",
    other: "その他"
  };
  return map[v] || v;
}

function formatDateTimeJa(iso) {
  if (!iso) return "—";
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
}

function normalizePaymentCancellationRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  const candidates = [payload.items, payload.rows, payload.data, payload.logs, payload.cancellations];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }
  if (payload.result && typeof payload.result === "object") {
    return normalizePaymentCancellationRows(payload.result);
  }
  return [];
}

function renderPaymentCancellationsTable() {
  const tbody = document.getElementById("paymentCancellationsTableBody");
  if (!tbody) return;
  if (!paymentCancellationLogs.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align:center; padding:20px;">
          <div class="empty-state"><i class="ri-file-list-3-line"></i><p>該当する解約ログがありません</p></div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = paymentCancellationLogs.map((row) => {
    const id = row?.id || row?._id || "";
    const name = cancellationUserName(row);
    const email = cancellationUserEmail(row);
    const plan = cancellationSubscriptionPlanJa(row?.user?.subscriptionPlan || row?.subscriptionPlan);
    const reason = cancellationReasonJa(row?.reason);
    const createdAt = formatDateTimeJa(row?.createdAt || row?.created_at);
    const updatedAt = formatDateTimeJa(row?.updatedAt || row?.updated_at);
    return `
      <tr>
        <td>${escapeHtmlSimple(name)}</td>
        <td>${escapeHtmlSimple(email)}</td>
        <td>${escapeHtmlSimple(plan)}</td>
        <td>${escapeHtmlSimple(reason)}</td>
        <td>${escapeHtmlSimple(createdAt)}</td>
        <td>${escapeHtmlSimple(updatedAt)}</td>
        <td>
          <button type="button" class="btn btn-sm btn-danger" onclick="deletePaymentCancellation('${String(id).replace(/'/g, "&#39;")}')">
            <i class="ri-delete-bin-line"></i> 削除
          </button>
        </td>
      </tr>
    `;
  }).join("");
}

function buildPaymentCancellationQuery() {
  return new URLSearchParams();
}

async function loadPaymentCancellations() {
  const tbody = document.getElementById("paymentCancellationsTableBody");
  const token = getToken();
  if (!tbody) return;
  if (!token) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px;">ログインが必要です</td></tr>`;
    return;
  }
  tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px;"><i class="ri-loader-4-line spin"></i> 読み込み中...</td></tr>`;
  try {
    const q = buildPaymentCancellationQuery();
    const suffix = q.toString() ? `?${q.toString()}` : "";
    const res = await fetch(`${API_URL}/api/user/payment-cancellations${suffix}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.message || "解約ログの取得に失敗しました。");
    }
    const data = await res.json().catch(() => ({}));
    paymentCancellationLogs = normalizePaymentCancellationRows(data);
    renderPaymentCancellationsTable();
  } catch (error) {
    paymentCancellationLogs = [];
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px; color:#b91c1c;">${escapeHtmlSimple(error?.message || "解約ログの取得に失敗しました。")}</td></tr>`;
  }
}

window.refreshPaymentCancellations = function() {
  loadPaymentCancellations();
};

// ============================================================
// SYSTEM NOTIFICATIONS
// ============================================================

let systemNotificationRows = [];

function updateSystemNotificationsBadge(count) {
  const badge = document.getElementById("systemNotificationsBadge");
  if (!badge) return;
  const n = Number(count) || 0;
  if (n > 0) {
    badge.hidden = false;
    badge.textContent = n > 99 ? "99+" : String(n);
  } else {
    badge.hidden = true;
    badge.textContent = "0";
  }
}

async function refreshSystemNotificationsBadge() {
  const token = getToken();
  if (!token) return;
  try {
    const res = await fetch(`${API_URL}/api/user/system-notifications?status=unresolved`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    updateSystemNotificationsBadge(data.unresolvedCount);
  } catch (error) {
    console.warn("refreshSystemNotificationsBadge", error);
  }
}

function formatSystemNotificationRetry(row) {
  const count = Number(row?.retryCount || 0);
  const next = row?.nextRetryAt ? formatDateTimeJa(row.nextRetryAt) : "—";
  return `${count}回 / 次回 ${next}`;
}

function renderSystemNotificationsTable() {
  const tbody = document.getElementById("systemNotificationsTableBody");
  if (!tbody) return;
  if (!systemNotificationRows.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align:center; padding:20px;">
          <div class="empty-state"><i class="ri-notification-off-line"></i><p>該当するシステム通知はありません</p></div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = systemNotificationRows.map((row) => {
    const userLabel = `${row.userId != null ? `ID ${row.userId}` : "—"} / ${row.userName || "—"}`;
    const statusClass = row.status === "resolved" ? "is-resolved" : "is-unresolved";
    const statusLabel = row.status === "resolved" ? "解決済み" : "未解決";
    const retryBtn = row.canRetry
      ? `<button type="button" class="btn btn-sm btn-warning" onclick="retrySystemNotificationStop(${Number(row.orderId)})">
            <i class="ri-restart-line"></i> 再実行
          </button>`
      : "—";
    return `
      <tr>
        <td>${escapeHtmlSimple(formatDateTimeJa(row.timestamp))}</td>
        <td>
          <div class="system-notification-user">
            <span>${escapeHtmlSimple(userLabel)}</span>
            <small>${escapeHtmlSimple(row.userEmail || "—")}</small>
          </div>
        </td>
        <td>${escapeHtmlSimple(row.cod || "—")}</td>
        <td>${escapeHtmlSimple(row.acidMasked || "—")}</td>
        <td>${escapeHtmlSimple(row.typeLabel || row.type || "—")}</td>
        <td>
          <div>${escapeHtmlSimple(row.failureReason || "—")}</div>
          <small>${escapeHtmlSimple(row.failureCode || "")}</small>
        </td>
        <td>${escapeHtmlSimple(formatSystemNotificationRetry(row))}</td>
        <td><span class="system-notification-status ${statusClass}">${statusLabel}</span></td>
        <td>${retryBtn}</td>
      </tr>
    `;
  }).join("");
}

async function loadSystemNotifications() {
  const tbody = document.getElementById("systemNotificationsTableBody");
  const token = getToken();
  if (!tbody) return;
  if (!token) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:20px;">ログインが必要です</td></tr>`;
    return;
  }
  const status = document.getElementById("systemNotificationsStatusFilter")?.value || "unresolved";
  const type = document.getElementById("systemNotificationsTypeFilter")?.value || "all";
  tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:20px;"><i class="ri-loader-4-line spin"></i> 読み込み中...</td></tr>`;
  try {
    const q = new URLSearchParams({ status, type });
    const res = await fetch(`${API_URL}/api/user/system-notifications?${q.toString()}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.error || e.message || "システム通知の取得に失敗しました。");
    }
    const data = await res.json().catch(() => ({}));
    systemNotificationRows = Array.isArray(data.items) ? data.items : [];
    updateSystemNotificationsBadge(data.unresolvedCount);
    renderSystemNotificationsTable();
  } catch (error) {
    systemNotificationRows = [];
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:20px; color:#b91c1c;">${escapeHtmlSimple(error?.message || "システム通知の取得に失敗しました。")}</td></tr>`;
  }
}

window.refreshSystemNotifications = function() {
  loadSystemNotifications();
};

window.filterSystemNotifications = function() {
  loadSystemNotifications();
};

window.retrySystemNotificationStop = async function(orderId) {
  const id = Number(orderId);
  if (!Number.isFinite(id)) return;
  const ok = await showConfirm("この旧契約の自動課金停止を再実行しますか？", "再実行の確認", {
    confirmText: "再実行",
    confirmClass: "btn-alert-danger"
  });
  if (!ok) return;

  const token = getToken();
  if (!token) return;
  try {
    const res = await fetch(`${API_URL}/api/user/system-notifications/${encodeURIComponent(id)}/retry-stop`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || data.message || "再実行に失敗しました。");
    }
    showToast("自動課金停止を再実行しました", "success");
    updateSystemNotificationsBadge(data.unresolvedCount);
    await loadSystemNotifications();
  } catch (error) {
    showToast(error?.message || "再実行に失敗しました。", "error");
    await loadSystemNotifications();
  }
};

window.deletePaymentCancellation = async function(id) {
  const sid = String(id || "").trim();
  if (!sid) return;
  const ok = await showConfirm("この解約ログを削除しますか？この操作は取り消せません。", "削除確認", {
    confirmText: "削除する",
    confirmClass: "btn-alert-danger"
  });
  if (!ok) return;

  const token = getToken();
  if (!token) return;
  try {
    const res = await fetch(`${API_URL}/api/user/payment-cancellations/${encodeURIComponent(sid)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.message || "削除に失敗しました。");
    }
    showToast("削除しました", "success");
    await loadPaymentCancellations();
  } catch (error) {
    showToast(error?.message || "削除に失敗しました。", "error");
  }
};

function csvEscape(value) {
  const s = String(value == null ? "" : value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

window.exportPaymentsDetailCsv = function () {
  if (!allUsers.length) {
    showToast("ユーザーデータがありません。ユーザー管理タブで更新してください。", "error");
    return;
  }
  if (userPaymentsHydrateState === "loading") {
    showToast("決済情報を読み込み中です。完了後にもう一度お試しください。", "error");
    return;
  }
  const displayRows = buildPaymentsDetailDisplayRows();
  if (!displayRows.length) {
    showToast("出力するデータがありません。", "error");
    return;
  }
  const header = [
    "ユーザーID",
    "名前",
    "メール",
    "決済番号",
    "登録プラン",
    "決済方法",
    "ステータス",
    "有効期限",
    "自動更新"
  ];
  const rows = displayRows.map(({ user, order }) => getPaymentsDetailRowForExport(user, order));
  const csv = [header, ...rows].map((line) => line.map(csvEscape).join(",")).join("\n");
  const blob = new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const methodSuffix = paymentsDetailMethodFilter
    ? `_${paymentMethodLabelJa(paymentsDetailMethodFilter)}`
    : "";
  a.download = `決済契約一覧_${datePart}${methodSuffix}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("CSVを出力しました", "success");
};

window.exportPaymentCancellationsCsv = function() {
  if (!paymentCancellationLogs.length) {
    showToast("出力するデータがありません。", "error");
    return;
  }
  const header = ["ユーザー情報", "メール", "契約", "解約理由", "作成日時", "更新日時"];
  const rows = paymentCancellationLogs.map((row) => [
    cancellationUserName(row),
    cancellationUserEmail(row),
    cancellationSubscriptionPlanJa(row?.user?.subscriptionPlan || row?.subscriptionPlan),
    cancellationReasonJa(row?.reason),
    formatDateTimeJa(row?.createdAt || row?.created_at),
    formatDateTimeJa(row?.updatedAt || row?.updated_at)
  ]);
  const csv = [header, ...rows].map((line) => line.map(csvEscape).join(",")).join("\n");
  const blob = new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `payment-cancellations-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

// ============================================================
// DELETE MODAL
// ============================================================

let currentDeleteId = null;
let currentDeleteType = null;

window.closeDeleteModal = function() {
  document.getElementById("deleteModal").classList.remove("show");
  currentDeleteId = null;
  currentDeleteType = null;
};

window.confirmDelete = async function() {
  if (!currentDeleteId || !currentDeleteType) return;

  const token = getToken();
  if (!token) return;

  let url = "";
  switch(currentDeleteType) {
    case "user":
      url = `${API_URL}/api/user/users/${currentDeleteId}`;
      break;
    case "flight":
      url = `${API_URL}/api/flights/${currentDeleteId}`;
      break;
    case "maintenance":
      url = `${API_URL}/api/maintenance/${currentDeleteId}`;
      break;
    default:
      showToast("不明なタイプです", "error");
      return;
  }

  try {
    const res = await fetch(url, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` }
    });

    // Handle error responses
    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
      closeDeleteModal();
      return;
    }

    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      showToast(data.message || "アクセスが拒否されました", "error");
      closeDeleteModal();
      return;
    }

    if (res.status === 400) {
      const data = await res.json().catch(() => ({}));
      showToast(data.message || data.error || "リクエストが無効です", "error");
      closeDeleteModal();
      return;
    }

    if (res.status === 404) {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || data.message || "見つかりませんでした", "error");
      closeDeleteModal();
      return;
    }

    if (res.status === 409) {
      const data = await res.json().catch(() => ({}));
      showToast(data.message || data.error || "競合が発生しました", "error");
      closeDeleteModal();
      return;
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || data.error || "削除に失敗しました");
    }

    showToast("削除しました", "success");
    // closeDeleteModal が currentDeleteType を消すため、先に退避する
    const deletedType = currentDeleteType;
    closeDeleteModal();

    switch(deletedType) {
      case "user":
        loadUsers();
        break;
      case "flight":
        loadFlights();
        break;
      case "maintenance":
        loadMaintenance();
        break;
    }
  } catch (error) {
    console.error("Error deleting:", error);
    showToast(error.message, "error");
  }
};

// ============================================================
// INITIALIZE
// ============================================================

document.addEventListener("DOMContentLoaded", async () => {
  // Check admin access
  const hasAccess = await checkAdminAccess();
  if (!hasAccess) {
    return;
  }

  // Show admin-only buttons
  const deleteAllBtn = document.getElementById("deleteAllFlightsBtn");
  const resetAllBtn = document.getElementById("resetAllFlightsBtn");
  if (deleteAllBtn) deleteAllBtn.style.display = "inline-flex";
  if (resetAllBtn) resetAllBtn.style.display = "inline-flex";

  renderPaymentsMethodFilterOptions();
  renderUserPaymentMethodFieldOptions();

  startUserPaymentAutoRefresh();
  refreshSystemNotificationsBadge();

  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && isPaymentAwareAdminTab(adminActiveTab)) {
      refreshAllUserPaymentSummariesQuiet();
    }
  });

  // Close modals on backdrop click
  document.getElementById("deleteModal")?.addEventListener("click", (e) => {
    if (e.target.id === "deleteModal") {
      closeDeleteModal();
    }
  });

  document.getElementById("userPaymentModal")?.addEventListener("click", (e) => {
    if (e.target.id === "userPaymentModal") {
      closeUserPaymentModal();
    }
  });

  document.getElementById("autoCreateUserModal")?.addEventListener("click", (e) => {
    if (e.target.id === "autoCreateUserModal") {
      closeAutoCreateUserModal();
    }
  });

  window.addEventListener("hashchange", switchTabFromLocationHash);
  switchTabFromLocationHash();
});

// ============================================================
// USER FILTER MANAGEMENT
// ============================================================

// Show user flights - switch to flights tab and filter by user
window.showUserFlights = function(userId, userName) {
  filteredUserId = userId;
  
  // Update title
  const flightsTabTitle = document.getElementById("flightsTabTitle");
  if (flightsTabTitle) {
    flightsTabTitle.textContent = `${userName} の飛行記録`;
  }
  
  // Show clear filter button
  const clearBtn = document.getElementById("clearUserFilterBtn");
  if (clearBtn) {
    clearBtn.style.display = "inline-flex";
  }
  
  // Switch to flights tab
  switchTab("flights");
};

// Show user maintenance - switch to maintenance tab and filter by user
window.showUserMaintenance = function(userId, userName) {
  filteredMaintenanceUserId = userId;
  
  // Update title
  const maintenanceTabTitle = document.getElementById("maintenanceTabTitle");
  if (maintenanceTabTitle) {
    maintenanceTabTitle.textContent = `${userName} の点検整備記録`;
  }
  
  // Show clear filter button
  const clearBtn = document.getElementById("clearUserFilterMaintenanceBtn");
  if (clearBtn) {
    clearBtn.style.display = "inline-flex";
  }
  
  // Switch to maintenance tab
  switchTab("maintenance");
};

// Clear user filter for flights
window.clearUserFilter = function() {
  filteredUserId = null;
  
  // Reset title
  const flightsTabTitle = document.getElementById("flightsTabTitle");
  if (flightsTabTitle) {
    flightsTabTitle.textContent = "飛行記録一覧";
  }
  
  // Hide clear filter button
  const clearBtn = document.getElementById("clearUserFilterBtn");
  if (clearBtn) {
    clearBtn.style.display = "none";
  }
  
  // Re-render flights
  renderFlights();
};

// Clear user filter for maintenance
window.clearUserFilterMaintenance = function() {
  filteredMaintenanceUserId = null;
  
  // Reset title
  const maintenanceTabTitle = document.getElementById("maintenanceTabTitle");
  if (maintenanceTabTitle) {
    maintenanceTabTitle.textContent = "点検整備記録一覧";
  }
  
  // Hide clear filter button
  const clearBtn = document.getElementById("clearUserFilterMaintenanceBtn");
  if (clearBtn) {
    clearBtn.style.display = "none";
  }
  
  // Re-render maintenance
  renderMaintenance();
};
