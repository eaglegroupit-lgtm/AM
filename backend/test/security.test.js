// Needs an empty throwaway Postgres with SSL on this machine:
//   TEST_DATABASE_URL=postgres://user@127.0.0.1:5432/menu_test npm test
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

const url = process.env.TEST_DATABASE_URL;
if (!url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
  throw new Error("TEST_DATABASE_URL must point to a database on this machine");
}
const SECRET = "test-secret-".repeat(4);
const PASSWORD = "a-private-test-password";
process.env.DATABASE_URL = url;
process.env.VERCEL = "1"; // the app is exported and does not listen by itself

const { query, getPool, seedDefaults, setAdminPassword } = await import("../src/db/db.js");
const { default: app } = await import("../src/server.js");
let server, base;

const call = async (path, { method = "GET", body, token } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const login = (username, password) => call("/api/auth/login", { method: "POST", body: { username, password } });
const storeAdmin = async (password) => {
  await query("DELETE FROM admins");
  if (password) await query("INSERT INTO admins (username, password_hash) VALUES ('ams', $1)", [bcrypt.hashSync(password, 4)]);
};

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await getPool().end();
});
beforeEach(() => {
  process.env.JWT_SECRET = SECRET;
  process.env.ADMIN_USERNAME = "ams";
  process.env.ADMIN_PASSWORD = PASSWORD;
});

test("starting the server does not touch the database", async () => {
  await call("/api/health");
  await new Promise((resolve) => setTimeout(resolve, 500));
  const { rows } = await query("SELECT to_regclass('public.categories') AS t");
  assert.equal(rows[0].t, null);
});

test("manual setup fills an empty database and keeps edits when repeated", async () => {
  await seedDefaults();
  await query("UPDATE items SET price = 777 WHERE id = (SELECT min(id) FROM items)");
  await seedDefaults();
  const { rows } = await query("SELECT count(*)::int AS n FROM items WHERE price = 777");
  assert.equal(rows[0].n, 1);
});

test("the public menu works, also at the same moment and without admin settings", async () => {
  delete process.env.JWT_SECRET;
  delete process.env.ADMIN_PASSWORD;
  const all = await Promise.all(["categories", "items", "settings", "specials"].map((n) => call(`/api/${n}`)));
  assert.deepEqual(all.map((r) => r.status), [200, 200, 200, 200]);
  assert.equal(all[0].data.length, 4);
  assert.ok(all[1].data.length > 0);
});

test("nobody can reset the menu over the internet", async () => {
  const count = async () => (await query("SELECT count(*)::int AS n FROM items WHERE price = 777")).rows[0].n;
  for (const method of ["GET", "POST", "PUT", "DELETE"]) {
    const r = await call("/api/seed?force=true", { method, body: method === "GET" ? undefined : { force: true } });
    assert.equal(r.status, 404);
  }
  assert.equal(await count(), 1);
});

test("published passwords never work, even if stored or configured", async () => {
  for (const password of ["ams", "Amutha@123"]) {
    await storeAdmin(password);
    process.env.ADMIN_PASSWORD = password;
    assert.equal((await login("ams", password)).status, 401);
  }
});

test("the private ADMIN_PASSWORD replaces a published password", async () => {
  await storeAdmin("ams");
  const r = await login("ams", PASSWORD);
  assert.equal(r.status, 200);
  assert.equal((await call("/api/stats", { token: r.data.token })).status, 200);
  assert.equal((await login("ams", "ams")).status, 401);
});

test("the private ADMIN_PASSWORD creates a missing account", async () => {
  await storeAdmin(null);
  assert.equal((await login("ams", "wrong-password-here")).status, 401);
  assert.equal((await login("ams", PASSWORD)).status, 200);
});

test("a changed password stays, and ADMIN_PASSWORD stops working", async () => {
  await storeAdmin(PASSWORD);
  const { data } = await login("ams", PASSWORD);
  const change = (newPassword) =>
    call("/api/auth/change-password", { method: "POST", token: data.token, body: { currentPassword: PASSWORD, newPassword } });
  assert.equal((await change("Amutha@123")).status, 400);
  assert.equal((await change("my-own-new-password")).status, 200);
  await seedDefaults();
  assert.equal((await login("ams", PASSWORD)).status, 401);
  assert.equal((await login("ams", "my-own-new-password")).status, 200);
});

test("a lost password can be replaced by hand", async () => {
  await storeAdmin("forgotten-password");
  await setAdminPassword();
  assert.equal((await login("ams", PASSWORD)).status, 200);
});

test("forged tokens are refused", async () => {
  const forged = jwt.sign({ id: 1, username: "ams" }, "amutha-surabi-secret-key-2026");
  assert.equal((await call("/api/stats", { token: forged })).status, 401);
  for (const secret of [undefined, "short", "amutha-surabi-secret-key-2026", "change_this_to_a_long_random_secret"]) {
    if (secret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = secret;
    const token = jwt.sign({ id: 1, username: "ams" }, secret || "amutha-surabi-secret-key-2026");
    assert.equal((await call("/api/stats", { token })).status, 503);
    assert.equal((await login("ams", PASSWORD)).status, 503);
  }
});
