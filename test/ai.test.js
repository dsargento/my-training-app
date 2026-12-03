import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

// Fausse API Claude : on contrôle la réponse et on regarde la requête envoyée.
let reply = () => ({ status: 200, body: {} });
const requests = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    requests.push(JSON.parse(body));
    const { status, body: out } = reply();
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(out));
  });
});

const message = (exercises) => ({
  id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5",
  content: [{ type: "text", text: JSON.stringify({ exercises }) }],
  stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 10 },
});

let ai;
before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  process.env.ANTHROPIC_BASE_URL = `http://localhost:${server.address().port}`;
  process.env.ANTHROPIC_API_KEY = "cle-de-test";
  ai = await import("../src/ai.js");
});
after(() => server.close());

test("classement par mots-clés : mouvement, compétition, notes entre parenthèses", async () => {
  const { classifyByKeywords } = await import("../src/ai.js");
  assert.deepEqual(
    [classifyByKeywords("Competition Bench"), classifyByKeywords("2ct pause squat"), classifyByKeywords("Leg curl (myo-reps)")].map(
      ({ canonical, lift, competition }) => [canonical, lift, competition],
    ),
    [["Competition bench", "bench", true], ["2ct pause squat", "squat", false], ["Leg curl", "other", false]],
  );
});

test("avec une clé, les exercices classés par mots-clés sont à reclasser par l'IA", () => {
  assert.equal(ai.needsClassification(undefined), true);
  assert.equal(ai.needsClassification({ source: "mots-clés" }), true);
  assert.equal(ai.needsClassification({ source: "ia", version: ai.CLASSIFIER_VERSION }), false);
  assert.equal(ai.needsClassification({ source: "ia", version: ai.CLASSIFIER_VERSION - 1 }), true); // anciennes consignes
  assert.equal(ai.needsClassification({ source: "ia" }), true);
});

test("l'IA unifie les écritures d'un même exercice, et reçoit les noms déjà utilisés", async () => {
  requests.length = 0;
  const squat = { canonical: "Squat pause 2 temps", lift: "squat", competition: false, muscles: ["quadriceps"], emoji: "🦵" };
  reply = () => ({ status: 200, body: message([{ raw: "2ct pause squat", ...squat }, { raw: "2ct Pause Squats", ...squat }]) });

  const result = await ai.classifyExercises(["2ct pause squat", "2ct Pause Squats", "Oublié"], ["Squat de compétition"]);
  assert.equal(result["2ct pause squat"].canonical, result["2ct Pause Squats"].canonical);
  assert.equal(result["2ct pause squat"].source, "ia");
  assert.equal(result["2ct pause squat"].version, ai.CLASSIFIER_VERSION);
  assert.equal(result["Oublié"].source, "mots-clés"); // un nom oublié par le modèle retombe sur les mots-clés

  const [sent] = requests;
  assert.equal(sent.model, "claude-opus-5-5");
  assert.equal(sent.output_config.format.type, "json_schema");
  assert.match(sent.messages[0].content, /déjà utilisés[\s\S]*Squat de compétition[\s\S]*2ct Pause Squats/);
  assert.match(sent.system, /variante directe[\s\S]*assistance[\s\S]*développé militaire/);
});

test("une réponse vaut pour les écritures identiques à la casse près", async () => {
  const bench = { canonical: "Développé couché pause 2 temps", lift: "bench", competition: false, muscles: [], emoji: "⏸️" };
  reply = () => ({ status: 200, body: message([{ raw: "2ct Pause Bench", ...bench }]) });
  const result = await ai.classifyExercises(["2ct Pause Bench", "2ct pause  bench"]);
  assert.equal(result["2ct pause  bench"].canonical, bench.canonical);
  assert.equal(result["2ct pause  bench"].raw, "2ct pause  bench");
  assert.equal(result["2ct pause  bench"].source, "ia");
});

test("le coach IA reçoit les zones du corps et des consignes de ton positif", async () => {
  requests.length = 0;
  reply = () => ({ status: 200, body: { ...message([]), content: [{ type: "text", text: "### Bilan" }] } });
  const game = {
    programName: "P", level: 3, title: "T", xp: 300, sessionsDone: 1, sessionsTotal: 10, perfectSessions: 1, streak: 1,
    tonnage: 1000, records: [], bosses: [], journal: [], next: null, badges: [],
    body: [{ name: "Mollets", level: 1, title: "Éveil", needed: 100, current: 0, lastTrained: null }],
  };
  assert.equal(await ai.coachReport(game), "### Bilan");
  const [sent] = requests;
  assert.match(sent.system, /jamais culpabilisant/);
  assert.match(sent.system, /territoire à conquérir/);
  assert.match(sent.messages[0].content, /"zone": "Mollets"/);
});

test("une API indisponible ne bloque pas la synchro : mots-clés en attendant", async () => {
  reply = () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "test" } } });
  const result = await ai.classifyExercises(["Competition Squat"]);
  assert.equal(result["Competition Squat"].source, "mots-clés");
  assert.equal(result["Competition Squat"].lift, "squat");
});
