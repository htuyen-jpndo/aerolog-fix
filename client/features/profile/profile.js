function getToken(){ return localStorage.getItem("token"); }

let globalFlights = [];
let editingId = null;
let currentAutoRenew = null;
let currentProfileUserId = "";
let currentLatestPaymentOrder = null;
let autoRenewToggleAvailable = true;
let isSubmittingCancelSurvey = false;

function fmtDateTime(v) {
  if (!v) return "—";
  const normalized = String(v).includes(" ") ? String(v).replace(" ", "T") : String(v);
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
}

function isDateOnly(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || "").trim());
}

/** Period end instant: same as ご利用期間. Full `periodEndAt` uses the API time; date-only + `paidAt` uses that clock on the end day. */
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

function composePeriodLabel(order) {
  const paidAt = order?.paidAt ? String(order.paidAt) : "";
  const periodStartAt = order?.periodStartAt ? String(order.periodStartAt) : "";
  const periodEndAt = order?.periodEndAt ? String(order.periodEndAt) : "";

  const startRaw = paidAt || periodStartAt;
  let endRaw = periodEndAt;

  if (paidAt && isDateOnly(periodEndAt)) {
    const endDate = resolveOrderPeriodEndDate(order);
    if (endDate) endRaw = endDate.toISOString();
  }

  return `${fmtDateTime(startRaw)} 〜 ${fmtDateTime(endRaw)}`;
}

function fmtYen(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "—";
  return `${n.toLocaleString("ja-JP")}円`;
}

function paymentStatusText(v) {
  const s = String(v || "").toLowerCase();
  if (s === "paid" || s === "success" || s === "completed") return "成功";
  if (s === "failed") return "失敗";
  if (s === "pending") return "処理中";
  if (s === "expired") return "期限切れ";
  if (s === "refunded" || s === "refund") return "返金済み";
  if (s === "cancelled" || s === "canceled") return "キャンセル済み";
  return "未確定";
}

function paymentStatusClass(v) {
  const s = String(v || "").toLowerCase();
  if (s === "paid" || s === "success" || s === "completed") return "pay-status-badge paid";
  if (s === "failed") return "pay-status-badge failed";
  if (s === "pending") return "pay-status-badge pending";
  if (s === "expired") return "pay-status-badge expired";
  if (s === "refunded" || s === "refund") return "pay-status-badge refunded";
  if (s === "cancelled" || s === "canceled") return "pay-status-badge cancelled";
  return "pay-status-badge";
}

/** Map order fields to canonical status key for お支払い履歴 badges. */
function resolveHistoryDisplayStatus(order) {
  const raw = String(order?.status ?? "").toLowerCase().trim();
  if (raw === "refunded" || raw === "refund") return "refunded";
  if (raw === "expired") return "expired";
  if (raw === "cancelled" || raw === "canceled") return "cancelled";
  if (raw === "paid" || raw === "success" || raw === "completed") {
    const endMs = periodEndTimeMs(order);
    if (endMs != null && endMs <= Date.now()) return "expired";
    return raw || "paid";
  }
  return raw;
}

function historyStatusBadge(order) {
  const resolved = resolveHistoryDisplayStatus(order);
  const dj = order?.displayJa;
  const displayStatus =
    dj && typeof dj === "object" && typeof dj.status === "string" ? dj.status.trim() : "";
  return {
    text: displayStatus || paymentStatusText(resolved),
    className: paymentStatusClass(resolved),
  };
}

function planTypeText(v) {
  const s = String(v || "").toLowerCase();
  if (s === "monthly") return "月額";
  if (s === "yearly") return "年額";
  return "—";
}

function accountTypeText(v) {
  const s = String(v || "").toLowerCase();
  if (s === "personal") return "個人";
  if (s === "company") return "法人";
  return "—";
}

function orderCod(order) {
  if (!order) return "—";
  const c = order.cod ?? order.orderCod;
  return c != null && String(c).trim() !== "" ? String(c) : "—";
}

/** Prefer API displayJa when present (plan / period), else composed labels. */
function planLabelFromOrder(order) {
  const dj = order?.displayJa;
  if (dj && typeof dj === "object" && typeof dj.plan === "string" && dj.plan.trim()) {
    return dj.plan.trim();
  }
  if (typeof dj === "string" && dj.trim()) return dj.trim();
  return `${accountTypeText(order.accountType)}プラン（${planTypeText(order.planType)}） / ${fmtYen(order.expectedAmount || order.am)}`;
}

function periodLabelFromOrder(order) {
  const dj = order?.displayJa;
  if (dj && typeof dj === "object" && typeof dj.period === "string" && dj.period.trim()) {
    return dj.period.trim();
  }
  return composePeriodLabel(order);
}

function splitPlanLabelParts(label) {
  const raw = String(label || "").trim();
  if (!raw || raw === "—") {
    return { planName: "—", planCycle: "", amount: "" };
  }

  const normalized = raw.replace(/\s+/g, " ").trim();
  const sepMatch = normalized.match(/^(.*?)\s*[\/／]\s*(.+)$/);
  const left = sepMatch ? sepMatch[1].trim() : normalized;
  const right = sepMatch ? sepMatch[2].trim() : "";

  const cycleMatch = left.match(/^(.*?)[（(]\s*([^）)]+)\s*[）)]\s*$/);
  const planName = cycleMatch ? cycleMatch[1].trim() : left;
  const planCycle = cycleMatch ? cycleMatch[2].trim() : "";

  return { planName: planName || "—", planCycle, amount: right };
}

