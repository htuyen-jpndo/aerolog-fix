import { Op } from "sequelize";
import { PaymentOrder } from "../models/paymentOrder.model.js";
import { getJPaymentAcsGateUrl } from "./jpaymentGateway.js";

const DEFAULT_STOP_RETRY_DELAYS_MS = [1000, 3000, 5000];
export const STOP_API_FAILED = "STOP_API_FAILED";
export const STOP_API_FAILED_EXHAUSTED = "STOP_API_FAILED_EXHAUSTED";
export const STOP_API_RESOLVED = "STOP_API_RESOLVED";
export const SUPERSEDED_BY_NEW_SUBSCRIPTION = "SUPERSEDED_BY_NEW_SUBSCRIPTION";

const STOP_WORKER_MAX_ATTEMPTS = 8;
const STOP_WORKER_BACKOFF_MS = [
  60 * 1000,
  5 * 60 * 1000,
  15 * 60 * 1000,
  60 * 60 * 1000,
  6 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000,
];

function toDateOnlyString(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function maskAcid(acid) {
  const s = String(acid || "").trim();
  if (s.length <= 6) return "***";
  return `${s.slice(0, 4)}***${s.slice(-2)}`;
}

function isDuplicateStopResponse(text) {
  const s = String(text || "").toLowerCase();
  if (!s) return false;
  return s.includes("already") || s.includes("duplicate") || s.includes("処理済") || s.includes("既に");
}

export function getStopRetryDelaysMs() {
  const raw = String(process.env.JPAYMENT_STOP_RETRY_DELAYS_MS || "").trim();
  if (!raw) return DEFAULT_STOP_RETRY_DELAYS_MS;
  const parsed = raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0);
  return parsed.length ? parsed : DEFAULT_STOP_RETRY_DELAYS_MS;
}

export function getStopWorkerMaxAttempts() {
  const n = Number(process.env.PAYMENT_STOP_RETRY_MAX_ATTEMPTS);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : STOP_WORKER_MAX_ATTEMPTS;
}

function backoffMsForAttempt(attemptCount) {
  const override = Number(process.env.PAYMENT_STOP_RETRY_BACKOFF_MS);
  if (Number.isFinite(override) && override >= 0) return override;
  const idx = Math.max(0, Math.min(STOP_WORKER_BACKOFF_MS.length - 1, attemptCount - 1));
  return STOP_WORKER_BACKOFF_MS[idx];
}

function isStopRetryDue(order, now = new Date()) {
  const attempts = Number(order.renewRetryCount || 0);
  if (attempts <= 0) return true;
  const last = order.renewLastAttemptAt ? new Date(order.renewLastAttemptAt) : null;
  if (!last || Number.isNaN(last.getTime())) return true;
  return now.getTime() - last.getTime() >= backoffMsForAttempt(attempts);
}

function resolvedStopFailureCode(previousCode) {
  const code = String(previousCode || "").trim();
  if (
    code === STOP_API_FAILED ||
    code === STOP_API_FAILED_EXHAUSTED ||
    code === "GATEWAY_REFUNDED_STOP_FAILED"
  ) {
    return STOP_API_RESOLVED;
  }
  return null;
}

async function markOrdersStopped({ userId, acid, legacyOrder }) {
  const stoppedAt = new Date();
  const basePatch = {
    stopRequested: true,
    stopRequestedAt: stoppedAt,
    renewNextRetryAt: null,
  };
  const targets =
    userId && acid
      ? await PaymentOrder.findAll({
          where: {
            userId,
            recurringToken: acid,
          },
        })
      : [legacyOrder];
  for (const order of targets) {
    if (!order) continue;
    await order.update({
      ...basePatch,
      renewFailureCode: resolvedStopFailureCode(order.renewFailureCode),
    });
  }
}

async function recordStopFailure(legacyOrder, { exhausted = false } = {}) {
  const nextCount = Number(legacyOrder.renewRetryCount || 0) + 1;
  const maxAttempts = getStopWorkerMaxAttempts();
  const hitCap = exhausted || nextCount >= maxAttempts;
  await legacyOrder.update({
    renewFailureCode: hitCap ? STOP_API_FAILED_EXHAUSTED : STOP_API_FAILED,
    renewRetryCount: nextCount,
    renewLastAttemptAt: new Date(),
    renewNextRetryAt: hitCap ? null : toDateOnlyString(Date.now() + backoffMsForAttempt(nextCount)),
  });
  return { retryLater: !hitCap, attempts: nextCount, exhausted: hitCap };
}

