import { test } from "node:test";
import assert from "node:assert/strict";
import { computeGame } from "../src/game.js";
import { staticCoach } from "../src/coach.js";
import { program } from "./helpers.js";

const game = (weeks, firstSeen, today) => {
  const { entries, info } = program(weeks);
  return computeGame(entries, info, firstSeen, 0, today);
};

test("sans séance faite, le coach explique comment commencer", () => {
  const text = staticCoach(game([[[["Squat", 3, 5, "RPE 8"]]]], {}, "2026-12-03"), "2026-12-03");
  assert.match(text, /Le voyage commence/);
});

test("le coach résume la dernière séance, ses records et la quête suivante", () => {
  const g = game(
    [[[["Squat", 3, 5, "RPE 8", "100"]], [["Bench", 3, 5, "RPE 8"]]], [[["Squat", 3, 5, "RPE 8", "105"]], [["Bench", 3, 5, "RPE 8"]]]],
    { "S1-J1": "2026-11-30", "S2-J1": "2026-12-02" },
    "2026-12-03",
  );
  const text = staticCoach(g, "2026-12-03");
  assert.match(text, /### Les records tombent/);
  assert.match(text, /\*\*Dernière séance \(S2 J1\)\*\* : parfaite/);
  assert.match(text, /\*\*Squat\*\* : 105 kg × 5 \(avant 100 kg\)/);
  assert.match(text, /Quête du jour \(S2 J2[\s\S]*Dernière séance de la semaine 2/);
  assert.match(text, /Fais l'exercice prévu pour une séance parfaite/);
});

test("après une longue pause, le coach accueille le retour", () => {
  const g = game([[[["Squat", 3, 5, "RPE 8", "100"]], [["Bench", 3, 5, "RPE 8"]]]], { "S1-J1": "2026-11-01" }, "2026-11-20");
  assert.match(staticCoach(g, "2026-11-20"), /Le retour du guerrier[\s\S]*Ça fait 19 jours/);
});

test("le coach signale la semaine ratée qui vient de passer", () => {
  const weeks = [0, 1, 2].map((w) => [[["Squat", 3, 5, "RPE 8", w < 2 ? "100" : ""]], [["Bench", 3, 5, "RPE 8", w === 0 ? "80" : ""]]]);
  const g = game(weeks, { "S1-J1": "2026-11-30", "S1-J2": "2026-12-01", "S2-J1": "2026-12-08" }, "2026-12-15");
  assert.match(staticCoach(g, "2026-12-15"), /Semaine dernière : 1\/2 séances, la série repart de zéro/);
});

test("programme terminé", () => {
  const g = game([[[["Squat", 3, 5, "RPE 8", "100"]]]], { "S1-J1": "2026-12-01" }, "2026-12-03");
  assert.match(staticCoach(g, "2026-12-03"), /Programme terminé/);
});
