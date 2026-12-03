import { test } from "node:test";
import assert from "node:assert/strict";
import { computeGame, computeTrophies, estimate1RM, mondayOf, percentOf1RM, upcomingMeet, XP } from "../src/game.js";
import { program } from "./helpers.js";

test("table RPE : 1 rep à RPE 10 = 100 %, 5 reps à RPE 8 ≈ 81 %", () => {
  assert.equal(percentOf1RM(1, 10), 1);
  assert.equal(percentOf1RM(5, 8), 0.811);
  assert.equal(percentOf1RM(20, 6), null); // au-delà de la table
});

test("1RM estimé : meilleure série où charge et RPE sont connus", () => {
  assert.equal(estimate1RM({ reps: 5, loads: [100, 110], rpes: [7, 8] }), Math.round((110 / 0.811) * 10) / 10);
  assert.equal(estimate1RM({ reps: 5, loads: [100], rpes: [] }), null);
});

test("lundi de la semaine", () => {
  assert.equal(new Date(mondayOf("2026-12-03")).toISOString().slice(0, 10), "2026-11-30"); // jeudi
  assert.equal(new Date(mondayOf("2026-12-06")).toISOString().slice(0, 10), "2026-11-30"); // dimanche
  assert.equal(new Date(mondayOf("2026-12-07")).toISOString().slice(0, 10), "2026-12-07"); // lundi
});

test("statut des séances et XP", () => {
  const { entries, info } = program([
    [[["Squat", 3, 5, "RPE 8", "100"], ["Bench", 3, 5, "RPE 8", "80"]], [["Deadlift", 3, 5, "RPE 8", "140"], ["Row", 3, 10, "RPE 8"]]],
  ]);
  const g = computeGame(entries, info, {}, 0, "2026-12-03");
  const [day1, day2] = g.map;
  assert.equal(day1.status, "perfect");
  assert.equal(day2.status, "done");
  // Jour 1 : 2 exercices, 2,7 t, séance parfaite. Jour 2 : 1 exercice, 2,1 t.
  assert.equal(day1.xp, 2 * XP.exercise + Math.round(2.7 * XP.perTonne) + XP.perfectSession);
  assert.equal(day2.xp, XP.exercise + Math.round(2.1 * XP.perTonne));
  assert.equal(g.tonnage, 4800);
  assert.equal(g.next, null);
});

test("records : la première fois sert de référence, ensuite on bat la meilleure perf", () => {
  const { entries, info } = program([
    [[["Squat", 3, 5, "RPE 8", "100"]]],
    [[["Squat", 3, 5, "RPE 8", "105"]]],
    [[["Squat", 3, 5, "RPE 8", "102.5"]]],
  ]);
  const g = computeGame(entries, info, {}, 0, "2026-12-03");
  assert.equal(g.records.length, 1);
  const [record] = g.records;
  assert.equal(record.session, "S2-J1");
  assert.equal(record.load, 105);
  assert.equal(record.previous, 100);
  assert.equal(record.weight, true);
  assert.equal(g.allTimeBests.find((b) => b.name === "Squat").load, 105);
});

test("niveaux : 100 XP pour le niveau 2, 300 pour le 3…", () => {
  // 10 (exercice) + 15 (1,5 t) + 50 (séance parfaite) + 150 (semaine complète) = 225 XP
  const { entries, info } = program([[[["Squat", 3, 5, "RPE 8", "100"]]]]);
  const g = computeGame(entries, info, {}, 0, "2026-12-03");
  assert.equal(g.xp, 225);
  assert.equal(g.level, 2);
  assert.equal(g.title, "Apprenti de la barre");
  assert.equal(g.current, 125);
  assert.equal(g.needed, 200);
});

// Programme de 2 séances par semaine sur 3 semaines.
const twoPerWeek = (loads) =>
  program([0, 1, 2].map((w) => [[["Squat", 3, 5, "RPE 8", loads[w]?.[0] ?? ""]], [["Bench", 3, 5, "RPE 8", loads[w]?.[1] ?? ""]]]));

