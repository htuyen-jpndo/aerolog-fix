import { PaymentOrder } from "../models/paymentOrder.model.js";
import { stopLegacyAutoCharge } from "../utils/legacyAutoChargeStop.js";
import {
  getSystemNotificationByOrderId,
  listSystemNotifications,
} from "../utils/systemNotifications.js";

function toIntOrNull(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

export async function getAdminSystemNotifications(req, res) {
  try {
    const status = req.query.status != null ? String(req.query.status).trim() : "all";
    const type = req.query.type != null ? String(req.query.type).trim() : "all";
    const limit = req.query.limit;
    const payload = await listSystemNotifications({ status, type, limit });
    return res.json(payload);
  } catch (err) {
    console.error("❌ getAdminSystemNotifications error:", err);
    return res.status(500).json({ error: "Server error" });
  }
}

export async function retryAdminSystemNotificationStop(req, res) {
  try {
    const orderId = toIntOrNull(req.params.orderId);
    if (!orderId) {
      return res.status(400).json({ error: "Invalid orderId" });
    }

    const order = await PaymentOrder.findByPk(orderId);
    if (!order) {
      return res.status(404).json({ error: "Payment order not found" });
    }

    const notification = await getSystemNotificationByOrderId(orderId);
    if (!notification || notification.type !== "stop_failed") {
      return res.status(400).json({
        error: "This order is not a retryable auto-charge stop failure",
      });
    }
    if (order.stopRequested) {
      return res.status(409).json({
        error: "Auto-charge stop was already requested for this order",
        notification,
      });
    }
    if (!notification.canRetry) {
      return res.status(400).json({
        error: "This stop failure cannot be retried",
        notification,
      });
    }

    const aid = String(process.env.JPAYMENT_AID || "").trim();
    const result = await stopLegacyAutoCharge({
      aid,
      legacyForStop: {
        acid: String(order.recurringToken || "").trim(),
        tid: String(order.gid || "").trim(),
        legacyOrderId: order.id,
        userId: order.userId,
      },
      source: "admin-manual-retry",
      expectedUserId: order.userId,
    });

    const updated = await getSystemNotificationByOrderId(orderId);
    const list = await listSystemNotifications({ status: "all", type: "all" });
    if (result?.skipped && result.reason === "already_requested") {
      return res.status(409).json({
        ok: true,
        result,
        notification: updated,
        unresolvedCount: list.unresolvedCount,
      });
    }
    const ok = Boolean(result?.ok);
    return res.status(ok ? 200 : 502).json({
      ok,
      result,
      notification: updated,
      unresolvedCount: list.unresolvedCount,
    });
  } catch (err) {
    console.error("❌ retryAdminSystemNotificationStop error:", err);
    return res.status(500).json({ error: "Server error" });
  }
}
