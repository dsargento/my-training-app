import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SYNC_PASSWORD = "mot-de-passe-de-test";
const { authRequired, isAuthed, login } = await import("../src/auth.js");

// Requête et réponse Express réduites au strict nécessaire.
const fakeRes = () => {
  const res = { statusCode: 200, cookies: {}, body: null };
  res.status = (code) => ((res.statusCode = code), res);
  res.json = (body) => ((res.body = body), res);
  res.cookie = (name, value) => (res.cookies[name] = value);
  return res;
};
const reqWith = ({ password, cookie, ip = "1.2.3.4" }) => ({ ip, body: { password }, headers: { cookie }, secure: false });

test("avec un mot de passe configuré, la synchro est protégée", () => {
  assert.equal(authRequired, true);
  assert.equal(isAuthed(reqWith({})), false);
});

test("le bon mot de passe donne un cookie signé qui authentifie", () => {
  const res = fakeRes();
  login(reqWith({ password: "mot-de-passe-de-test" }), res);
  assert.equal(res.statusCode, 200);
  const cookie = `sq_session=${res.cookies.sq_session}`;
  assert.equal(isAuthed(reqWith({ cookie })), true);
  assert.equal(isAuthed(reqWith({ cookie: cookie.replace(/.$/, "x") })), false); // signature altérée
});

test("5 essais ratés bloquent l'adresse pendant un quart d'heure", () => {
  for (let i = 0; i < 5; i++) {
    const res = fakeRes();
    login(reqWith({ password: "faux", ip: "9.9.9.9" }), res);
    assert.equal(res.statusCode, 401);
  }
  const blocked = fakeRes();
  login(reqWith({ password: "mot-de-passe-de-test", ip: "9.9.9.9" }), blocked);
  assert.equal(blocked.statusCode, 429);
  const other = fakeRes();
  login(reqWith({ password: "mot-de-passe-de-test", ip: "8.8.8.8" }), other);
  assert.equal(other.statusCode, 200);
});