/**
 * Collect every previous J-Payment recurring contract that still needs acsgate cmd=1.
 * Deduped by acid. Never includes the keep order or the keep/current acid.
 */
export async function findLegacyStopCandidates({
  userId,
  keepOrderId = null,
  keepAcid = "",
  transaction = null,
} = {}) {
  if (!userId) return [];
  const normalizedKeepAcid = String(keepAcid || "").trim();
  const where = {
    userId,
    recurringToken: { [Op.ne]: null },
    [Op.or]: [
      { status: "paid" },
      { status: "cancelled", renewFailureCode: SUPERSEDED_BY_NEW_SUBSCRIPTION },
      { renewFailureCode: STOP_API_FAILED },
    ],
  };
  if (keepOrderId) {
    where.id = { [Op.ne]: keepOrderId };
  }

  const rows = await PaymentOrder.findAll({
    where,
    order: [["createdAt", "DESC"], ["id", "DESC"]],
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  const seenAcids = new Set();
  const candidates = [];
  for (const row of rows) {
    if (row.stopRequested) continue;
    const acid = String(row.recurringToken || "").trim();
    if (!acid) continue;
    if (normalizedKeepAcid && acid === normalizedKeepAcid) continue;
    if (seenAcids.has(acid)) continue;
    seenAcids.add(acid);
    candidates.push({
      acid,
      tid: String(row.gid || "").trim(),
      legacyOrderId: row.id,
      userId: row.userId,
    });
  }
  return candidates;
}

/**
 * Stop legacy auto-charge by server-to-server API call.
 * Spec: POST https://credit.j-payment.co.jp/gateway/acsgate.aspx with aid, acid, cmd=1.
 */
export async function stopLegacyAutoCharge({
  aid,
  legacyForStop,
  source = "unknown",
  expectedUserId = null,
} = {}) {
  const legacyOrderId = legacyForStop?.legacyOrderId || null;
  let acid = String(legacyForStop?.acid || "").trim();
  const userId = legacyForStop?.userId || null;
  if (!legacyOrderId) return { attempted: false };

  const legacyOrder = await PaymentOrder.findByPk(legacyOrderId);
  if (!legacyOrder) {
    console.warn("[STOP_RECURRING] legacy order not found", { legacyOrderId, source });
    return { attempted: false, skipped: true, reason: "legacy_order_not_found" };
  }
  if (expectedUserId && Number(legacyOrder.userId) !== Number(expectedUserId)) {
    console.error("[STOP_RECURRING] user mismatch; abort stop", {
      source,
      action: "STOP_RECURRING",
      legacyOrderId,
      expectedUserId,
      actualUserId: legacyOrder.userId,
    });
    return { attempted: false, skipped: true, reason: "user_mismatch" };
  }
  if (!acid) {
    acid = String(legacyOrder.recurringToken || "").trim();
  }
  if (!acid) {
    console.warn("[STOP_RECURRING] missing acid; cannot stop", {
      source,
      legacyOrderId,
      userId: legacyOrder.userId || userId,
    });
    return { attempted: false, skipped: true, reason: "missing_acid" };
  }
  if (legacyOrder.stopRequested) {
    console.log("[STOP_RECURRING] skip duplicate request", {
      source,
      legacyOrderId,
      userId: legacyOrder.userId || userId,
      acid: maskAcid(acid),
      action: "STOP_RECURRING",
      reason: "already_requested",
    });
    return { attempted: false, skipped: true, reason: "already_requested" };
  }

  const normalizedAid = String(aid || "").trim();
  if (!normalizedAid) {
    console.error("[STOP_RECURRING] JPAYMENT_AID is not set; recording STOP_API_FAILED", {
      source,
      action: "STOP_RECURRING",
      legacyOrderId,
      userId: legacyOrder.userId || userId,
      acid: maskAcid(acid),
    });
    const recorded = await recordStopFailure(legacyOrder);
    return {
      attempted: false,
      skipped: true,
      reason: "missing_aid",
      retryLater: recorded.retryLater,
    };
  }

  const body = new URLSearchParams({
    aid: normalizedAid,
    acid,
    cmd: "1",
  });

  const delays = getStopRetryDelaysMs();
  let lastResult = null;
  for (let i = 0; i < delays.length; i += 1) {
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, delays[i]));
    }
    try {
      const resp = await fetch(getJPaymentAcsGateUrl(), {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });
      const text = await resp.text();
      const responseSnippet = String(text || "").slice(0, 400);
      const hasApiError = !responseSnippet || responseSnippet.includes("ER");
      const duplicateStop = isDuplicateStopResponse(responseSnippet);
      const ok = (resp.ok && !hasApiError) || duplicateStop;
      lastResult = { attempted: true, ok, status: resp.status, responseSnippet };
      console.log("[STOP_RECURRING] attempt", {
        action: "STOP_RECURRING",
        source,
        attempt: i + 1,
        legacyOrderId,
        userId: legacyOrder.userId || userId,
        acid: maskAcid(acid),
        result: lastResult,
      });
      if (ok) break;
    } catch (err) {
      lastResult = { attempted: true, ok: false, status: null, error: err?.message || String(err) };
      console.error("[STOP_RECURRING] attempt failed", {
        action: "STOP_RECURRING",
        source,
        attempt: i + 1,
        legacyOrderId,
        userId: legacyOrder.userId || userId,
        acid: maskAcid(acid),
        result: lastResult,
      });
    }
  }

  if (lastResult?.ok) {
    await markOrdersStopped({
      userId: legacyOrder.userId || userId,
      acid,
      legacyOrder,
    });
    return lastResult;
  }

  const recorded = await recordStopFailure(legacyOrder);
  return { ...(lastResult || { attempted: true, ok: false }), retryLater: recorded.retryLater };
}

