import { test } from "node:test";
import assert from "node:assert/strict";
import { athleteFrom, computeStrength, dotsCoefficient, SHARE, tierOf, TOP_DOTS } from "../src/strength.js";

const athlete = { bodyweight: 103.8, sex: "M", meets: [{ date: "2026-09-26", squat: 180, bench: 145, deadlift: 235 }] };

test("formule Dots : une compète de 560 kg à 103,8 kg vaut 339,3 points (valeur d'OpenPowerlifting)", () => {
  assert.equal(Math.round(560 * dotsCoefficient(103.8, "M") * 10) / 10, 339.3);
  assert.ok(dotsCoefficient(60, "F") > dotsCoefficient(60, "M")); // à poids égal, la formule féminine valorise plus
});

test("paliers : nom, palier suivant et progression vers lui", () => {
  assert.deepEqual(tierOf(320), { dots: 320, tier: "Intermédiaire", next: "Avancé", progress: 0.4 });
  assert.equal(tierOf(120).tier, "Débutant");
  assert.deepEqual(tierOf(TOP_DOTS + 30), { dots: TOP_DOTS + 30, tier: "Élite", next: null, progress: 1 });
});

test("athlète : le .env passe avant la dernière compète ; sans poids ou sans sexe, pas d'échelle", () => {
  const meets = [
    { date: "2025-06-01", bodyweight: 98.1, sex: "M", squat: 170, bench: 132.5, deadlift: 227.5 },
    { date: "2026-09-26", bodyweight: 103.8, sex: "M", squat: 180, bench: 145, deadlift: 235 },
  ];
  assert.deepEqual(athleteFrom({}, meets), {
    bodyweight: 103.8,
    sex: "M",
    meets: [
      { date: "2025-06-01", squat: 170, bench: 132.5, deadlift: 227.5 },
      { date: "2026-09-26", squat: 180, bench: 145, deadlift: 235 },
    ],
  });
  assert.equal(athleteFrom({ BODYWEIGHT: "90", SEX: "f" }, meets).sex, "F");
  assert.equal(athleteFrom({ BODYWEIGHT: "90", SEX: "f" }, meets).bodyweight, 90);
  assert.equal(athleteFrom({}, []), null);
  assert.equal(athleteFrom({ BODYWEIGHT: "90" }, []), null);
});

const exercise = (canonical, e1rm, extra) => ({ done: true, e1rm, canonical, emoji: "💪", ...extra });
const bench = (e1rm) =>
  exercise("Bench de compétition", e1rm, {
    competition: true, equipment: "barre", reference: "bench", ratio: 1,
    muscles: [{ zone: "pectoraux", role: "principal" }, { zone: "triceps", role: "secondaire" }, { zone: "abdominaux", role: "stabilisation" }],
  });
const ohp = (e1rm) => exercise("Développé militaire", e1rm, { equipment: "barre", reference: "bench", ratio: 0.6, muscles: [{ zone: "epaules", role: "principal" }, { zone: "triceps", role: "secondaire" }] });

test("chaque exercice est ramené au même barème grâce à son ratio", () => {
  const s = computeStrength([{ exercises: [bench(150), ohp(90)] }], athlete);
  const [b, o] = ["Bench de compétition", "Développé militaire"].map((n) => s.exercises.find((x) => x.name === n));
  assert.equal(b.dots, o.dots); // 90 kg au militaire ≈ 150 kg au bench, avec un ratio de 0,6
  assert.equal(b.dots, Math.round((150 / SHARE.bench) * dotsCoefficient(103.8, "M")));
});

test("une compète pendant le programme compte pour les trois mouvements, pas une compète d'avant", () => {
  assert.equal(computeStrength([{ date: "2026-09-01", exercises: [bench(140)] }], athlete).exercises[0].best, 145);
  assert.equal(computeStrength([{ date: "2026-11-30", exercises: [bench(140)] }], athlete).exercises[0].best, 140);
});