test("semaines ratées : moins de séances que de jours prévus dans une semaine finie", () => {
  const { entries, info } = twoPerWeek([["100", "80"], ["100", ""]]);
  const firstSeen = { "S1-J1": "2026-11-30", "S1-J2": "2026-12-02", "S2-J1": "2026-12-08" };
  const g = computeGame(entries, info, firstSeen, 0, "2026-12-15");
  assert.equal(g.sessionsPerWeek, 2);
  assert.deepEqual(g.missedWeeks, [{ week: "2026-12-07", done: 1, missed: 1 }]);
  assert.equal(g.streak, 0);
});

test("semaines ratées : ni la semaine de début ni la semaine en cours ne sont jugées", () => {
  const { entries, info } = twoPerWeek([["100", ""]]);
  const g = computeGame(entries, info, { "S1-J1": "2026-12-03" }, 0, "2026-12-05");
  assert.deepEqual(g.missedWeeks, []);
  assert.equal(g.streak, 1);
  assert.deepEqual(g.thisWeek, { week: "2026-11-30", done: 1, judged: false });
});

test("semaines complètes : la série continue", () => {
  const { entries, info } = twoPerWeek([["100", "80"], ["100", "80"]]);
  const firstSeen = { "S1-J1": "2026-11-30", "S1-J2": "2026-12-02", "S2-J1": "2026-12-08", "S2-J2": "2026-12-10" };
  const g = computeGame(entries, info, firstSeen, 0, "2026-12-15");
  assert.deepEqual(g.missedWeeks, []);
  assert.equal(g.streak, 4);
  assert.equal(g.bestStreak, 4);
});

test("une séance sautée dans le tableur casse la série", () => {
  const { entries, info } = twoPerWeek([["100", ""], ["100", "80"]]);
  const g = computeGame(entries, info, {}, 0, "2026-12-03");
  assert.equal(g.streak, 2);
  assert.equal(g.bestStreak, 2);
});

// Bench de compète fait en RPE (1RM estimé 148), puis une séance à venir en RPE et en pourcentage.
const suggestionProgram = (nextIntensities) =>
  program([
    [[["Competition bench", 3, 5, "RPE 8", "120"]], [["Pause bench", 3, 5, "RPE 8", "100"]], [["Row", 3, 10, "RPE 8", "80"]]],
    [[["Competition bench", 3, 5, nextIntensities[0]]], [["Pause bench", 3, 5, nextIntensities[1]]], [["Row", 3, 10, nextIntensities[2]]]],
  ]);

test("charges suggérées en RPE : 1RM estimé croisé avec la table", () => {
  const { entries, info } = suggestionProgram(["RPE 8", "RPE 8", "RPE 8"]);
  const g = computeGame(entries, info, {}, 0, "2026-12-03");
  assert.equal(g.next.key, "S2-J1");
  assert.deepEqual(g.next.exercises[0].suggested, [120, 120, 120]);
});

test("charges suggérées en % : sur le max de référence du mouvement, variantes comprises", () => {
  const { entries, info } = suggestionProgram(["70%", "60%", "70%"]);
  const g = computeGame(entries, info, {}, 0, "2026-12-03", { bench: 150 });
  assert.deepEqual(g.next.exercises[0].suggested, [105, 105, 105]);
});

test("charges suggérées en % : sans max de référence, le 1RM estimé du mouvement de compétition", () => {
  const { entries, info } = suggestionProgram(["70%", "60%", "70%"]);
  const g = computeGame(entries, info, {}, 0, "2026-12-03");
  const e1rm = g.loadTables["Competition bench"].e1rm;
  assert.deepEqual(g.next.exercises[0].suggested, Array(3).fill(Math.round((e1rm * 0.7) / 2.5) * 2.5));
});

test("une variante en % se base sur le mouvement de compétition, pas sur son propre 1RM", () => {
  const { entries, info } = program([
    [[["Competition bench", 3, 5, "RPE 8", "120"]], [["Pause bench", 3, 5, "RPE 8", "100"]], [["Pause bench", 3, 5, "60%"]]],
  ]);
  const g = computeGame(entries, info, {}, 0, "2026-12-03");
  const competition = g.loadTables["Competition bench"].e1rm;
  assert.notEqual(competition, g.loadTables["Pause bench"].e1rm);
  assert.deepEqual(g.next.exercises[0].suggested, Array(3).fill(Math.round((competition * 0.6) / 2.5) * 2.5));
});

