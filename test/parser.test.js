import { test } from "node:test";
import assert from "node:assert/strict";
import { completeSessionsOnly, numberList, parseTrainingMaxes, parseWorkbook } from "../src/parser.js";
import { loadWorkbook } from "../src/source.js";
import { blockSheet, workbook } from "./helpers.js";

const parseOne = (intensity, load = "") =>
  parseWorkbook(workbook({ Bloc: blockSheet([[[["Squat", 3, 5, intensity, load]]]]) }))[0];

test("numberList lit les listes séparées par des barres", () => {
  assert.deepEqual(numberList("RPE 6.5/.7.5/8.5"), [6.5, 7.5, 8.5]);
  assert.deepEqual(numberList("60/62,5/65"), [60, 62.5, 65]);
  assert.deepEqual(numberList(""), []);
});

test("une ligne Exercise ouvre un jour, chaque groupe de colonnes est une semaine", () => {
  const wb = workbook({
    Bloc: blockSheet([
      [[["Squat", 3, 5, "RPE 7", "100"], ["Bench", 3, 8, "RPE 8"]], [["Deadlift", 2, 3, "RPE 8"]]],
      [[["Squat", 3, 5, "RPE 8"], ["Bench", 3, 8, "RPE 8"]], [["Deadlift", 2, 3, "RPE 9"]]],
    ]),
  });
  const entries = parseWorkbook(wb);
  assert.equal(entries.length, 6);
  assert.deepEqual([...new Set(entries.map((e) => e.session))].sort(), ["S1-J1", "S1-J2", "S2-J1", "S2-J2"]);
  const squat = entries.find((e) => e.session === "S1-J1" && e.name === "Squat");
  assert.equal(squat.done, true);
  assert.deepEqual(squat.loads, [100, 100, 100]);
  assert.equal(squat.tonnage, 1500);
  assert.equal(entries.find((e) => e.session === "S2-J1" && e.name === "Squat").done, false);
});

test("une charge par série, ou une seule pour toutes", () => {
  assert.deepEqual(parseOne("RPE 8", "100/105/110").loads, [100, 105, 110]);
  assert.deepEqual(parseOne("RPE 8", "100").loads, [100, 100, 100]);
});

test("une barre ratée ne compte pas comme charge soulevée", () => {
  assert.deepEqual(parseOne("RPE 8", "140/145/147 fail").loads, [140, 145]);
});

test("RPE unique ou par série", () => {
  assert.deepEqual(parseOne("RPE 7").rpes, [7, 7, 7]);
  assert.deepEqual(parseOne("6/7/8").rpes, [6, 7, 8]);
});

test("les pourcentages ne sont pas des RPE", () => {
  const entry = parseOne("70%");
  assert.deepEqual(entry.rpes, []);
  assert.deepEqual(entry.percents, [70, 70, 70]);
});

test("formats de pourcentage, et les baisses relatives ignorées", () => {
  assert.deepEqual(parseOne("65/70/75%").percents, [65, 70, 75]);
  assert.deepEqual(parseOne("65%/70%/75%").percents, [65, 70, 75]);
  assert.deepEqual(parseOne("70% (of E1RM)").percents, [70, 70, 70]);
  assert.deepEqual(parseOne("-5% Load Drop").percents, []);
});

test("maxes de référence : un onglet avec un en-tête Lift / Max", () => {
  const wb = workbook({
    "Training Maxes": [["Notes"], ["", "Lift", "Max (kg)", "Round to:"], ["", "Squat", "185", "2.5"], ["", "Bench", "145"], ["", "Deadlift", "235"]],
    Bloc: blockSheet([[[["Squat", 3, 5, "70%"]]]]),
  });
  assert.deepEqual(parseTrainingMaxes(wb), [
    { name: "Squat", max: 185 },
    { name: "Bench", max: 145 },
    { name: "Deadlift", max: 235 },
  ]);
  assert.equal(parseWorkbook(wb).length, 1); // l'onglet de maxes n'ajoute aucune séance
});

test("sans onglet de maxes, aucun max", () => {
  assert.deepEqual(parseTrainingMaxes(workbook({ Bloc: blockSheet([[[["Squat", 3, 5, "RPE 8"]]]]) })), []);
});

test("le tableur d'exemple se lit entièrement", async () => {
  const wb = await loadWorkbook("example/programme.xlsx");
  const entries = parseWorkbook(wb);
  assert.equal(new Set(entries.map((e) => e.session)).size, 8);
  assert.equal(entries.filter((e) => e.done).length, 3);
  assert.equal(parseTrainingMaxes(wb).length, 3);
});

test("« x » ou « skip » dans Load : exercice sauté, ni fait ni oublié", () => {
  for (const mark of ["x", "X", "skip", "-"]) {
    const entry = parseOne("RPE 8", mark);
    assert.equal(entry.done, false);
    assert.equal(entry.skipped, true);
    assert.deepEqual(entry.loads, []);
  }
  assert.equal(parseOne("RPE 8", "0").done, true); // 0 kg de lest reste une série faite
});

const day = (loads) =>
  completeSessionsOnly(parseWorkbook(workbook({ Bloc: blockSheet([[loads.map((load, i) => [`Exo ${i + 1}`, 3, 5, "RPE 8", load])]]) })));

test("une séance remplie au fur et à mesure ne compte pas avant d'être complète", () => {
  const partial = day(["100", "80", ""]);
  assert.ok(partial.every((e) => !e.done));
  assert.ok(partial.filter((e) => e.loadText).every((e) => e.pending));
  assert.deepEqual(day(["100", "80", "60"]).map((e) => e.done), [true, true, true]);
});

test("dès que la séance suivante est commencée, une séance incomplète compte telle quelle", () => {
  const entries = completeSessionsOnly(
    parseWorkbook(workbook({ Bloc: blockSheet([[[["Squat", 3, 5, "RPE 8", "100"], ["Bench", 3, 5, "RPE 8", ""]], [["Deadlift", 3, 5, "RPE 8", "180"], ["Row", 3, 8, "RPE 8", ""]]]]) })),
  );
  const done = Object.fromEntries(entries.map((e) => [e.name, e.done]));
  assert.deepEqual(done, { Squat: true, Bench: false, Deadlift: false, Row: false }); // J1 compte, J2 est en cours
});

test("une séance complète avec un exercice sauté compte, sans cet exercice", () => {
  const entries = day(["100", "x", "60"]);
  assert.deepEqual(entries.map((e) => [e.done, e.skipped]), [[true, false], [false, true], [true, false]]);
});