function createPlanLabelNode(label, compact = false) {
  const { planName, planCycle, amount } = splitPlanLabelParts(label);
  const root = document.createElement("span");
  const cycleTone = /年/.test(planCycle) ? "yearly" : "monthly";
  const accountTone = /個人/.test(planName) ? "personal" : "company";
  root.className = compact ? "plan-label plan-label-compact" : "plan-label";
  root.classList.add(`plan-tone-${cycleTone}`, `plan-account-${accountTone}`);

  const nameEl = document.createElement("span");
  nameEl.className = "plan-name";
  nameEl.textContent = planName;
  root.appendChild(nameEl);

  if (planCycle) {
    const cycleEl = document.createElement("span");
    const isYearly = /年/.test(planCycle);
    cycleEl.className = `plan-cycle ${isYearly ? "plan-cycle-yearly" : "plan-cycle-monthly"}`;
    cycleEl.textContent = planCycle;
    root.appendChild(cycleEl);
  }

  if (amount) {
    const amountEl = document.createElement("span");
    amountEl.className = "plan-amount";
    amountEl.textContent = amount;
    root.appendChild(amountEl);
  }

  return root;
}

function fillOrderBlock(suffix, order) {
  const statusEl = document.getElementById(`payStatus${suffix}`);
  if (statusEl) {
    statusEl.textContent = paymentStatusText(order.status);
    statusEl.className = paymentStatusClass(order.status);
  }
  const planEl = document.getElementById(`payPlan${suffix}`);
  if (planEl) {
    planEl.textContent = "";
    planEl.appendChild(createPlanLabelNode(planLabelFromOrder(order)));
  }
  const periodEl = document.getElementById(`payPeriod${suffix}`);
  if (periodEl) periodEl.textContent = periodLabelFromOrder(order);
}

const paymentHistoryState = { offset: 0, limit: 10, total: null, loading: false };

function normalizePaymentOrdersResponse(payload) {
  if (Array.isArray(payload)) {
    return { orders: payload, total: payload.length };
  }
  if (!payload || typeof payload !== "object") {
    return { orders: [], total: 0 };
  }

  const root = payload;
  if (Array.isArray(root.orders)) {
    const total = typeof root.total === "number" ? root.total : root.orders.length;
    return { orders: root.orders, total };
  }
  if (Array.isArray(root.items)) {
    const total = typeof root.total === "number" ? root.total : root.items.length;
    return { orders: root.items, total };
  }

  const nestCandidates = [root.data, root.result, root.user];
  for (const candidate of nestCandidates) {
    const normalized = normalizePaymentOrdersResponse(candidate);
    if (normalized.orders.length > 0) return normalized;
  }

  return { orders: [], total: 0 };
}

function orderTimestamp(order) {
  if (!order || typeof order !== "object") return 0;
  const candidates = [order.paidAt, order.updatedAt, order.createdAt, order.periodStartAt];
  for (const raw of candidates) {
    if (!raw) continue;
    const normalized = String(raw).includes(" ") ? String(raw).replace(" ", "T") : String(raw);
    const t = new Date(normalized).getTime();
    if (Number.isFinite(t) && t > 0) return t;
  }
  return 0;
}

function pickLatestOrder(...orders) {
  return orders
    .filter(Boolean)
    .sort((a, b) => orderTimestamp(b) - orderTimestamp(a))[0] || null;
}

/** Gói cao nhất: 年額 + 法人 (API: planType yearly, accountType company). */
function isTopTierYearlyCompanyOrder(order) {
  if (!order || typeof order !== "object") return false;
  const pt = String(order.planType ?? order.plan_type ?? "").toLowerCase().trim();
  const at = String(order.accountType ?? order.account_type ?? "").toLowerCase().trim();
  if (pt === "yearly" && at === "company") return true;
  const label = planLabelFromOrder(order);
  const hasYear = /年(額|払)/.test(label) || /yearly/i.test(label);
  const hasCompany = /法人/.test(label) || /company/i.test(label);
  const hasMonthly = /月(額|払)/.test(label) || /monthly/i.test(label);
  return hasYear && hasCompany && !hasMonthly;
}

function periodEndTimeMs(order) {
  const d = resolveOrderPeriodEndDate(order);
  if (!d) return null;
  const t = d.getTime();
  return Number.isFinite(t) && t > 0 ? t : null;
}

/** Đã thanh toán thành công và còn trong kỳ (hoặc BE không gửi periodEndAt). */
function isOrderPaidAndNotExpired(order) {
  if (!order || typeof order !== "object") return false;
  const st = String(order.status ?? "").toLowerCase().trim();
  if (st && st !== "paid" && st !== "success" && st !== "completed") return false;
  const endMs = periodEndTimeMs(order);
  if (endMs == null) return true;
  return endMs > Date.now();
}

function resetUpgradeButtonToEnabled() {
  const btn = document.getElementById("upgradePlanBtn");
  if (!btn) return;
  btn.disabled = false;
  btn.removeAttribute("title");
  btn.removeAttribute("aria-label");
}

