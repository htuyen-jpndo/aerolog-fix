/**
 * Upgrade / plan-change legacy recurring-stop coverage.
 * Models are in-memory fakes — this file never opens a database.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Op } from "sequelize";
import { sequelize } from "../src/config/db.js";
import {
  initPaymentOrder,
  paymentCallback,
  paymentReturn,
} from "../src/controllers/paymentCallback.controller.js";
import { PaymentOrder } from "../src/models/paymentOrder.model.js";
import { User } from "../src/models/user.model.js";
import {
  retryFailedLegacyAutoChargeStops,
  stopLegacyAutoCharge,
  STOP_API_FAILED,
  STOP_API_FAILED_EXHAUSTED,
} from "../src/utils/legacyAutoChargeStop.js";

process.env.JPAYMENT_AID = "AIDTEST";
process.env.JPAYMENT_STOP_RETRY_DELAYS_MS = "0,0,0";
process.env.PAYMENT_STOP_RETRY_BACKOFF_MS = "0";
process.env.PAYMENT_STOP_RETRY_MAX_ATTEMPTS = "8";
process.env.PAYMENT_FRONTEND_RETURN_URL = "http://localhost/payment-result";
process.env.PAYMENT_PRICE_MONTHLY_PERSONAL = "1320";
process.env.PAYMENT_PRICE_MONTHLY_COMPANY = "2980";

const DAY_MS = 24 * 60 * 60 * 1000;
const USER_ID = 41001;

const originals = {
  findOne: PaymentOrder.findOne,
  findAll: PaymentOrder.findAll,
  findByPk: PaymentOrder.findByPk,
  create: PaymentOrder.create,
  update: PaymentOrder.update,
  destroy: PaymentOrder.destroy,
  transaction: sequelize.transaction,
  userUpdate: User.update,
  fetch: globalThis.fetch,
};

let rows = [];
let nextId = 1;
let fetchCalls = [];
let fetchImpl = null;

function decorate(row) {
  row.update = async (patch) => {
    Object.assign(row, patch);
    row.updatedAt = new Date();
    return row;
  };
  row.reload = async () => row;
  return row;
}

function valuesEqual(actual, expected) {
  if (actual instanceof Date || expected instanceof Date) {
    const at = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
    const et = expected instanceof Date ? expected.getTime() : new Date(expected).getTime();
    return at === et;
  }
  if (actual == null || expected == null) return actual === expected;
  return actual === expected || String(actual) === String(expected);
}

function compareScalar(actual, expected) {
  const av = actual instanceof Date ? actual.getTime() : actual;
  const ev = expected instanceof Date ? expected.getTime() : expected;
  return { av, ev };
}

function matchWhere(row, where) {
  if (!where || typeof where !== "object") return true;
  for (const key of Reflect.ownKeys(where)) {
    if (key === Op.or) {
      if (!where[key].some((part) => matchWhere(row, part))) return false;
      continue;
    }
    if (key === Op.and) {
      if (!where[key].every((part) => matchWhere(row, part))) return false;
      continue;
    }
    const expected = where[key];
    const actual = row[key];
    if (expected && typeof expected === "object" && !(expected instanceof Date)) {
      const ek = Reflect.ownKeys(expected);
      if (ek.includes(Op.in)) {
        if (!expected[Op.in].some((item) => valuesEqual(actual, item))) return false;
        continue;
      }
      if (ek.includes(Op.ne)) {
        const banned = expected[Op.ne];
        if (banned == null) {
          if (actual == null || actual === "") return false;
        } else if (valuesEqual(actual, banned)) {
          return false;
        }
        continue;
      }
      if (ek.includes(Op.lt) || ek.includes(Op.lte) || ek.includes(Op.gt) || ek.includes(Op.gte)) {
        const { av } = compareScalar(actual, actual);
        if (av == null) return false;
        if (ek.includes(Op.lt)) {
          const { ev } = compareScalar(actual, expected[Op.lt]);
          if (!(av < ev)) return false;
        }
        if (ek.includes(Op.lte)) {
          const { ev } = compareScalar(actual, expected[Op.lte]);
          if (!(av <= ev)) return false;
        }
        if (ek.includes(Op.gt)) {
          const { ev } = compareScalar(actual, expected[Op.gt]);
          if (!(av > ev)) return false;
        }
        if (ek.includes(Op.gte)) {
          const { ev } = compareScalar(actual, expected[Op.gte]);
          if (!(av >= ev)) return false;
        }
        continue;
      }
      return false;
    }
    if (!valuesEqual(actual, expected)) return false;
  }
  return true;
}

function compareOrder(a, b, order) {
  for (const item of order) {
    const field = item[0];
    const dir = String(item[1] || "ASC").toUpperCase();
    const av = a[field] instanceof Date ? a[field].getTime() : a[field];
    const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
    if (av === bv) continue;
    if (av == null) return dir === "DESC" ? 1 : -1;
    if (bv == null) return dir === "DESC" ? -1 : 1;
    if (av < bv) return dir === "DESC" ? 1 : -1;
    return dir === "DESC" ? -1 : 1;
  }
  return 0;
}

function installFakes() {
  PaymentOrder.findOne = async (options = {}) => {
    const found = rows.filter((row) => matchWhere(row, options.where));
    if (options.order) found.sort((a, b) => compareOrder(a, b, options.order));
    return found[0] || null;
  };
  PaymentOrder.findAll = async (options = {}) => {
    const found = rows.filter((row) => matchWhere(row, options.where));
    if (options.order) found.sort((a, b) => compareOrder(a, b, options.order));
    return found;
  };
  PaymentOrder.findByPk = async (id) => rows.find((row) => valuesEqual(row.id, id)) || null;
  PaymentOrder.create = async (values) => {
    const row = decorate({
      id: nextId++,
      status: "pending",
      autoRenew: true,
      cancelledAt: null,
      sourceOrderId: null,
      renewalForPeriodEndAt: null,
      recurringToken: null,
      stopRequested: false,
      stopRequestedAt: null,
      renewFailureCode: null,
      renewRetryCount: 0,
      renewNextRetryAt: null,
      renewLastAttemptAt: null,
      paidAt: null,
      gid: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...values,
    });
    rows.push(row);
    return row;
  };
  PaymentOrder.update = async (patch, options = {}) => {
    let count = 0;
    for (const row of rows) {
      if (!matchWhere(row, options.where)) continue;
      Object.assign(row, patch);
      count += 1;
    }
    return [count];
  };
  PaymentOrder.destroy = async (options = {}) => {
    const beforeCount = rows.length;
    rows = rows.filter((row) => !matchWhere(row, options.where));
    return beforeCount - rows.length;
  };
  sequelize.transaction = async (arg, maybeFn) => {
    const fn = typeof arg === "function" ? arg : maybeFn;
    return fn({ LOCK: { UPDATE: "UPDATE" } });
  };
  User.update = async () => [1];
  globalThis.fetch = async (url, options = {}) => {
    const body = String(options.body || "");
    const params = new URLSearchParams(body);
    fetchCalls.push({
      url: String(url),
      acid: params.get("acid"),
      cmd: params.get("cmd"),
      aid: params.get("aid"),
    });
    if (fetchImpl) return fetchImpl(url, options);
    return {
      ok: true,
      status: 200,
      text: async () => "OK",
    };
  };
}

function restoreFakes() {
  PaymentOrder.findOne = originals.findOne;
  PaymentOrder.findAll = originals.findAll;
  PaymentOrder.findByPk = originals.findByPk;
  PaymentOrder.create = originals.create;
  PaymentOrder.update = originals.update;
  PaymentOrder.destroy = originals.destroy;
  sequelize.transaction = originals.transaction;
  User.update = originals.userUpdate;
  globalThis.fetch = originals.fetch;
}

function paidOrder(partial) {
  return decorate({
    userId: USER_ID,
    paymentMethod: "CREDIT_CARD",
    autoRenew: true,
    stopRequested: false,
    cancelledAt: null,
    sourceOrderId: null,
    renewalForPeriodEndAt: null,
    renewFailureCode: null,
    renewRetryCount: 0,
    paidAt: new Date(Date.now() - 10 * DAY_MS),
    periodStartAt: new Date(Date.now() - 10 * DAY_MS),
    periodEndAt: new Date(Date.now() + 20 * DAY_MS),
    createdAt: new Date(Date.now() - 10 * DAY_MS),
    updatedAt: new Date(Date.now() - 10 * DAY_MS),
    resultToken: `result-${partial.id || nextId}`,
    resultTokenExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    ...partial,
  });
}

function resetRows(seedRows = []) {
  rows = seedRows.map((row) => decorate({ ...row }));
  nextId = rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;
  fetchCalls = [];
  fetchImpl = null;
  process.env.JPAYMENT_AID = "AIDTEST";
}

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    redirect(code, url) {
      this.statusCode = code;
      this.body = url;
      return this;
    },
    set() {
      return this;
    },
  };
}

function mockReq({ pathname, query, routePath, body, user }) {
  const qs = query ? new URLSearchParams(query).toString() : "";
  return {
    method: query ? "GET" : "POST",
    originalUrl: qs ? `${pathname}?${qs}` : pathname,
    url: qs ? `${pathname}?${qs}` : pathname,
    path: pathname,
    ip: "127.0.0.1",
    headers: { "user-agent": "payment-upgrade-test" },
    query: query || {},
    body: body || {},
    params: {},
    user: user || { id: USER_ID },
    route: { path: routePath },
    protocol: "http",
    get() {
      return "localhost:5000";
    },
  };
}

function stoppedAcids() {
  return [...new Set(fetchCalls.map((call) => call.acid).filter(Boolean))];
}

before(() => {
  installFakes();
});

after(() => {
  restoreFakes();
});

beforeEach(() => {
  resetRows();
});

test("payment return without acid then callback backfills recurringToken", async () => {
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_41001_personal_monthly_pending",
      uidToken: "uid-pending-1",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "pending",
      paidAt: null,
      gid: null,
      recurringToken: null,
      periodStartAt: null,
      periodEndAt: null,
    }),
  ]);

  const returnRes = mockRes();
  await paymentReturn(
    mockReq({
      pathname: "/api/payment/return",
      routePath: "/return",
      query: {
        gid: "GID_RETURN_NO_ACID",
        rst: "1",
        cod: "ORD_41001_personal_monthly_pending",
        uid: "uid-pending-1",
        am: "1320",
      },
    }),
    returnRes
  );
  assert.equal(rows[0].status, "paid");
  assert.equal(rows[0].recurringToken, null);

  const callbackRes = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/callback",
      routePath: "/callback",
      query: {
        gid: "GID_RETURN_NO_ACID",
        rst: "1",
        cod: "ORD_41001_personal_monthly_pending",
        uid: "uid-pending-1",
        am: "1320",
        acid: "ACID_BACKFILL_1",
      },
    }),
    callbackRes
  );
  assert.equal(callbackRes.statusCode, 200);
  assert.equal(rows[0].status, "paid");
  assert.equal(rows[0].recurringToken, "ACID_BACKFILL_1");
  assert.equal(rows[0].gid, "GID_RETURN_NO_ACID");
});

test("upgrade stops every leftover paid acid, not only the newest", async () => {
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_OLD_A",
      uidToken: "uid-old-a",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "paid",
      gid: "GID_OLD_A",
      recurringToken: "ACID_OLD_A",
      createdAt: new Date(Date.now() - 20 * DAY_MS),
    }),
    paidOrder({
      id: 2,
      cod: "ORD_OLD_B",
      uidToken: "uid-old-b",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "paid",
      gid: "GID_OLD_B",
      recurringToken: "ACID_OLD_B",
      createdAt: new Date(Date.now() - 5 * DAY_MS),
    }),
    paidOrder({
      id: 3,
      cod: "ORD_NEW_COMPANY",
      uidToken: "uid-new-company",
      planType: "monthly",
      accountType: "company",
      expectedAmount: 2980,
      status: "pending",
      paidAt: null,
      gid: null,
      recurringToken: null,
      periodStartAt: null,
      periodEndAt: null,
    }),
  ]);

  const res = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/callback",
      routePath: "/callback",
      query: {
        gid: "GID_NEW_COMPANY",
        rst: "1",
        cod: "ORD_NEW_COMPANY",
        uid: "uid-new-company",
        am: "2980",
        acid: "ACID_NEW_COMPANY",
      },
    }),
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(rows.find((row) => row.id === 3).status, "paid");
  assert.equal(rows.find((row) => row.id === 1).status, "cancelled");
  assert.equal(rows.find((row) => row.id === 2).status, "cancelled");
  assert.deepEqual(stoppedAcids().sort(), ["ACID_OLD_A", "ACID_OLD_B"]);
  assert.equal(rows.find((row) => row.id === 1).stopRequested, true);
  assert.equal(rows.find((row) => row.id === 2).stopRequested, true);
  assert.equal(rows.find((row) => row.id === 3).stopRequested, false);
  assert.ok(fetchCalls.every((call) => call.cmd === "1"));
});

test("upgrade also stops a previously superseded acid that was never stopped", async () => {
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_SUPERSEDED",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "cancelled",
      cancelledAt: new Date(Date.now() - 2 * DAY_MS),
      autoRenew: false,
      gid: "GID_SUPERSEDED",
      recurringToken: "ACID_SUPERSEDED",
      renewFailureCode: "SUPERSEDED_BY_NEW_SUBSCRIPTION",
    }),
    paidOrder({
      id: 2,
      cod: "ORD_CURRENT_PERSONAL",
      uidToken: "uid-current-personal",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "paid",
      gid: "GID_CURRENT",
      recurringToken: "ACID_CURRENT",
    }),
    paidOrder({
      id: 3,
      cod: "ORD_NEW_COMPANY_2",
      uidToken: "uid-new-company-2",
      planType: "monthly",
      accountType: "company",
      expectedAmount: 2980,
      status: "pending",
      paidAt: null,
      gid: null,
      recurringToken: null,
    }),
  ]);

  const res = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/callback",
      routePath: "/callback",
      query: {
        gid: "GID_NEW_2",
        rst: "1",
        cod: "ORD_NEW_COMPANY_2",
        uid: "uid-new-company-2",
        am: "2980",
        acid: "ACID_NEW_2",
      },
    }),
    res
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(stoppedAcids().sort(), ["ACID_CURRENT", "ACID_SUPERSEDED"]);
});

test("late callback on a superseded order backfills acid and stops that contract", async () => {
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_OLD_NO_ACID",
      uidToken: "uid-old-no-acid",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "cancelled",
      cancelledAt: new Date(),
      autoRenew: false,
      gid: "GID_OLD_NO_ACID",
      recurringToken: null,
      renewFailureCode: "SUPERSEDED_BY_NEW_SUBSCRIPTION",
    }),
    paidOrder({
      id: 2,
      cod: "ORD_CURRENT_COMPANY",
      uidToken: "uid-current-company",
      planType: "monthly",
      accountType: "company",
      expectedAmount: 2980,
      status: "paid",
      gid: "GID_CURRENT_COMPANY",
      recurringToken: "ACID_CURRENT_COMPANY",
    }),
  ]);

  const res = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/callback",
      routePath: "/callback",
      query: {
        gid: "GID_OLD_NO_ACID",
        rst: "1",
        cod: "ORD_OLD_NO_ACID",
        uid: "uid-old-no-acid",
        am: "1320",
        acid: "ACID_LATE_OLD",
      },
    }),
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(rows.find((row) => row.id === 1).recurringToken, "ACID_LATE_OLD");
  assert.equal(rows.find((row) => row.id === 1).status, "cancelled");
  assert.deepEqual(stoppedAcids(), ["ACID_LATE_OLD"]);
  assert.equal(rows.find((row) => row.id === 2).stopRequested, false);
});

test("zero-yen plan change stops the previous J-Payment contract", async () => {
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_COMPANY_PAID",
      planType: "monthly",
      accountType: "company",
      expectedAmount: 2980,
      am: 2980,
      status: "paid",
      gid: "GID_COMPANY_PAID",
      recurringToken: "ACID_COMPANY_PAID",
    }),
  ]);

  const res = mockRes();
  await initPaymentOrder(
    mockReq({
      pathname: "/api/payment/checkout/init",
      routePath: "/checkout/init",
      body: { planType: "monthly", accountType: "personal" },
    }),
    res
  );

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.paymentRequired, false);
  assert.equal(res.body.order.amount, 0);
  const old = rows.find((row) => row.id === 1);
  const created = rows.find((row) => row.id !== 1);
  assert.equal(old.status, "cancelled");
  assert.equal(created.status, "paid");
  assert.equal(created.accountType, "personal");
  assert.deepEqual(stoppedAcids(), ["ACID_COMPANY_PAID"]);
  assert.equal(old.stopRequested, true);
});

test("missing JPAYMENT_AID records STOP_API_FAILED instead of silently skipping", async () => {
  process.env.JPAYMENT_AID = "";
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_PERSONAL_AID",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "paid",
      gid: "GID_PERSONAL_AID",
      recurringToken: "ACID_PERSONAL_AID",
    }),
    paidOrder({
      id: 2,
      cod: "ORD_COMPANY_AID",
      uidToken: "uid-company-aid",
      planType: "monthly",
      accountType: "company",
      expectedAmount: 2980,
      status: "pending",
      paidAt: null,
      gid: null,
      recurringToken: null,
    }),
  ]);
  process.env.JPAYMENT_AID = "";

  const res = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/callback",
      routePath: "/callback",
      query: {
        gid: "GID_COMPANY_AID",
        rst: "1",
        cod: "ORD_COMPANY_AID",
        uid: "uid-company-aid",
        am: "2980",
        acid: "ACID_COMPANY_AID",
      },
    }),
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(fetchCalls.length, 0);
  const old = rows.find((row) => row.id === 1);
  assert.equal(old.status, "cancelled");
  assert.equal(old.renewFailureCode, STOP_API_FAILED);
  assert.equal(old.stopRequested, false);
});

test("STOP_API_FAILED orders are retried by the worker and then marked stopped", async () => {
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_RETRY",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "cancelled",
      cancelledAt: new Date(),
      autoRenew: false,
      gid: "GID_RETRY",
      recurringToken: "ACID_RETRY",
      renewFailureCode: STOP_API_FAILED,
      renewRetryCount: 1,
      renewLastAttemptAt: new Date(Date.now() - 1000),
      stopRequested: false,
    }),
  ]);

  const result = await retryFailedLegacyAutoChargeStops({ aid: "AIDTEST" });
  assert.equal(result.retried, 1);
  assert.equal(result.stopped, 1);
  assert.deepEqual(stoppedAcids(), ["ACID_RETRY"]);
  assert.equal(rows[0].stopRequested, true);
  assert.equal(rows[0].renewFailureCode, "STOP_API_RESOLVED");
});

test("failed acsgate stop is recorded and retried until the cap is exhausted", async () => {
  process.env.PAYMENT_STOP_RETRY_MAX_ATTEMPTS = "2";
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_FAIL_STOP",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "paid",
      gid: "GID_FAIL_STOP",
      recurringToken: "ACID_FAIL_STOP",
    }),
    paidOrder({
      id: 2,
      cod: "ORD_FAIL_NEW",
      uidToken: "uid-fail-new",
      planType: "monthly",
      accountType: "company",
      expectedAmount: 2980,
      status: "pending",
      paidAt: null,
      gid: null,
      recurringToken: null,
    }),
  ]);
  fetchImpl = async () => ({
    ok: false,
    status: 500,
    text: async () => "ER003",
  });

  const res = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/callback",
      routePath: "/callback",
      query: {
        gid: "GID_FAIL_NEW",
        rst: "1",
        cod: "ORD_FAIL_NEW",
        uid: "uid-fail-new",
        am: "2980",
        acid: "ACID_FAIL_NEW",
      },
    }),
    res
  );
  const old = rows.find((row) => row.id === 1);
  assert.equal(old.renewFailureCode, STOP_API_FAILED);
  assert.equal(old.renewRetryCount, 1);

  await retryFailedLegacyAutoChargeStops({ aid: "AIDTEST" });
  assert.equal(old.renewRetryCount, 2);
  assert.equal(old.renewFailureCode, STOP_API_FAILED_EXHAUSTED);

  const callsAfterCap = fetchCalls.length;
  const again = await retryFailedLegacyAutoChargeStops({ aid: "AIDTEST" });
  assert.equal(again.retried, 0);
  assert.equal(fetchCalls.length, callsAfterCap);
  process.env.PAYMENT_STOP_RETRY_MAX_ATTEMPTS = "8";
});

test("duplicate acsgate stop response is treated as success", async () => {
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_DUP",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "cancelled",
      gid: "GID_DUP",
      recurringToken: "ACID_DUP",
      renewFailureCode: "SUPERSEDED_BY_NEW_SUBSCRIPTION",
      stopRequested: false,
    }),
  ]);
  fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => "already stopped",
  });

  const result = await stopLegacyAutoCharge({
    aid: "AIDTEST",
    legacyForStop: { legacyOrderId: 1, acid: "ACID_DUP", userId: USER_ID },
    source: "test",
    expectedUserId: USER_ID,
  });
  assert.equal(result.ok, true);
  assert.equal(rows[0].stopRequested, true);
});

test("stopLegacyAutoCharge refuses a user mismatch and skips already requested stops", async () => {
  resetRows([
    paidOrder({
      id: 1,
      cod: "ORD_GUARD",
      planType: "monthly",
      accountType: "personal",
      expectedAmount: 1320,
      status: "cancelled",
      gid: "GID_GUARD",
      recurringToken: "ACID_GUARD",
      stopRequested: false,
    }),
  ]);

  const mismatch = await stopLegacyAutoCharge({
    aid: "AIDTEST",
    legacyForStop: { legacyOrderId: 1, acid: "ACID_GUARD", userId: USER_ID },
    expectedUserId: 99999,
  });
  assert.equal(mismatch.skipped, true);
  assert.equal(mismatch.reason, "user_mismatch");
  assert.equal(fetchCalls.length, 0);

  rows[0].stopRequested = true;
  const duplicate = await stopLegacyAutoCharge({
    aid: "AIDTEST",
    legacyForStop: { legacyOrderId: 1, acid: "ACID_GUARD", userId: USER_ID },
    expectedUserId: USER_ID,
  });
  assert.equal(duplicate.skipped, true);
  assert.equal(duplicate.reason, "already_requested");
  assert.equal(fetchCalls.length, 0);
});
