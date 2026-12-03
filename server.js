process.chdir(import.meta.dirname); // chemins relatifs (data/, public/) depuis le dossier de l'appli

import express from "express";
import crypto from "node:crypto";
import { loadWorkbook } from "./src/source.js";
import { completeSessionsOnly, parseTrainingMaxes, parseWorkbook } from "./src/parser.js";
import { computeGame, computeTrophies, upcomingMeet } from "./src/game.js";
import { aiEnabled, classifyByKeywords, classifyExercises, coachReport, needsClassification } from "./src/ai.js";
import { staticCoach } from "./src/coach.js";
import { notifyEnabled, notifyProgress, remindWeek } from "./src/notify.js";
import { athleteFrom } from "./src/strength.js";
import { readState, writeState } from "./src/store.js";
import { loadMeets } from "./src/openpowerlifting.js";
import { importPrograms, syncProgram } from "./src/programs.js";
import fs from "node:fs";
import { authRequired, isAuthed, login, requireAuth } from "./src/auth.js";

const SOURCE = process.env.SHEET_SOURCE || "./data/programme.xlsx";
const PORT = Number(process.env.PORT) || 3000;
const PROGRAM_NAME = process.env.PROGRAM_NAME || "Programme";
const NEXT_MEET = { name: process.env.NEXT_MEET_NAME, date: process.env.NEXT_MEET_DATE };

// Programmes passés à importer (facultatif) : [{ "name", "source", "start" | "end" }].
function pastPrograms() {
  try {
    return JSON.parse(fs.readFileSync("data/programs.json", "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") console.warn(`data/programs.json illisible : ${err.message}`);
    return [];
  }
}

// Date du jour dans le fuseau du serveur (TZ), "AAAA-MM-JJ" : c'est elle qui date les séances.
const localDay = () => new Date().toLocaleDateString("sv-SE");

async function buildGame() {
  const state = readState();
  await importPrograms(state, pastPrograms(), async (source) => parseWorkbook(await loadWorkbook(source)));
  const today = localDay();
  const workbook = await loadWorkbook(SOURCE);
  const current = completeSessionsOnly(parseWorkbook(workbook));
  const { entries, firstSeen, currentIndex } = syncProgram(state, { source: SOURCE, name: PROGRAM_NAME, entries: current, today });
  // Maxes de référence du tableur, rangés par mouvement de compétition ("Squat", "Bench"… → squat, bench…).
  const trainingMaxes = {};
  for (const { name, max } of parseTrainingMaxes(workbook)) {
    const { lift } = classifyByKeywords(name);
    if (lift !== "other") trainingMaxes[lift] ??= max;
  }

  const unknown = [...new Set(entries.map((e) => e.name))].filter((n) => needsClassification(state.exercises[n]));
  const known = [...new Set(Object.values(state.exercises).filter((x) => x.source === "ia").map((x) => x.canonical))];
  Object.assign(state.exercises, await classifyExercises(unknown, known));
  state.openpowerlifting = await loadMeets(process.env.OPENPOWERLIFTING_USER, state.openpowerlifting);
  writeState(state);

  const athlete = athleteFrom(process.env, state.openpowerlifting?.meets ?? []);
  const game = computeGame(entries, state.exercises, firstSeen, currentIndex, today, trainingMaxes, athlete);
  game.programName = PROGRAM_NAME;
  game.trophies = computeTrophies(state.openpowerlifting?.meets ?? [], NEXT_MEET);
  return { game, state, today };
}

// Dernier état calculé : la page publique le lit sans rien déclencher ; seule la synchro (protégée) le recalcule.
const SNAPSHOT = "data/game.json";
let snapshot = null;
try {
  snapshot = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8"));
} catch {}

function saveSnapshot(next) {
  snapshot = next;
  fs.writeFileSync(SNAPSHOT, JSON.stringify(snapshot));
}

// Empreinte des séances faites : un bilan IA ne vaut que pour les données sur lesquelles il a été écrit.
const journalHash = (game) =>
  crypto.createHash("sha1").update(JSON.stringify(game.journal.map((s) => [s.key, s.exercises.map((x) => x.loadText)]))).digest("hex");

// Une seule synchro à la fois : un deuxième appel attend la synchro en cours.
let running = null;
function sync() {
  running ??= (async () => {
    try {
      const { game, state, today } = await buildGame();
      const at = new Date().toISOString();
      // Le bilan IA tant qu'il correspond aux séances ; sinon le coach statique, réécrit à chaque synchro.
      const aiCoachCurrent = aiEnabled() && state.coach?.hash === journalHash(game);
      const coach = aiCoachCurrent ? state.coach : { text: staticCoach(game), at };
      const before = snapshot;
      let remindedWeek = before?.remindedWeek ?? null;
      if (notifyEnabled()) {
        // Une notification ratée ne doit pas faire échouer la synchro.
        await notifyProgress(before, game).catch((err) => console.warn(`Notification impossible : ${err.message}`));
        remindedWeek = await remindWeek(game, today, remindedWeek).catch((err) => {
          console.warn(`Rappel impossible : ${err.message}`);
          return remindedWeek;
        });
      }
      saveSnapshot({ ...game, aiEnabled: aiEnabled(), coach, syncedAt: at, remindedWeek });
      return { game, state };
    } finally {
      running = null;
    }
  })();
  return running;
}

// Synchro automatique (facultative) : les séances sont datées au plus tard AUTO_SYNC_MINUTES après avoir été remplies.
const AUTO_SYNC_MINUTES = Number(process.env.AUTO_SYNC_MINUTES) || 0;
const autoSync = () => sync().catch((err) => console.warn(`Synchro automatique impossible : ${err.message}`));
if (AUTO_SYNC_MINUTES > 0) setInterval(autoSync, AUTO_SYNC_MINUTES * 60 * 1000);

const app = express();
// Derrière un reverse proxy : vraie IP (anti force brute) et HTTPS d'origine (cookie sécurisé).
// TRUST_PROXY prend les valeurs d'Express ("loopback", un nombre de proxys, des IP…) ; par défaut, un proxy local seulement.
const trustProxy = process.env.TRUST_PROXY || "loopback";
app.set("trust proxy", /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === "true" ? true : trustProxy);
app.use(express.static("public"));
app.use(express.json());

const route = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};
const view = (req) => ({
  ...snapshot,
  trophies: snapshot?.trophies && { ...snapshot.trophies, next: upcomingMeet(NEXT_MEET) },
  authed: isAuthed(req),
  authRequired,
  autoSyncMinutes: AUTO_SYNC_MINUTES,
});

