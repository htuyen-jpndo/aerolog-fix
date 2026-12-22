import { Op } from "sequelize";
import { PaymentOrder } from "../models/paymentOrder.model.js";
import { User } from "../models/user.model.js";
import { maskJPaymentAcid } from "./jpaymentGateway.js";
import {
  STOP_API_FAILED,
  STOP_API_FAILED_EXHAUSTED,
  STOP_API_RESOLVED,
  SUPERSEDED_BY_NEW_SUBSCRIPTION,
} from "./legacyAutoChargeStop.js";

const IGNORED_FAILURE_CODES = new Set([
  SUPERSEDED_BY_NEW_SUBSCRIPTION,
  "GATEWAY_REFUNDED",
]);

const STOP_FAILURE_CODES = new Set([
  STOP_API_FAILED,
  STOP_API_FAILED_EXHAUSTED,
  "GATEWAY_REFUNDED_STOP_FAILED",
]);

const TYPE_LABELS_JA = {
  stop_failed: "旧契約の自動課金停止失敗",
  payment_mismatch: "決済内容の不一致",
  renewal_failed: "自動更新失敗",
  payment_failed: "決済失敗",
};

function failureReasonJa(code, type) {
  const c = String(code || "").trim();
  if (c === STOP_API_FAILED) return "J-Payment 自動課金停止 API が失敗しました";
  if (c === STOP_API_FAILED_EXHAUSTED) return "自動課金停止の再試行上限に達しました";
  if (c === STOP_API_RESOLVED) return "自動課金停止が完了しました";
  if (c === "GATEWAY_REFUNDED_STOP_FAILED") return "返金後の自動課金停止に失敗しました";
  if (c === "AMOUNT_MISMATCH") return "決済金額が注文金額と一致しません";
  if (c === "IDENTITY_MISMATCH") return "決済の注文識別子が一致しません";
  if (c.startsWith("AUTO_RENEW_RST_")) return `自動更新の結果コード ${c.replace("AUTO_RENEW_RST_", "")}`;
  if (type === "renewal_failed") return c ? `自動更新エラー (${c})` : "自動更新に失敗しました";
  if (type === "payment_failed") return c ? `決済エラー (${c})` : "決済に失敗しました";
  return c || "システムエラー";
}

export function classifyPaymentOrderAlert(order) {
  if (!order) return null;
  const failureCode = String(order.renewFailureCode || "").trim();
  const ec = String(order.ec || "").trim();
  const status = String(order.status || "").trim();

  if (failureCode === STOP_API_RESOLVED) {
    return {
      type: "stop_failed",
      resolved: true,
      failureCode,
    };
  }
  if (STOP_FAILURE_CODES.has(failureCode)) {
    return {
      type: "stop_failed",
      resolved: Boolean(order.stopRequested),
      failureCode,
    };
  }
  if (ec === "AMOUNT_MISMATCH" || ec === "IDENTITY_MISMATCH") {
    return {
      type: "payment_mismatch",
      resolved: false,
      failureCode: ec,
    };
  }
  if (failureCode && !IGNORED_FAILURE_CODES.has(failureCode)) {
    return {
      type: "renewal_failed",
      resolved: false,
      failureCode,
    };
  }
  if (status === "failed") {
    return {
      type: "payment_failed",
      resolved: false,
      failureCode: ec || failureCode || "PAYMENT_FAILED",
    };
  }
  return null;
}

function toNotificationItem(order, user) {
  const classified = classifyPaymentOrderAlert(order);
  if (!classified) return null;
  const acid = String(order.recurringToken || "").trim();
  const timestamp =
    order.renewLastAttemptAt || order.cancelledAt || order.updatedAt || order.createdAt || null;
  const canRetry =
    classified.type === "stop_failed" &&
    !classified.resolved &&
    !order.stopRequested &&
    Boolean(acid) &&
    (classified.failureCode === STOP_API_FAILED ||
      classified.failureCode === STOP_API_FAILED_EXHAUSTED ||
      classified.failureCode === "GATEWAY_REFUNDED_STOP_FAILED");

  return {
    id: order.id,
    orderId: order.id,
    type: classified.type,
    typeLabel: TYPE_LABELS_JA[classified.type] || classified.type,
    status: classified.resolved ? "resolved" : "unresolved",
    timestamp,
    userId: order.userId ?? user?.id ?? null,
    userName: user?.name || null,
    userEmail: user?.email || null,
    cod: order.cod || null,
    acidMasked: acid ? maskJPaymentAcid(acid) : null,
    failureCode: classified.failureCode,
    failureReason: failureReasonJa(classified.failureCode, classified.type),
    retryCount: Number(order.renewRetryCount || 0),
    nextRetryAt: order.renewNextRetryAt || null,
    lastAttemptAt: order.renewLastAttemptAt || null,
    orderStatus: order.status || null,
    stopRequested: Boolean(order.stopRequested),
    canRetry,
  };
}

function matchesFilters(item, { status, type }) {
  if (status === "unresolved" && item.status !== "unresolved") return false;
  if (status === "resolved" && item.status !== "resolved") return false;
  if (type && type !== "all" && item.type !== type) return false;
  return true;
}

export async function listSystemNotifications({
  status = "all",
  type = "all",
  limit = 200,
} = {}) {
  const normalizedStatus = ["all", "unresolved", "resolved"].includes(status) ? status : "all";
  const normalizedType = [
    "all",
    "stop_failed",
    "payment_mismatch",
    "renewal_failed",
    "payment_failed",
  ].includes(type)
    ? type
    : "all";
  const cap = Math.min(Math.max(Number(limit) || 200, 1), 500);

  const orders = await PaymentOrder.findAll({
    where: {
      [Op.or]: [
        { renewFailureCode: { [Op.ne]: null } },
        { status: "failed" },
        { ec: { [Op.in]: ["AMOUNT_MISMATCH", "IDENTITY_MISMATCH"] } },
      ],
    },
    order: [["updatedAt", "DESC"], ["id", "DESC"]],
  });

  const userIds = [...new Set(orders.map((row) => row.userId).filter((id) => id != null))];
  const users = userIds.length
    ? await User.findAll({
        where: { id: { [Op.in]: userIds } },
        attributes: ["id", "name", "email"],
      })
    : [];
  const usersById = new Map(users.map((user) => [Number(user.id), user]));

  const allItems = [];
  for (const order of orders) {
    const item = toNotificationItem(order, usersById.get(Number(order.userId)));
    if (item) allItems.push(item);
  }

  const unresolvedCount = allItems.filter((item) => item.status === "unresolved").length;
  const filtered = allItems.filter((item) =>
    matchesFilters(item, { status: normalizedStatus, type: normalizedType })
  );

  return {
    unresolvedCount,
    total: filtered.length,
    status: normalizedStatus,
    type: normalizedType,
    items: filtered.slice(0, cap),
  };
}

export async function getSystemNotificationByOrderId(orderId) {
  const order = await PaymentOrder.findByPk(orderId);
  if (!order) return null;
  const user = order.userId
    ? await User.findByPk(order.userId, { attributes: ["id", "name", "email"] })
    : null;
  return toNotificationItem(order, user);
}
