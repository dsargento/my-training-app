import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

// Faux serveur ntfy : on vérifie ce que l'appli lui envoie.
const received = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    const url = new URL(req.url, "http://localhost");
    received.push({ path: url.pathname, title: url.searchParams.get("title"), tags: url.searchParams.get("tags"), auth: req.headers.authorization, body });
    res.end("{}");
  });
});

let notify;
before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  process.env.NTFY_URL = `http://localhost:${server.address().port}/sujet`;
  process.env.NTFY_TOKEN = "jeton";
  notify = await import("../src/notify.js");
});
after(() => server.close());

const base = { level: 5, title: "Forgeron de la fonte", records: [], badges: [{ id: "first", unlocked: true }] };
const record = (id, extra) => ({ id, emoji: "💪", name: "Paused bench", load: 100, reps: 7, weight: false, rep: true, previous: 98, ...extra });

test("rien n'est envoyé au premier lancement ni sans nouveauté", async () => {
  received.length = 0;
  await notify.notifyProgress(null, { ...base, records: [record("a")] });
  await notify.notifyProgress(base, base);
  assert.equal(received.length, 0);
});

test("un nouveau record : un message, avec le jeton", async () => {
  received.length = 0;
  await notify.notifyProgress(base, { ...base, records: [record("a")] });
  assert.deepEqual(received, [
    { path: "/sujet", title: "Nouveau record", tags: "trophy", auth: "Bearer jeton", body: "💪 Paused bench : 100 kg × 7 (avant 98 kg)" },
  ]);
});

test("niveau, records et succès regroupés dans un seul message", async () => {
  received.length = 0;
  await notify.notifyProgress(base, {
    ...base,
    level: 6,
    title: "Champion de fer",
    records: [record("a"), record("b", { name: "Squat", emoji: "🦵", load: 150.5, reps: 3, previous: null, weight: true })],
    badges: [...base.badges, { id: "perfect", icon: "💎", name: "Perfectionniste", unlocked: true }],
  });
  assert.equal(received.length, 1);
  assert.equal(received[0].title, "Niveau supérieur !");
  assert.equal(received[0].body.split("\n").length, 4);
  assert.match(received[0].body, /Squat : 150,5 kg × 3/);
});

const week = (done, judged = true) => ({ sessionsPerWeek: 4, thisWeek: { week: "2026-12-07", done, judged } });

test("rappel : seulement quand il reste autant de séances que de jours", async () => {
  received.length = 0;
  assert.equal(await notify.remindWeek(week(1), "2026-12-08", null, 10), null); // mardi : 3 séances, 6 jours
  assert.equal(await notify.remindWeek(week(1), "2026-12-11", null, 10), "2026-12-07"); // vendredi : 3 et 3
  assert.equal(received.length, 1);
  assert.match(received[0].body, /une séance par jour/);
});

test("rappel : une fois par semaine, jamais la nuit, pas si la semaine ne compte pas", async () => {
  received.length = 0;
  assert.equal(await notify.remindWeek(week(1), "2026-12-11", "2026-12-07", 10), "2026-12-07");
  assert.equal(await notify.remindWeek(week(0), "2026-12-12", null, 23), null);
  assert.equal(await notify.remindWeek(week(0, false), "2026-12-12", null, 10), null);
  assert.equal(await notify.remindWeek(week(4), "2026-12-13", null, 10), null);
  assert.equal(received.length, 0);
});
