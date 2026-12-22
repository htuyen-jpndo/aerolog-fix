/**
 * Admin system-notification list / retry coverage.
 * Models are in-memory fakes — this file never opens a database.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Op } from "sequelize";
import {
  getAdminSystemNotifications,
  retryAdminSystemNotificationStop,
} from "../src/controllers/systemNotifications.controller.js";
import { adminMiddleware } from "../src/middlewares/auth.middleware.js";
import { PaymentOrder } from "../src/models/paymentOrder.model.js";
import { User } from "../src/models/user.model.js";

process.env.JPAYMENT_AID = "AIDTEST";
process.env.JPAYMENT_STOP_RETRY_DELAYS_MS = "0,0,0";
process.env.PAYMENT_STOP_RETRY_BACKOFF_MS = "0";

const originals = {
  paymentFindOne: PaymentOrder.findOne,
  paymentFindAll: PaymentOrder.findAll,
  paymentFindByPk: PaymentOrder.findByPk,
  paymentUpdate: PaymentOrder.update,
  userFindAll: User.findAll,
  userFindByPk: User.findByPk,
  fetch: globalThis.fetch,
};

let orders = [];
let users = [];
let fetchCalls = [];
let fetchImpl = null;

function decorate(row) {
  row.update = async (patch) => {
    Object.assign(row, patch);
    row.updatedAt = new Date();
    return row;
  };
  return row;
}

function valuesEqual(actual, expected) {
  if (actual == null || expected == null) return actual === expected;
  return actual === expected || String(actual) === String(expected);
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
    const found = orders.filter((row) => matchWhere(row, options.where));
    if (options.order) found.sort((a, b) => compareOrder(a, b, options.order));
    return found[0] || null;
  };
  PaymentOrder.findAll = async (options = {}) => {
    const found = orders.filter((row) => matchWhere(row, options.where));
    if (options.order) found.sort((a, b) => compareOrder(a, b, options.order));
    return found;
  };
  PaymentOrder.findByPk = async (id) => orders.find((row) => valuesEqual(row.id, id)) || null;
  PaymentOrder.update = async (patch, options = {}) => {
    let count = 0;
    for (const row of orders) {
      if (!matchWhere(row, options.where)) continue;
      Object.assign(row, patch);
      count += 1;
    }
    return [count];
  };
  User.findAll = async (options = {}) => users.filter((row) => matchWhere(row, options.where));
  User.findByPk = async (id) => users.find((row) => valuesEqual(row.id, id)) || null;
  globalThis.fetch = async (url, options = {}) => {
    const params = new URLSearchParams(String(options.body || ""));
    fetchCalls.push({
      url: String(url),
      acid: params.get("acid"),
      cmd: params.get("cmd"),
    });
    if (fetchImpl) return fetchImpl(url, options);
    return { ok: true, status: 200, text: async () => "OK" };
  };
}

function restoreFakes() {
  PaymentOrder.findOne = originals.paymentFindOne;
  PaymentOrder.findAll = originals.paymentFindAll;
  PaymentOrder.findByPk = originals.paymentFindByPk;
  PaymentOrder.update = originals.paymentUpdate;
  User.findAll = originals.userFindAll;
  User.findByPk = originals.userFindByPk;
  globalThis.fetch = originals.fetch;
}

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function seed() {
  users = [
    { id: 11, name: "山田太郎", email: "yamada@example.com" },
    { id: 12, name: "佐藤花子", email: "sato@example.com" },
  ];
  orders = [
    decorate({
      id: 101,
      userId: 11,
      cod: "ORD_STOP_FAIL",
      status: "cancelled",
      recurringToken: "ACIDSTOPFAIL01",
      gid: "GID_STOP",
      renewFailureCode: "STOP_API_FAILED",
      renewRetryCount: 2,
      renewNextRetryAt: "2026-12-23",
      renewLastAttemptAt: new Date("2026-12-22T01:00:00Z"),
      stopRequested: false,
      ec: null,
      cancelledAt: new Date("2026-12-22T00:50:00Z"),
      createdAt: new Date("2026-12-01T00:00:00Z"),
      updatedAt: new Date("2026-12-22T01:00:00Z"),
    }),
    decorate({
      id: 102,
      userId: 12,
      cod: "ORD_AMOUNT",
      status: "failed",
      recurringToken: null,
      renewFailureCode: null,
      renewRetryCount: 0,
      stopRequested: false,
      ec: "AMOUNT_MISMATCH",
      createdAt: new Date("2026-12-20T00:00:00Z"),
      updatedAt: new Date("2026-12-20T00:00:00Z"),
    }),
    decorate({
      id: 103,
      userId: 11,
      cod: "ORD_RENEW",
      status: "paid",
      recurringToken: "ACIDRENEW01",
      renewFailureCode: "AUTO_RENEW_RST_2",
      renewRetryCount: 1,
      stopRequested: false,
      ec: "E01",
      createdAt: new Date("2026-12-18T00:00:00Z"),
      updatedAt: new Date("2026-12-21T00:00:00Z"),
    }),
    decorate({
      id: 104,
      userId: 12,
      cod: "ORD_RESOLVED",
      status: "cancelled",
      recurringToken: "ACIDRESOLVED1",
      renewFailureCode: "STOP_API_RESOLVED",
      renewRetryCount: 3,
      stopRequested: true,
      stopRequestedAt: new Date("2026-12-21T12:00:00Z"),
      createdAt: new Date("2026-12-10T00:00:00Z"),
      updatedAt: new Date("2026-12-21T12:00:00Z"),
    }),
    decorate({
      id: 105,
      userId: 11,
      cod: "ORD_SUPERSEDED_OK",
      status: "cancelled",
      recurringToken: "ACIDOKSTOP",
      renewFailureCode: "SUPERSEDED_BY_NEW_SUBSCRIPTION",
      stopRequested: true,
      createdAt: new Date("2026-12-11T00:00:00Z"),
      updatedAt: new Date("2026-12-11T00:00:00Z"),
    }),
  ];
  fetchCalls = [];
  fetchImpl = null;
  process.env.JPAYMENT_AID = "AIDTEST";
}

before(() => {
  installFakes();
});

after(() => {
  restoreFakes();
});

beforeEach(() => {
  seed();
});

test("admin middleware rejects non-admin users", async () => {
  const res = mockRes();
  let nextCalled = false;
  await adminMiddleware(
    { user: { id: 11, role: "user" } },
    res,
    () => {
      nextCalled = true;
    }
  );
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test("lists unresolved payment alerts with masked acid and user info", async () => {
  const res = mockRes();
  await getAdminSystemNotifications({ query: { status: "unresolved", type: "all" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.unresolvedCount, 3);
  assert.equal(res.body.items.length, 3);
  const stopItem = res.body.items.find((item) => item.orderId === 101);
  assert.equal(stopItem.type, "stop_failed");
  assert.equal(stopItem.userName, "山田太郎");
  assert.equal(stopItem.userEmail, "yamada@example.com");
  assert.equal(stopItem.cod, "ORD_STOP_FAIL");
  assert.equal(stopItem.acidMasked, "ACID***01");
  assert.equal(stopItem.failureCode, "STOP_API_FAILED");
  assert.equal(stopItem.retryCount, 2);
  assert.equal(stopItem.canRetry, true);
  assert.equal(stopItem.status, "unresolved");
  assert.equal(res.body.items.some((item) => item.orderId === 104), false);
  assert.equal(res.body.items.some((item) => item.orderId === 105), false);
});

test("filters resolved notifications and by type", async () => {
  const resolved = mockRes();
  await getAdminSystemNotifications({ query: { status: "resolved", type: "all" } }, resolved);
  assert.equal(resolved.body.items.length, 1);
  assert.equal(resolved.body.items[0].orderId, 104);
  assert.equal(resolved.body.items[0].canRetry, false);

  const mismatch = mockRes();
  await getAdminSystemNotifications({ query: { status: "all", type: "payment_mismatch" } }, mismatch);
  assert.equal(mismatch.body.items.length, 1);
  assert.equal(mismatch.body.items[0].failureCode, "AMOUNT_MISMATCH");
  assert.equal(mismatch.body.unresolvedCount, 3);
});

test("manual retry stops a STOP_API_FAILED order and marks it resolved", async () => {
  const res = mockRes();
  await retryAdminSystemNotificationStop({ params: { orderId: "101" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].acid, "ACIDSTOPFAIL01");
  assert.equal(fetchCalls[0].cmd, "1");
  const order = orders.find((row) => row.id === 101);
  assert.equal(order.stopRequested, true);
  assert.equal(order.renewFailureCode, "STOP_API_RESOLVED");
  assert.equal(res.body.notification.status, "resolved");
  assert.equal(res.body.unresolvedCount, 2);
});

test("manual retry records failure when gateway stop fails", async () => {
  fetchImpl = async () => ({ ok: false, status: 500, text: async () => "ER003" });
  const res = mockRes();
  await retryAdminSystemNotificationStop({ params: { orderId: "101" } }, res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.ok, false);
  const order = orders.find((row) => row.id === 101);
  assert.equal(order.stopRequested, false);
  assert.equal(order.renewFailureCode, "STOP_API_FAILED");
  assert.equal(order.renewRetryCount, 3);
});

test("retry rejects non-stop alerts and already stopped orders", async () => {
  const mismatch = mockRes();
  await retryAdminSystemNotificationStop({ params: { orderId: "102" } }, mismatch);
  assert.equal(mismatch.statusCode, 400);

  orders.find((row) => row.id === 101).stopRequested = true;
  const stopped = mockRes();
  await retryAdminSystemNotificationStop({ params: { orderId: "101" } }, stopped);
  assert.equal(stopped.statusCode, 409);
  assert.equal(fetchCalls.length, 0);
});
