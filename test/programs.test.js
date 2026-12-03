import { test } from "node:test";
import assert from "node:assert/strict";
import { importPrograms, syncProgram } from "../src/programs.js";
import { program } from "./helpers.js";

const emptyState = () => ({ program: null, archive: [], exercises: {}, coach: null });
const done = (loads) => program([[[["Squat", 3, 5, "RPE 8", loads[0]]], [["Bench", 3, 5, "RPE 8", loads[1]]]]]).entries;

test("une séance est datée du jour où une synchro la voit faite, et le reste", () => {
  const state = emptyState();
  syncProgram(state, { source: "a.xlsx", name: "A", entries: done(["100", ""]), today: "2026-12-01" });
  const r = syncProgram(state, { source: "a.xlsx", name: "A", entries: done(["100", "80"]), today: "2026-12-03" });
  const dates = Object.values(r.firstSeen).sort();
  assert.deepEqual(dates, ["2026-12-01", "2026-12-03"]);
});

test("changer de source archive l'ancien programme, l'historique continue", () => {
  const state = emptyState();
  syncProgram(state, { source: "a.xlsx", name: "A", entries: done(["100", "80"]), today: "2026-12-01" });
  const r = syncProgram(state, { source: "b.xlsx", name: "B", entries: done(["", ""]), today: "2026-12-10" });
  assert.equal(state.archive.length, 1);
  assert.equal(state.archive[0].name, "A");
  assert.equal(r.currentIndex, 1);
  assert.deepEqual([...new Set(r.entries.map((e) => e.program))], ["A", "B"]);
  // Les clés de séance ne se mélangent pas entre programmes ("S1-J1" existe dans les deux).
  assert.equal(new Set(r.entries.map((e) => e.session)).size, 4);
});

test("revenir à une ancienne source la reprend où elle en était", () => {
  const state = emptyState();
  syncProgram(state, { source: "a.xlsx", name: "A", entries: done(["100", ""]), today: "2026-12-01" });
  syncProgram(state, { source: "b.xlsx", name: "B", entries: done(["90", ""]), today: "2026-12-05" });
  const r = syncProgram(state, { source: "a.xlsx", name: "A", entries: done(["100", "80"]), today: "2026-12-08" });
  assert.equal(state.program.name, "A");
  assert.ok(Object.values(r.firstSeen).includes("2026-12-01"));
});

test("un programme importé est daté en étalant ses séances sur les semaines", async () => {
  const state = emptyState();
  await importPrograms(state, [{ name: "Ancien", source: "old.xlsx", start: "2026-01-05" }], async () => done(["100", "80"]));
  assert.equal(state.archive.length, 1);
  assert.deepEqual(Object.values(state.archive[0].firstSeen).sort(), ["2026-01-05", "2026-01-09"]);
  // Retirer la ligne retire le programme.
  await importPrograms(state, [], async () => done(["100", "80"]));
  assert.equal(state.archive.length, 0);
});