app.get("/api/game", route(async (req, res) => {
  if (!snapshot) await sync(); // tout premier lancement : rien à montrer encore
  res.json(view(req));
}));

app.post("/api/sync", requireAuth, route(async (req, res) => {
  await sync();
  res.json(view(req));
}));

app.post("/api/login", login);

app.post("/api/coach", requireAuth, route(async (req, res) => {
  if (!aiEnabled()) return res.status(400).json({ error: "Ajoute ANTHROPIC_API_KEY dans .env pour activer le coach." });
  const { game, state } = await sync();
  // Même données = même bilan : on ne rappelle l'IA que si les séances ont changé.
  const hash = journalHash(game);
  if (state.coach?.hash !== hash) {
    state.coach = { hash, text: await coachReport(game), at: new Date().toISOString() };
    writeState(state);
    saveSnapshot({ ...snapshot, coach: state.coach });
  }
  res.json(state.coach);
}));

app.listen(PORT, (err) => {
  if (err) {
    console.error(err.code === "EADDRINUSE" ? `Le port ${PORT} est déjà utilisé (un autre Sport Quest tourne peut-être encore).` : err);
    process.exit(1);
  }
  console.log(`Sport Quest → http://localhost:${PORT}  (source : ${SOURCE}, IA : ${aiEnabled() ? "oui" : "non"})`);
  if (AUTO_SYNC_MINUTES > 0) autoSync();
  if (!authRequired) console.warn("⚠️  SYNC_PASSWORD absent : synchro et coach ouverts à tous. À définir avant toute mise en ligne.");
});