export async function stopLegacyAutoCharges({
  aid,
  legacies,
  source = "unknown",
  expectedUserId = null,
} = {}) {
  const list = Array.isArray(legacies) ? legacies : legacies ? [legacies] : [];
  const results = [];
  const seen = new Set();
  for (const legacy of list) {
    const acid = String(legacy?.acid || "").trim();
    const key = acid || `order:${legacy?.legacyOrderId || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(
      await stopLegacyAutoCharge({
        aid,
        legacyForStop: legacy,
        source,
        expectedUserId,
      })
    );
  }
  return results;
}

export async function retryFailedLegacyAutoChargeStops({ aid } = {}) {
  const normalizedAid = String(aid ?? process.env.JPAYMENT_AID ?? "").trim();
  const maxAttempts = getStopWorkerMaxAttempts();
  const due = await PaymentOrder.findAll({
    where: {
      renewFailureCode: STOP_API_FAILED,
      stopRequested: false,
      recurringToken: { [Op.ne]: null },
    },
    order: [["renewLastAttemptAt", "ASC"], ["id", "ASC"]],
  });

  let retried = 0;
  let stopped = 0;
  let skipped = 0;
  let exhausted = 0;
  const seenAcids = new Set();

  for (const order of due) {
    const acid = String(order.recurringToken || "").trim();
    if (!acid) {
      skipped += 1;
      continue;
    }
    if (Number(order.renewRetryCount || 0) >= maxAttempts) {
      await order.update({
        renewFailureCode: STOP_API_FAILED_EXHAUSTED,
        renewNextRetryAt: null,
      });
      exhausted += 1;
      continue;
    }
    if (!isStopRetryDue(order)) {
      skipped += 1;
      continue;
    }
    const acidKey = `${order.userId || ""}:${acid}`;
    if (seenAcids.has(acidKey)) {
      skipped += 1;
      continue;
    }
    seenAcids.add(acidKey);

    retried += 1;
    const result = await stopLegacyAutoCharge({
      aid: normalizedAid,
      legacyForStop: {
        acid,
        tid: String(order.gid || "").trim(),
        legacyOrderId: order.id,
        userId: order.userId,
      },
      source: "stop-retry-worker",
      expectedUserId: order.userId,
    });
    if (result?.ok) stopped += 1;
    else if (result?.retryLater === false) exhausted += 1;
  }

  if (due.length) {
    console.log("[STOP_RECURRING] retry batch done", {
      candidates: due.length,
      retried,
      stopped,
      skipped,
      exhausted,
    });
  }
  return { candidates: due.length, retried, stopped, skipped, exhausted };
}