function normalizePaymentMethod(value) {
  return String(value ?? "").trim().toUpperCase();
}

function resolvePaymentMethodFromMe(me, order) {
  const fromOrder = normalizePaymentMethod(order?.paymentMethod ?? order?.payment_method);
  if (fromOrder) return fromOrder;

  const fromSub = normalizePaymentMethod(
    me?.subscription?.paymentMethod ?? me?.subscription?.payment_method
  );
  if (fromSub) return fromSub;

  const latestPaid = me?.payments?.latestPaid ?? me?.payment ?? null;
  const fromLatestPaid = normalizePaymentMethod(
    latestPaid?.paymentMethod ?? latestPaid?.payment_method
  );
  if (fromLatestPaid) return fromLatestPaid;

  // API checkout flow defaults to credit card when method is omitted.
  if (order) return "CREDIT_CARD";
  return "";
}

function isCreditCardPaymentMe(me, order) {
  return resolvePaymentMethodFromMe(me, order) === "CREDIT_CARD";
}

function renderChangeCardButton(me, order) {
  const btn = document.getElementById("changeCardBtn");
  if (!btn) return;

  const show = Boolean(me && order && isCreditCardPaymentMe(me, order));
  btn.style.display = show ? "inline-flex" : "none";
  btn.disabled = false;
  btn.removeAttribute("title");
}

function hideJpaymentCardInfo() {
  const gidRow = document.getElementById("payGidRow");
  const tokenRow = document.getElementById("payRecurringTokenRow");
  const gidEl = document.getElementById("payGid");
  const tokenEl = document.getElementById("payRecurringToken");
  if (gidRow) gidRow.style.display = "none";
  if (tokenRow) tokenRow.style.display = "none";
  if (gidEl) gidEl.textContent = "—";
  if (tokenEl) tokenEl.textContent = "—";
}

async function loadJpaymentCardInfo(me, order) {
  const gidRow = document.getElementById("payGidRow");
  const tokenRow = document.getElementById("payRecurringTokenRow");
  const gidEl = document.getElementById("payGid");
  const tokenEl = document.getElementById("payRecurringToken");
  if (!gidRow || !tokenRow || !gidEl || !tokenEl) return;

  const show = Boolean(me && order && isCreditCardPaymentMe(me, order));
  if (!show) {
    hideJpaymentCardInfo();
    return;
  }

  gidRow.style.display = "";
  tokenRow.style.display = "";
  gidEl.textContent = "—";
  tokenEl.textContent = "—";

  const token = getToken();
  if (!token) return;

  try {
    const res = await fetch(`${API_URL}/api/subscription/change-card`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data.gid) gidEl.textContent = String(data.gid);
    if (data.recurringToken) tokenEl.textContent = String(data.recurringToken);
  } catch {
    // keep placeholder
  }
}

async function startChangeCardFlow(popup) {
  const token = getToken();
  if (!token) throw new Error("ログインが必要です。");

  const apiBase = String(typeof API_URL !== "undefined" ? API_URL : "").replace(/\/+$/, "");
  if (!apiBase) throw new Error("API_URL is not configured.");

  const res = await fetch(`${apiBase}/api/subscription/change-card/init`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });

  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e.message || e.error || "カード情報の変更を開始できませんでした。");
  }

  const { changeCardUrl } = await res.json();
  if (!changeCardUrl) throw new Error("changeCardUrl is missing in response.");

  const url = String(changeCardUrl);
  if (popup && !popup.closed) {
    popup.opener = null;
    popup.location.href = url;
    return;
  }

  const opened = window.open(url, "_blank");
  if (!opened) {
    throw new Error("ポップアップがブロックされました。ブラウザの設定を確認してください。");
  }
  opened.opener = null;
}

async function onChangeCardClick() {
  const btn = document.getElementById("changeCardBtn");
  if (!btn || btn.disabled) return;

  const popup = window.open("about:blank", "_blank");
  btn.disabled = true;
  try {
    await startChangeCardFlow(popup);
  } catch (err) {
    if (popup && !popup.closed) popup.close();
    const { showToast } = await import("../shared/toast.js");
    showToast((err && err.message) ? err.message : "カード情報の変更に失敗しました。", "error");
  } finally {
    btn.disabled = false;
  }
}

function updateUpgradeButtonState(me) {
  const wrap = document.getElementById("paymentPaidWrap");
  const btn = document.getElementById("upgradePlanBtn");
  if (!wrap || !btn) return;
  if (wrap.style.display === "none" || getComputedStyle(wrap).display === "none") {
    return;
  }
  const payments = me?.payments || {};
  const latestPaid = payments.latestPaid ?? me?.payment ?? null;
  const latestPending = payments.latestPending ?? null;
  const latestOrder = pickLatestOrder(latestPending, latestPaid);
  const atMaxActivePlan =
    latestOrder &&
    isTopTierYearlyCompanyOrder(latestOrder) &&
    isOrderPaidAndNotExpired(latestOrder);
  if (atMaxActivePlan) {
    btn.disabled = true;
    btn.setAttribute("title", "最上位のプランのため、これ以上の変更は不要です。");
    btn.setAttribute("aria-label", "最上位のプランのためアップグレードは利用できません");
  } else {
    resetUpgradeButtonToEnabled();
  }
}

