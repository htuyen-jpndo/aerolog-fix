/**
 * Callback idempotency. Models are in-memory fakes — this file never opens a database
 * or calls the gateway (fetch is stubbed).
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Op } from "sequelize";
import { sequelize } from "../src/config/db.js";
import { paymentCallback, paymentReturn } from "../src/controllers/paymentCallback.controller.js";
import { PaymentOrder } from "../src/models/paymentOrder.model.js";
import { User } from "../src/models/user.model.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const COD = "ORD_30002_personal_trial_test01";
const UID = "uid-trial-30002";

const originals = {
  findOne: PaymentOrder.findOne,
  findAll: PaymentOrder.findAll,
  findByPk: PaymentOrder.findByPk,
  create: PaymentOrder.create,
  update: PaymentOrder.update,
  transaction: sequelize.transaction,
  userUpdate: User.update,
  fetch: globalThis.fetch,
};

let rows = [];
let nextId = 1;
let fetchCalls = 0;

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
  sequelize.transaction = async (arg, maybeFn) => {
    const fn = typeof arg === "function" ? arg : maybeFn;
    return fn({ LOCK: { UPDATE: "UPDATE" } });
  };
  User.update = async () => [1];
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("payment callback tests must not call the network");
  };
}

function restoreFakes() {
  PaymentOrder.findOne = originals.findOne;
  PaymentOrder.findAll = originals.findAll;
  PaymentOrder.findByPk = originals.findByPk;
  PaymentOrder.create = originals.create;
  PaymentOrder.update = originals.update;
  sequelize.transaction = originals.transaction;
  User.update = originals.userUpdate;
  globalThis.fetch = originals.fetch;
}

function seed(partial) {
  rows = [
    decorate({
      id: 1,
      cod: COD,
      uidToken: UID,
      userId: 30002,
      paymentMethod: "CREDIT_CARD",
      planType: "trial",
      accountType: "personal",
      expectedAmount: 1000,
      autoRenew: true,
      subscriptionId: "SUB_30002",
      recurringToken: "ACID30002",
      sourceOrderId: null,
      renewalForPeriodEndAt: null,
      gid: "GID_INITIAL",
      rst: "1",
      status: "paid",
      cancelledAt: null,
      periodStartAt: new Date(Date.now() - DAY_MS),
      periodEndAt: new Date(Date.now() + 6 * DAY_MS),
      paidAt: new Date(Date.now() - DAY_MS),
      resultToken: "result-token",
      resultTokenExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      renewLastAttemptAt: null,
      rawParams: null,
      createdAt: new Date(Date.now() - DAY_MS),
      updatedAt: new Date(Date.now() - DAY_MS),
      ...partial,
    }),
  ];
  nextId = 2;
  fetchCalls = 0;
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

function mockReq({ pathname, query, routePath }) {
  const qs = new URLSearchParams(query).toString();
  return {
    method: "GET",
    originalUrl: `${pathname}?${qs}`,
    url: `${pathname}?${qs}`,
    path: pathname,
    ip: "127.0.0.1",
    headers: { "user-agent": "payment-test" },
    query,
    params: {},
    route: { path: routePath },
    protocol: "http",
    get() {
      return "";
    },
  };
}

function callbackQuery(extra = {}) {
  return {
    gid: "GID_NEW",
    rst: "1",
    cod: COD,
    uid: UID,
    acid: "ACID30002",
    am: "1000",
    ...extra,
  };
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

test("duplicate rst=1 callbacks with a new gid do not insert another paid row", async () => {
  // Period already ended, so a mistaken renewal path would insert. It must not.
  const periodEndAt = new Date(Date.now() - 60 * 1000);
  seed({ periodEndAt, gid: "GID_INITIAL", status: "paid" });

  for (let i = 2; i <= 7; i += 1) {
    const routePath = i === 2 ? "/callback/:notifyToken" : "/callback";
    const pathname = i === 2 ? "/api/payment/callback/test-secret" : "/api/payment/callback";
    const query = callbackQuery({ gid: `GID_NEW_${i}` });
    if (i === 3) {
      delete query.cod;
    }
    const res = mockRes();
    await paymentCallback(mockReq({ pathname, query, routePath }), res);
    assert.equal(res.statusCode, 200);
    assert.match(String(res.body), /OK/);
  }

  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "paid");
  assert.equal(rows[0].gid, "GID_INITIAL");
  assert.equal(rows[0].cod, COD);
  assert.equal(rows[0].periodEndAt.getTime(), periodEndAt.getTime());
  assert.equal(fetchCalls, 0);
});

test("same gid retry on an already-paid checkout is idempotent", async () => {
  const periodEndAt = new Date(Date.now() - 60 * 1000);
  seed({ periodEndAt, gid: "GID_INITIAL", status: "paid" });
  const res = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/callback",
      routePath: "/callback",
      query: callbackQuery({ gid: "GID_INITIAL" }),
    }),
    res
  );
  assert.equal(res.statusCode, 200);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "paid");
  assert.equal(rows[0].gid, "GID_INITIAL");
  assert.equal(rows.filter((row) => String(row.cod).includes("_AUTO_")).length, 0);
});

test("a genuine auto-renew callback creates exactly one renewal row", async () => {
  const periodEndAt = new Date(Date.now() - 60 * 1000);
  const periodStartAt = new Date(periodEndAt.getTime() - 7 * DAY_MS);
  seed({ periodEndAt, periodStartAt, gid: "GID_INITIAL", status: "paid" });

  const first = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/auto-renew/callback",
      routePath: "/auto-renew/callback",
      query: callbackQuery({ gid: "GID_RENEW_1" }),
    }),
    first
  );
  assert.equal(first.statusCode, 200);

  const renewals = rows.filter((row) => String(row.cod).includes("_AUTO_"));
  assert.equal(renewals.length, 1);
  assert.equal(renewals[0].status, "paid");
  assert.equal(renewals[0].gid, "GID_RENEW_1");
  assert.equal(renewals[0].sourceOrderId, 1);
  assert.equal(renewals[0].periodStartAt.getTime(), periodEndAt.getTime());
  assert.ok(renewals[0].periodEndAt.getTime() > periodEndAt.getTime());
  assert.equal(rows.find((row) => row.id === 1).status, "expired");

  const retry = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/auto-renew/callback/test-secret",
      routePath: "/auto-renew/callback/:notifyToken",
      query: callbackQuery({ gid: "GID_RENEW_1" }),
    }),
    retry
  );
  assert.equal(retry.statusCode, 200);
  assert.equal(rows.filter((row) => String(row.cod).includes("_AUTO_")).length, 1);
  assert.equal(rows.filter((row) => row.status === "paid").length, 1);

  // A second settlement id for the same cycle must not open yet another period.
  const again = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/auto-renew/callback",
      routePath: "/auto-renew/callback",
      query: callbackQuery({ gid: "GID_RENEW_2" }),
    }),
    again
  );
  assert.equal(rows.filter((row) => String(row.cod).includes("_AUTO_")).length, 1);
  assert.equal(fetchCalls, 0);
});

test("acid-only auto-renew fallback still creates one renewal when the period is due", async () => {
  const periodEndAt = new Date(Date.now() - 60 * 1000);
  seed({ periodEndAt, status: "paid" });
  const res = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/callback",
      routePath: "/callback",
      query: { gid: "GID_ACID_ONLY", rst: "1", acid: "ACID30002", am: "1000" },
    }),
    res
  );
  assert.equal(res.statusCode, 200);
  const renewals = rows.filter((row) => String(row.cod).includes("_AUTO_"));
  assert.equal(renewals.length, 1);
  assert.equal(renewals[0].gid, "GID_ACID_ONLY");
  assert.equal(rows.find((row) => row.id === 1).status, "expired");
});

test("auto-renew callback before the period is near end does not insert", async () => {
  const periodEndAt = new Date(Date.now() + 7 * DAY_MS);
  seed({ periodEndAt, status: "paid", gid: "GID_INITIAL" });
  const res = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/auto-renew/callback",
      routePath: "/auto-renew/callback",
      query: callbackQuery({ gid: "GID_TOO_EARLY" }),
    }),
    res
  );
  assert.equal(res.statusCode, 200);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "paid");
  assert.equal(rows[0].gid, "GID_INITIAL");
  assert.equal(rows[0].renewLastAttemptAt, null);
});

test("first success callback on a pending checkout marks that row paid", async () => {
  seed({
    status: "pending",
    gid: null,
    rst: null,
    paidAt: null,
    recurringToken: null,
    periodStartAt: null,
    periodEndAt: null,
  });
  const res = mockRes();
  await paymentCallback(
    mockReq({
      pathname: "/api/payment/callback",
      routePath: "/callback",
      query: callbackQuery({ gid: "GID_FIRST" }),
    }),
    res
  );
  assert.equal(res.statusCode, 200);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "paid");
  assert.equal(rows[0].gid, "GID_FIRST");
  assert.equal(rows[0].cod, COD);
  assert.ok(rows[0].periodEndAt instanceof Date);
});

test("payment return on an expired order does not revive it", async () => {
  const periodEndAt = new Date(Date.now() - DAY_MS);
  seed({ status: "expired", periodEndAt, gid: "GID_OLD", paidAt: new Date(Date.now() - 8 * DAY_MS) });
  const res = mockRes();
  await paymentReturn(
    mockReq({
      pathname: "/api/payment/return",
      routePath: "/return",
      query: callbackQuery({ gid: "GID_RETURN", rst: "1" }),
    }),
    res
  );
  assert.equal(res.statusCode, 200);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "expired");
  assert.equal(rows[0].gid, "GID_OLD");
  assert.equal(rows[0].periodEndAt.getTime(), periodEndAt.getTime());
  assert.equal(fetchCalls, 0);
});

test("payment return on a pending order still marks it paid", async () => {
  seed({
    status: "pending",
    gid: null,
    paidAt: null,
    recurringToken: null,
    periodStartAt: null,
    periodEndAt: null,
  });
  const res = mockRes();
  await paymentReturn(
    mockReq({
      pathname: "/api/payment/return",
      routePath: "/return",
      query: callbackQuery({ gid: "GID_RETURN_OK", rst: "1" }),
    }),
    res
  );
  assert.equal(res.statusCode, 200);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "paid");
  assert.equal(rows[0].gid, "GID_RETURN_OK");
  assert.ok(rows[0].paidAt instanceof Date);
});
