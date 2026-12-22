import { retryFailedLegacyAutoChargeStops } from "../utils/legacyAutoChargeStop.js";

let intervalId = null;

export async function runStopFailedLegacyAutoChargeBatch() {
  return retryFailedLegacyAutoChargeStops();
}

export function startStopFailedLegacyAutoChargeWorker() {
  const raw = String(process.env.PAYMENT_STOP_RETRY_WORKER_ENABLED || "true").trim().toLowerCase();
  const enabled = raw !== "false" && raw !== "0" && raw !== "off" && raw !== "no";
  if (!enabled) return;
  const ms = Number(process.env.PAYMENT_STOP_RETRY_INTERVAL_MS) || 300000;
  if (intervalId) clearInterval(intervalId);
  intervalId = setInterval(() => {
    runStopFailedLegacyAutoChargeBatch().catch((e) =>
      console.error("[STOP_RECURRING] retry interval error", e)
    );
  }, ms);
  console.log(`✅ Legacy auto-charge stop retry worker enabled (every ${ms}ms)`);
  runStopFailedLegacyAutoChargeBatch().catch((e) =>
    console.error("[STOP_RECURRING] retry initial run error", e)
  );
}