function goToUpgradePlan() {
  window.location.href = "/#pricing";
}

function getAutoRenewValueFromMe(me, fallbackOrder = null) {
  if (!me || typeof me !== "object") return null;
  if (typeof me?.subscription?.autoRenew === "boolean") return me.subscription.autoRenew;
  if (typeof me?.payments?.latestPaid?.autoRenew === "boolean") return me.payments.latestPaid.autoRenew;
  if (typeof me?.payment?.autoRenew === "boolean") return me.payment.autoRenew;
  if (typeof fallbackOrder?.autoRenew === "boolean") return fallbackOrder.autoRenew;
  return false;
}

function renderAutoRenewSection(value, enabled = true) {
  const section = document.getElementById("autoRenewSection");
  const stopBtn = document.getElementById("autoRenewStopBtn");
  const hint = document.getElementById("autoRenewHint");
  if (!section || !stopBtn || !hint) return;

  section.style.display = "block";
  const canStop = Boolean(value) && enabled;
  stopBtn.disabled = !canStop;
  stopBtn.textContent = canStop ? "自動更新を停止する" : "停止済み";
  hint.textContent = Boolean(value)
    ? "自動更新を停止すると、次回以降は課金されません。"
    : "自動更新は停止中です。次回お申し込み時に再度有効になります。";
}

function getCancelSurveyElements() {
  const modal = document.getElementById("cancelSurveyModal");
  const form = document.getElementById("cancelSurveyForm");
  const closeBtn = document.getElementById("cancelSurveyCloseBtn");
  const submitBtn = document.getElementById("cancelSurveySubmitBtn");
  const reasonInputs = Array.from(document.querySelectorAll('input[name="cancelReason"]'));
  const otherWrap = document.getElementById("cancelSurveyOtherWrap");
  const otherInput = document.getElementById("cancelSurveyOtherText");
  return { modal, form, closeBtn, submitBtn, reasonInputs, otherWrap, otherInput };
}

function selectedCancelReason(reasonInputs) {
  const selected = reasonInputs.find((input) => input.checked);
  return selected ? selected.value : "";
}

function updateCancelSurveyOtherVisibility() {
  const { reasonInputs, otherWrap, otherInput } = getCancelSurveyElements();
  if (!otherWrap || !otherInput) return;
  const selectedReason = selectedCancelReason(reasonInputs);
  const showOther = selectedReason === "その他";
  otherWrap.style.display = showOther ? "block" : "none";
  if (!showOther) otherInput.value = "";
}

function openCancelSurveyModal() {
  const { modal, submitBtn, reasonInputs, otherWrap, otherInput } = getCancelSurveyElements();
  if (!modal) return;
  reasonInputs.forEach((input) => {
    input.checked = false;
  });
  if (otherWrap) otherWrap.style.display = "none";
  if (otherInput) otherInput.value = "";
  isSubmittingCancelSurvey = false;
  if (submitBtn) submitBtn.disabled = false;
  modal.style.display = "flex";
  modal.setAttribute("aria-hidden", "false");
}

function closeCancelSurveyModal() {
  const { modal } = getCancelSurveyElements();
  if (!modal) return;
  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
}

function buildCancelSurveyPayload() {
  const { reasonInputs, otherInput } = getCancelSurveyElements();
  const reason = selectedCancelReason(reasonInputs);
  const detail = (otherInput?.value || "").trim();
  return {
    reason,
    detail: reason === "その他" ? detail : ""
  };
}

function extractOrderMappingFields(order) {
  if (!order || typeof order !== "object") {
    return { paymentOrderId: "", cod: "" };
  }
  const paymentOrderId = String(
    order.paymentOrderId ?? order.orderId ?? order.id ?? order._id ?? ""
  ).trim();
  const cod = String(order.cod ?? order.orderCod ?? "").trim();
  return { paymentOrderId, cod };
}

async function submitCancelSurveyAndStopAutoRenew() {
  if (!autoRenewToggleAvailable || !currentAutoRenew || isSubmittingCancelSurvey) return;
  const { submitBtn } = getCancelSurveyElements();
  const survey = buildCancelSurveyPayload();
  if (!survey.reason) {
    const { showToast } = await import("../shared/toast.js");
    showToast("解約理由を1つ選択してください。", "error");
    return;
  }

  const prevValue = currentAutoRenew;
  isSubmittingCancelSurvey = true;
  if (submitBtn) submitBtn.disabled = true;
  currentAutoRenew = false;
  renderAutoRenewSection(currentAutoRenew, false);
  try {
    await savePaymentCancellation(survey);
    const updated = await updateAutoRenewPreference(false);
    const serverValue = typeof updated?.subscription?.autoRenew === "boolean"
      ? updated.subscription.autoRenew
      : typeof updated?.autoRenew === "boolean"
        ? updated.autoRenew
        : false;
    currentAutoRenew = serverValue;
    renderAutoRenewSection(currentAutoRenew, true);
    closeCancelSurveyModal();
    console.info("cancel-survey-submitted", survey);
    const { showToast } = await import("../shared/toast.js");
    showToast("自動更新を停止しました。", "success");
  } catch (err) {
    currentAutoRenew = prevValue;
    renderAutoRenewSection(currentAutoRenew, true);
    const { showToast } = await import("../shared/toast.js");
    showToast((err && err.message) ? err.message : "自動更新の停止に失敗しました。", "error");
  } finally {
    isSubmittingCancelSurvey = false;
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function savePaymentCancellation(survey) {
  const token = getToken();
  if (!token) throw new Error("ログインが必要です。");
  const reason = survey?.reason || "cancel_button";

  const res = await fetch(`${API_URL}/api/users/me/payment-cancellations`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token
    },
    body: JSON.stringify({ reason })
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e.message || "解約情報の保存に失敗しました。");
  }
  return await res.json().catch(() => ({}));
}