test("un mouvement de compétition fait en % (sans 1RM estimé) n'a de note qu'avec une compète pendant le programme", () => {
  const inPercent = { ...bench(null), e1rm: null };
  assert.deepEqual(computeStrength([{ date: "2026-11-30", exercises: [inPercent] }], athlete).exercises, []);
  assert.equal(computeStrength([{ date: "2026-09-01", exercises: [inPercent] }], athlete).exercises[0].best, 145);
});

test("le meilleur 1RM estimé compte : la force ne redescend pas après une séance moins bonne", () => {
  const s = computeStrength([{ exercises: [bench(160)] }, { exercises: [bench(150)] }], athlete);
  assert.equal(s.exercises[0].best, 160);
});

test("zones : moyenne des exercices pondérée par le rôle, la stabilisation ne compte pas", () => {
  const s = computeStrength([{ exercises: [bench(150), ohp(72)] }], athlete);
  const benchDots = s.exercises.find((x) => x.name === "Bench de compétition").dots;
  const ohpDots = s.exercises.find((x) => x.name === "Développé militaire").dots;
  assert.equal(s.zones.pectoraux.dots, benchDots);
  // Triceps : secondaire dans les deux exercices ; le bench de compétition compte double.
  assert.ok(Math.abs(s.zones.triceps.dots - (2 * benchDots + ohpDots) / 3) <= 1);
  assert.equal(s.zones.triceps.exercises[0].name, "Bench de compétition");
  assert.equal(s.zones.abdominaux, undefined);
});

test("prochain palier : la charge à viser sur l'exercice", () => {
  const s = computeStrength([{ exercises: [bench(145)] }], athlete);
  const [b] = s.exercises;
  assert.equal(b.tier, "Avancé");
  assert.equal(b.next, "Expert");
  assert.equal(b.nextKg, 157.5);
});

test("machines et câbles comptent ; gainage (ratio nul) ou athlète inconnu : pas de force", () => {
  const plank = exercise("Planche", 50, { equipment: "poids du corps", reference: "none", ratio: 0, muscles: ["abdominaux"] });
  const legCurl = exercise("Leg curl", 120, { equipment: "machine", reference: "deadlift", ratio: 0.25, muscles: ["ischios"] });
  assert.deepEqual(computeStrength([{ exercises: [plank, legCurl] }], athlete).exercises.map((x) => x.name), ["Leg curl"]);
  assert.equal(computeStrength([{ exercises: [bench(150)] }], null), null);
});

test("max de référence : point de départ d'un mouvement de compétition pas encore mesuré", () => {
  const s = computeStrength([{ date: "2026-12-01", exercises: [ohp(70)] }], athlete, { trainingMaxes: { bench: 145 } });
  const b = s.exercises.find((x) => x.competition);
  assert.deepEqual([b.name, b.best, b.source], ["Développé couché de compétition", 145, "référence"]);
  assert.ok(s.zones.pectoraux === undefined || s.zones.pectoraux.dots > 0);
});

test("max de référence : le classement du mouvement vient de l'historique s'il existe", () => {
  const old = [{ date: "2026-01-01", exercises: [bench(150)] }];
  const s = computeStrength([{ date: "2026-12-01", exercises: [ohp(70)] }], athlete, { trainingMaxes: { bench: 145 }, allSessions: old });
  assert.equal(s.zones.pectoraux.exercises[0].source, "référence");
  assert.equal(s.zones.pectoraux.exercises[0].best, 145);
});

test("un 1RM estimé du programme remplace le max de référence, même plus bas", () => {
  const s = computeStrength([{ date: "2026-12-01", exercises: [bench(138)] }], athlete, { trainingMaxes: { bench: 145 } });
  const b = s.exercises.find((x) => x.competition);
  assert.deepEqual([b.best, b.source], [138, "estimé"]);
});

test("un mouvement de compétition fait en % garde le max de référence", () => {
  const inPercent = { ...bench(null), e1rm: null };
  const s = computeStrength([{ date: "2026-12-01", exercises: [inPercent] }], athlete, { trainingMaxes: { bench: 145 } });
  assert.deepEqual(s.exercises.map((x) => [x.best, x.source]), [[145, "référence"]]);
});