test("un exercice hors des trois mouvements, en %, utilise son propre 1RM", () => {
  const { entries, info } = program([[[["Row", 3, 10, "RPE 8", "80"]], [["Row", 3, 10, "50%"]]]]);
  const g = computeGame(entries, info, {}, 0, "2026-12-03", { bench: 150 });
  const own = g.loadTables.Row.e1rm;
  assert.deepEqual(g.next.exercises[0].suggested, Array(3).fill(Math.round((own * 0.5) / 2.5) * 2.5));
});

test("trophées : première compète, meilleur total, podium", () => {
  const meets = [
    { date: "2025-03-01", place: "5", total: 400, dots: 280, attemptsTaken: 9, attemptsMade: 7 },
    { date: "2025-10-01", place: "2", total: 430, dots: 300, attemptsTaken: 9, attemptsMade: 9 },
  ];
  const t = computeTrophies(meets, {}, new Date("2026-01-01"));
  const [latest, first] = t.meets;
  assert.deepEqual(first.tags, ["Première compète"]);
  assert.deepEqual(latest.tags, ["Premier podium", "Meilleur total", "Meilleur Dots", "9/9 sans faute"]);
  assert.equal(latest.best, true);
  assert.equal(t.podiums, 1);
});

test("prochaine compète : compte à rebours en semaines, rien si elle est passée", () => {
  assert.equal(upcomingMeet({ name: "Open", date: "2026-01-29" }, new Date("2026-01-01T12:00:00")).weeksLeft, 4);
  assert.equal(upcomingMeet({ name: "Open", date: "2025-12-01" }, new Date("2026-01-01")), null);
});

test("la force ne porte que sur le programme en cours", async () => {
  const { syncProgram } = await import("../src/programs.js");
  const state = { program: null, archive: [], exercises: {}, coach: null };
  const block = (load) => program([[[["Competition bench", 3, 5, "RPE 8", load]]]]);
  const old = block("150");
  syncProgram(state, { source: "a", name: "A", entries: old.entries, today: "2026-01-05" });
  const cur = block("100");
  const r = syncProgram(state, { source: "b", name: "B", entries: cur.entries, today: "2026-12-01" });
  const info = { "Competition bench": { ...old.info["Competition bench"], equipment: "barre", reference: "bench", ratio: 1 } };
  const athlete = { bodyweight: 100, sex: "M", meets: [] };
  const g = computeGame(r.entries, info, r.firstSeen, r.currentIndex, "2026-12-02", {}, athlete);
  assert.equal(g.strength.exercises[0].best, Math.round((100 / 0.811) * 10) / 10);
});

test("séance entièrement sautée : la suivante devient la prochaine quête, sans compter comme faite", async () => {
  const { completeSessionsOnly } = await import("../src/parser.js");
  const { entries, info } = program([[[["Squat", 3, 5, "RPE 8", "100"]], [["Bench", 3, 5, "RPE 8", "x"]], [["Deadlift", 3, 5, "RPE 8"]]]]);
  const g = computeGame(completeSessionsOnly(entries), info, {}, 0, "2026-12-03");
  assert.equal(g.map[1].status, "skipped");
  assert.equal(g.next.key, "S1-J3");
  assert.equal(g.sessionsDone, 1);
  assert.equal(g.streak, 0); // sauter une séance casse la série
});

test("séance en cours de remplissage : elle reste la prochaine quête", async () => {
  const { completeSessionsOnly } = await import("../src/parser.js");
  const { entries, info } = program([[[["Squat", 3, 5, "RPE 8", "100"], ["Bench", 3, 5, "RPE 8"]], [["Deadlift", 3, 5, "RPE 8"]]]]);
  const g = computeGame(completeSessionsOnly(entries), info, {}, 0, "2026-12-03");
  assert.equal(g.next.key, "S1-J1");
  assert.equal(g.xp, 0);
});

test("séance laissée vide alors que la suivante est commencée : sautée, elle aussi", async () => {
  const { completeSessionsOnly } = await import("../src/parser.js");
  const { entries, info } = program([[[["Squat", 3, 5, "RPE 8", ""]], [["Bench", 3, 5, "RPE 8", "80"]], [["Deadlift", 3, 5, "RPE 8"]]]]);
  const g = computeGame(completeSessionsOnly(entries), info, {}, 0, "2026-12-03");
  assert.deepEqual(g.map.map((s) => s.status), ["skipped", "perfect", "todo"]);
  assert.equal(g.next.key, "S1-J3");
  assert.equal(g.sessionsDone, 1);
});