async function updateAutoRenewPreference(nextValue) {
  const token = getToken();
  if (!token) throw new Error("ログインが必要です。");
  const res = await fetch(`${API_URL}/api/subscription/auto-renew`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token
    },
    body: JSON.stringify({ autoRenew: nextValue })
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e.message || "自動更新設定の更新に失敗しました。");
  }
  return await res.json().catch(() => ({}));
}

async function syncAutoRenewFromSubscriptionApi() {
  const token = getToken();
  if (!token) return;

  try {
    const res = await fetch(`${API_URL}/api/subscription/me`, {
      headers: { Authorization: "Bearer " + token }
    });

    if (res.status === 404) {
      autoRenewToggleAvailable = false;
      currentAutoRenew = false;
      renderAutoRenewSection(false, false);
      const hint = document.getElementById("autoRenewHint");
      if (hint) hint.textContent = "有効な契約がないため、自動更新を設定できません。";
      return;
    }
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.message || "自動更新設定の取得に失敗しました。");
    }

    const data = await res.json().catch(() => ({}));
    const value = typeof data?.subscription?.autoRenew === "boolean"
      ? data.subscription.autoRenew
      : typeof data?.autoRenew === "boolean"
        ? data.autoRenew
        : false;

    autoRenewToggleAvailable = true;
    currentAutoRenew = value;
    renderAutoRenewSection(value, true);
  } catch (err) {
    console.warn("Failed to sync auto-renew setting", err);
    if (typeof currentAutoRenew !== "boolean") currentAutoRenew = false;
    autoRenewToggleAvailable = true;
    renderAutoRenewSection(currentAutoRenew, true);
    const { showToast } = await import("../shared/toast.js");
    showToast("自動更新設定の取得に失敗しました。", "error");
  }
}

function onUpgradePlanClick() {
  const btn = document.getElementById("upgradePlanBtn");
  if (btn?.disabled) return;
  goToUpgradePlan();
}

function setPaymentHistoryLoading(isLoading) {
  const moreBtn = document.getElementById("paymentHistoryMore");
  if (moreBtn) moreBtn.disabled = isLoading;
}

/** @param {import("../../types/api").UserMeResponse | null} me */
function renderPaymentFromMe(me) {
  const emptyEl = document.getElementById("paymentInfoEmpty");
  const paidWrap = document.getElementById("paymentPaidWrap");
  const pendingWrap = document.getElementById("paymentPendingWrap");
  const historyWrap = document.getElementById("paymentHistoryWrap");
  if (!emptyEl || !paidWrap || !pendingWrap) return;

  if (!me) {
    emptyEl.textContent = "決済情報を取得できませんでした。";
    emptyEl.style.display = "block";
    paidWrap.style.display = "none";
    pendingWrap.style.display = "none";
    if (historyWrap) historyWrap.style.display = "none";
    renderAutoRenewSection(false, false);
    resetUpgradeButtonToEnabled();
    renderChangeCardButton(null, null);
    hideJpaymentCardInfo();
    return;
  }

  const payments = me.payments || {};
  const latestPaid = payments.latestPaid ?? me.payment ?? null;
  const latestPending = payments.latestPending ?? null;
  const latestOrder = pickLatestOrder(latestPending, latestPaid);
  currentLatestPaymentOrder = latestOrder;
  const hasAny = Boolean(latestOrder);

  if (!hasAny) {
    emptyEl.textContent = "決済情報は現在ありません。";
    emptyEl.style.display = "block";
    paidWrap.style.display = "none";
    pendingWrap.style.display = "none";
    renderAutoRenewSection(false, false);
    resetUpgradeButtonToEnabled();
    renderChangeCardButton(null, null);
    hideJpaymentCardInfo();
  } else {
    emptyEl.style.display = "none";
    fillOrderBlock("Paid", latestOrder);
    paidWrap.style.display = "block";
    pendingWrap.style.display = "none";
    currentAutoRenew = getAutoRenewValueFromMe(me, latestOrder);
    renderAutoRenewSection(currentAutoRenew, true);
    updateUpgradeButtonState(me);
    renderChangeCardButton(me, latestOrder);
    loadJpaymentCardInfo(me, latestOrder);
  }

  if (historyWrap && getToken()) {
    historyWrap.style.display = "block";
    resetAndLoadPaymentHistory();
  } else if (historyWrap) {
    historyWrap.style.display = "none";
  }
}

