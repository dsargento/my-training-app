import { test } from "node:test";
import assert from "node:assert/strict";
import { computeBody, musclesByKeywords, ZONE_IDS, zoneOf } from "../src/body.js";
import { computeGame } from "../src/game.js";
import { staticCoach } from "../src/coach.js";
import { program } from "./helpers.js";

const zone = (body, id) => body.find((z) => z.id === id);

test("un muscle écrit librement retrouve sa zone", () => {
  assert.equal(zoneOf("deltoïdes antérieurs"), "epaules");
  assert.equal(zoneOf("Hamstrings"), "ischios");
  assert.equal(zoneOf("haut du dos"), "trapezes");
  assert.equal(zoneOf("fessiers"), "fessiers");
  assert.equal(zoneOf("ischios"), "ischios"); // identifiant déjà normalisé
  assert.equal(zoneOf("avant-bras"), null);
});

test("sans IA, les zones viennent du mouvement ou du nom", () => {
  assert.deepEqual(musclesByKeywords("Competition squat", "squat"), ["quadriceps", "fessiers", "adducteurs"]);
  assert.deepEqual(musclesByKeywords("Seated leg curl", "other"), ["ischios"]);
  assert.deepEqual(musclesByKeywords("Lat pulldown", "other"), ["dorsaux", "trapezes", "biceps"]);
  assert.deepEqual(musclesByKeywords("Exo 1", "other"), []);
  for (const id of musclesByKeywords("Overhead press", "other")) assert.ok(ZONE_IDS.includes(id));
});

test("chaque série rapporte 10 XP à la zone principale et 5 aux autres", () => {
  const sessions = [{ date: "2026-12-01", exercises: [{ done: true, loads: [100, 100, 100], canonical: "Squat", muscles: ["quadriceps", "fessiers"] }] }];
  const body = computeBody(sessions, "2026-12-01");
  assert.equal(zone(body, "quadriceps").xp, 30);
  assert.equal(zone(body, "fessiers").xp, 15);
  assert.equal(zone(body, "quadriceps").sets, 3);
  assert.equal(zone(body, "pectoraux").xp, 0);
  assert.equal(body.length, ZONE_IDS.length);
});

test("niveaux par zone : même courbe que le joueur, avec un titre par palier", () => {
  const sets = Array(30).fill(100); // 30 séries → 300 XP → niveau 3
  const body = computeBody([{ date: "2026-12-01", exercises: [{ done: true, loads: sets, canonical: "Bench", muscles: ["pectoraux"] }] }], "2026-12-01");
  const pecs = zone(body, "pectoraux");
  assert.equal(pecs.level, 3);
  assert.equal(pecs.title, "Initié");
  assert.equal(pecs.current, 0);
  assert.equal(pecs.needed, 300);
});

test("la fraîcheur s'estompe en trois semaines, le niveau reste", () => {
  const sessions = [{ date: "2026-11-01", exercises: [{ done: true, loads: [100], canonical: "Squat", muscles: ["quadriceps"] }] }];
  const fresh = zone(computeBody(sessions, "2026-11-02"), "quadriceps");
  const fading = zone(computeBody(sessions, "2026-11-12"), "quadriceps");
  const old = zone(computeBody(sessions, "2026-12-15"), "quadriceps");
  assert.equal(fresh.freshness, 1);
  assert.ok(fading.freshness > 0 && fading.freshness < 1);
  assert.equal(old.freshness, 0);
  assert.equal(old.xp, fresh.xp);
});

test("le jeu calcule le corps à partir des séances faites", () => {
  const { entries, info } = program([[[["Competition squat", 3, 5, "RPE 8", "100"]], [["Bench", 3, 5, "RPE 8"]]]]);
  const g = computeGame(entries, info, { "S1-J1": "2026-12-01" }, 0, "2026-12-02");
  assert.equal(zone(g.body, "quadriceps").xp, 30);
  assert.equal(zone(g.body, "pectoraux").xp, 0); // le bench n'est pas encore fait
});

test("le coach signale la zone la moins avancée que la séance va travailler", () => {
  const { entries, info } = program([[[["Competition squat", 3, 5, "RPE 8", "100"]], [["Competition bench", 3, 5, "RPE 8"]]]]);
  const g = computeGame(entries, info, { "S1-J1": "2026-12-01" }, 0, "2026-12-02");
  assert.match(staticCoach(g, "2026-12-02"), /Premiers points pour tes pectoraux/);
});