function resetAndLoadPaymentHistory() {
  paymentHistoryState.offset = 0;
  paymentHistoryState.total = null;
  const tbody = document.getElementById("paymentHistoryBody");
  const emptyHist = document.getElementById("paymentHistoryEmpty");
  const moreBtn = document.getElementById("paymentHistoryMore");
  if (tbody) tbody.innerHTML = "";
  if (emptyHist) {
    emptyHist.textContent = "履歴はまだありません。";
    emptyHist.style.display = "none";
  }
  if (moreBtn) moreBtn.style.display = "none";
  loadPaymentHistoryPage(false);
}

async function loadPaymentHistoryPage(append) {
  const token = getToken();
  const tbody = document.getElementById("paymentHistoryBody");
  const emptyHist = document.getElementById("paymentHistoryEmpty");
  const moreBtn = document.getElementById("paymentHistoryMore");
  const historyWrap = document.getElementById("paymentHistoryWrap");
  if (!token || !tbody || paymentHistoryState.loading) return;

  const { limit } = paymentHistoryState;
  const offset = append ? paymentHistoryState.offset : 0;

  paymentHistoryState.loading = true;
  setPaymentHistoryLoading(true);

  try {
    const q = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    const res = await fetch(`${API_URL}/api/payment/orders?${q}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) throw new Error("履歴の取得に失敗しました。");
    const data = await res.json();
    const normalized = normalizePaymentOrdersResponse(data);
    const orders = normalized.orders;
    const total = normalized.total;

    if (!append) tbody.innerHTML = "";

    for (const order of orders) {
      const tr = document.createElement("tr");
      const tdPlan = document.createElement("td");
      tdPlan.appendChild(createPlanLabelNode(planLabelFromOrder(order), true));
      const tdSt = document.createElement("td");
      const badge = document.createElement("span");
      const statusBadge = historyStatusBadge(order);
      badge.textContent = statusBadge.text;
      badge.className = statusBadge.className;
      tdSt.appendChild(badge);
      const tdPer = document.createElement("td");
      tdPer.textContent = periodLabelFromOrder(order);
      tr.append(tdPlan, tdSt, tdPer);
      tbody.appendChild(tr);
    }

    paymentHistoryState.offset = offset + orders.length;
    paymentHistoryState.total = total;

    const hasRows = tbody.querySelector("tr") !== null;
    if (emptyHist) {
      emptyHist.style.display = hasRows ? "none" : "block";
    }
    if (historyWrap) historyWrap.style.display = "block";
    if (moreBtn) {
      const canMore = paymentHistoryState.offset < total;
      moreBtn.style.display = canMore ? "inline-flex" : "none";
    }
  } catch (e) {
    if (!append && emptyHist) {
      emptyHist.textContent = (e && e.message) ? e.message : "履歴を取得できませんでした。";
      emptyHist.style.display = "block";
    }
  } finally {
    paymentHistoryState.loading = false;
    setPaymentHistoryLoading(false);
  }
}

/* ================= STRING-ONLY DATE HANDLING ================= */
function toInput(str) {
  if (!str) return "";
  // datetime-local accepts: YYYY-MM-DDTHH:MM
  const base = str.replace(" ", "T");
  return base.length >= 16 ? base.substring(0, 16) : "";
}

function fromInput(str) {
  if (!str) return null;
  // Ensure seconds for BE (always :00).
  return str.length === 16 ? str + ":00" : str.substring(0, 16) + ":00";
}

function toDisplay(str) {
  if (!str) return "—";
  return str.replace("T", " ").substring(0, 16);
}

/* ================= AUTO CALCULATE FLIGHT DURATION ================= */
// function calcDuration() {
//   const takeoff = document.getElementById("editTakeoff").value;
//   const landing = document.getElementById("editLanding").value;
//   const dur = document.getElementById("editDuration");

//   if (!takeoff || !landing) return;

//   const ms = new Date(landing) - new Date(takeoff);
//   if (ms < 0) {
//     dur.value = "";
//     return;
//   }

//   dur.value = Math.floor(ms / 60000); // minutes
// }
function parseDateTimeLocal(value) {
  // Accepts: YYYY-MM-DDTHH:MM or YYYY-MM-DDTHH:MM:SS
  if (!value) return null;
  const parts = String(value).split("T");
  if (parts.length !== 2) return null;

  const datePart = parts[0];
  const timePart = parts[1];

  const [year, month, day] = datePart.split("-").map(Number);
  const timeParts = timePart.split(":");
  const hour = Number(timeParts[0]);
  const minute = Number(timeParts[1]);
  const second = Number(timeParts[2] ?? 0);

  if (
    !Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day) ||
    !Number.isFinite(hour) || !Number.isFinite(minute) || !Number.isFinite(second)
  ) {
    return null;
  }

  // Construct as local time to match datetime-local semantics.
  return new Date(year, month - 1, day, hour, minute, second, 0);
}

function normalizeDurationToHMS(value) {
  if (value == null) return "";
  const str = String(value).trim();
  if (!str) return "";

  if (str.includes(":")) {
    const parts = str.split(":");
    const hour = Number(parts[0] ?? 0);
    const minute = Number(parts[1] ?? 0);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "";

    return `${String(Math.max(0, Math.floor(hour))).padStart(2, "0")}:${String(Math.max(0, Math.floor(minute))).padStart(2, "0")}`;
  }

  // Legacy data: duration stored as minutes.
  const minutes = Number(str);
  if (!Number.isFinite(minutes)) return "";
  const totalMin = Math.max(0, Math.floor(minutes));
  const h = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const m = String(totalMin % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function durationToHMSDisplay(value) {
  const v = normalizeDurationToHMS(value);
  return v || "—";
}

function calcDuration() {
  const takeoff = document.getElementById("editTakeoff").value;
  const landing = document.getElementById("editLanding").value;
  const dur = document.getElementById("editDuration");

  if (!takeoff || !landing) return;

  const takeoffDate = parseDateTimeLocal(takeoff);
  const landingDate = parseDateTimeLocal(landing);
  if (!takeoffDate || !landingDate) return;

  const ms = landingDate - takeoffDate;
  if (!Number.isFinite(ms) || ms < 0) {
    dur.value = "";
    return;
  }

  const totalMin = Math.max(0, Math.round(ms / 60000));
  const h = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const m = String(totalMin % 60).padStart(2, "0");
  dur.value = `${h}:${m}`;
}


/* ================= LOAD PROFILE ================= */
export async function loadProfile(){
  const token = getToken();
  if (!token) return;

  try {
    const res = await fetch(`${API_URL}/api/users/me`, {
      headers:{ Authorization:"Bearer " + token }
    });

    if (!res.ok) throw new Error("profile failed");
    const j = await res.json();
    const u = j.user || {};
    currentProfileUserId = String(u.id || u._id || u.userId || j.userId || "").trim();
    document.getElementById("inpName").value = u.name || "";
    document.getElementById("inpEmail").value = u.email || "";

    if (u.name) localStorage.setItem("userName", u.name);
    if (u.email) localStorage.setItem("userEmail", u.email);

    renderPaymentFromMe(j);
    await syncAutoRenewFromSubscriptionApi();
  } catch {
    currentProfileUserId = "";
    document.getElementById("inpName").value = localStorage.getItem("userName") || "";
    document.getElementById("inpEmail").value = localStorage.getItem("userEmail") || "";
    renderPaymentFromMe(null);
  }
}

/* ================= SAVE PROFILE ================= */
document.getElementById("saveProfileBtn").onclick = async () => {
  const token = getToken();
  const name = document.getElementById("inpName").value.trim();

  try {
    await fetch(`${API_URL}/api/users/me`, {
      method:"PATCH",
      headers:{
        "Content-Type":"application/json",
        Authorization:"Bearer " + token
      },
      body: JSON.stringify({ name })
    });

    const { showToast } = await import("../shared/toast.js");
    showToast("保存しました", "success");

  } catch {
    const { showToast } = await import("../shared/toast.js");
    showToast("保存失敗", "error");
  }

  listFlights();
};

/* ================= BACK BUTTON ================= */
document.getElementById("backBtn").onclick = () => {
  // window.location.href = "/pages/home/home.html";
window.location.href = "/home";
};

/* ================= LOGOUT ================= */
document.getElementById("logoutBtn").onclick = () => {
  localStorage.clear();
  // window.location.href = "/auth/login.html";
window.location.href = "/login";
};

/* ================= LOAD FLIGHTS ================= */
export async function listFlights(){
  const token = getToken();
  const url = document.getElementById("chkShowAll").checked
    ? `${API_URL}/api/flights`
    : `${API_URL}/api/flights?pilot=${localStorage.getItem("userName")}`;

  try {
    const res = await fetch(url, {
      headers:{ Authorization:"Bearer "+ token }
    });

    const j = await res.json();
    globalFlights = Array.isArray(j) ? j : j.flights || [];

  } catch {
    document.getElementById("dataList").innerHTML =
      "<p style='color:red;'>サーバー接続エラー</p>";
    return;
  }

  renderFlights();
}

/* ================= RENDER ================= */
function renderFlights(){
  const dataList = document.getElementById("dataList");
  dataList.innerHTML = "";

  if (!globalFlights.length){
    dataList.innerHTML = "<p>データがありません。</p>";
    return;
  }

  globalFlights.forEach(f => {
    dataList.innerHTML += `
      <div class="data-item">
        <div class="flight-top">
          <div class="flight-main">
            <div class="flight-pilot">${f.pilot}</div>
            <div class="flight-drone">${f.drone}</div>
          </div>

          <div class="flight-purpose-pill">${f.purpose}</div>
        </div>

        <div class="flight-middle">
          <div><span class="meta-label">場所</span>${f.location}</div>
          <div><span class="meta-label">飛行時間</span>${durationToHMSDisplay(f.duration)}</div>
        </div>

        <div class="flight-bottom">
          <div class="time-inline">
            <span><span class="meta-label">離陸</span>${toDisplay(f.takeoffTime)}</span>
            <span><span class="meta-label">着陸</span>${toDisplay(f.landTime)}</span>
          </div>

          <div class="data-actions">
            <button class="btn-ghost" onclick="openEditModal('${f.flightId}')">✏️ 編集</button>
            <button class="btn-ghost danger" onclick="deleteFlight('${f.flightId}')">🗑️ 削除</button>
          </div>
        </div>
      </div>
    `;
  });
}

/* ================= OPEN EDIT MODAL ================= */
window.openEditModal = function(id){
  const f = globalFlights.find(x => x.flightId === id);
  if (!f) return;

  editingId = id;

  document.getElementById("editPurpose").value  = f.purpose;
  document.getElementById("editLocation").value = f.location;
  document.getElementById("editDuration").value = normalizeDurationToHMS(f.duration);


  document.getElementById("editTakeoff").value = toInput(f.takeoffTime);
  document.getElementById("editLanding").value = toInput(f.landTime);

  calcDuration(); // auto calculate

  document.getElementById("editFlightModal").style.display = "flex";
};

/* ================= CLOSE MODAL ================= */
window.closeEditModal = function(){
  document.getElementById("editFlightModal").style.display = "none";
};

/* ================= SAVE EDIT ================= */
window.saveFlightEdit = async function(){
  const updates = {
    purpose: document.getElementById("editPurpose").value,
    location: document.getElementById("editLocation").value,
    duration: normalizeDurationToHMS(document.getElementById("editDuration").value),
    takeoffTime: fromInput(document.getElementById("editTakeoff").value),
    landTime: fromInput(document.getElementById("editLanding").value)
  };

  try {
    const response = await fetch(`${API_URL}/api/flights/${editingId}`, {
      method:"PATCH",
      headers:{
        "Content-Type":"application/json",
        Authorization:"Bearer "+ getToken()
      },
      body: JSON.stringify(updates)
    });

    // Handle error responses
    if (response.status === 401) {
      const { showToast } = await import("../shared/toast.js");
      showToast("認証エラー。再ログインしてください。", "error");
      window.location.href = "/login";
      return;
    }
    
    if (response.status === 403) {
      const errorData = await response.json().catch(() => ({}));
      const { showAlert } = await import("../shared/alertModal.js");
      showAlert(errorData.message || "アクセスが拒否されました。自分のフライトのみ編集できます。", "注意", "warning");
      return;
    }
    
    if (response.status === 404) {
      const errorData = await response.json().catch(() => ({}));
      const { showToast } = await import("../shared/toast.js");
      showToast(errorData.error || errorData.message || "フライトが見つかりませんでした。", "error");
      return;
    }

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.message || errorData.error || "更新失敗");
    }

    const { showToast } = await import("../shared/toast.js");
    showToast("更新しました", "success");

  } catch (error) {
    const { showToast } = await import("../shared/toast.js");
    showToast(error.message || "更新失敗", "error");
  }

  closeEditModal();
  listFlights();
};

/* ================= DELETE ================= */
window.deleteFlight = async function(id){
  if (!confirm("削除しますか？")) return;

  try {
    await fetch(`${API_URL}/api/flights/${id}`, {
      method:"DELETE",
      headers:{ Authorization:"Bearer "+ getToken() }
    });

  } catch {
    const { showToast } = await import("../shared/toast.js");
    showToast("削除失敗", "error");
  }

  listFlights();
};

/* ================= LISTENERS FOR AUTOCALC ================= */
/* ================= INIT ================= */
loadProfile();
listFlights();

const autoRenewStopBtn = document.getElementById("autoRenewStopBtn");
if (autoRenewStopBtn) {
  autoRenewStopBtn.addEventListener("click", () => {
    if (!autoRenewToggleAvailable || !currentAutoRenew) return;
    openCancelSurveyModal();
  });
}

const cancelSurveyCloseBtn = document.getElementById("cancelSurveyCloseBtn");
if (cancelSurveyCloseBtn) {
  cancelSurveyCloseBtn.addEventListener("click", closeCancelSurveyModal);
}

const cancelSurveyModal = document.getElementById("cancelSurveyModal");
if (cancelSurveyModal) {
  cancelSurveyModal.addEventListener("click", (event) => {
    if (event.target === cancelSurveyModal) closeCancelSurveyModal();
  });
}

const cancelSurveyForm = document.getElementById("cancelSurveyForm");
if (cancelSurveyForm) {
  cancelSurveyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    await submitCancelSurveyAndStopAutoRenew();
  });
}

const cancelSurveyReasonInputs = Array.from(document.querySelectorAll('input[name="cancelReason"]'));
if (cancelSurveyReasonInputs.length > 0) {
  cancelSurveyReasonInputs.forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) {
        cancelSurveyReasonInputs.forEach((other) => {
          if (other !== input) other.checked = false;
        });
      }
      updateCancelSurveyOtherVisibility();
    });
  });
}

const paymentHistoryMore = document.getElementById("paymentHistoryMore");
if (paymentHistoryMore) {
  paymentHistoryMore.addEventListener("click", () => loadPaymentHistoryPage(true));
}

const upgradePlanBtn = document.getElementById("upgradePlanBtn");
if (upgradePlanBtn) {
  upgradePlanBtn.addEventListener("click", onUpgradePlanClick);
}

const changeCardBtn = document.getElementById("changeCardBtn");
if (changeCardBtn) {
  changeCardBtn.addEventListener("click", onChangeCardClick);
}

const showAll = document.getElementById("chkShowAll");
if (showAll) showAll.onchange = listFlights;

const takeoffEl = document.getElementById("editTakeoff");
const landingEl = document.getElementById("editLanding");
if (takeoffEl) takeoffEl.addEventListener("change", calcDuration);
if (landingEl) landingEl.addEventListener("change", calcDuration);
