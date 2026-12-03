// Échelle de force : chaque exercice est ramené à un « total équivalent » sur les trois mouvements, puis noté en points Dots
// (formule publique d'OpenPowerlifting, qui compare des poids de corps différents). Les paliers sont propres à l'appli,
// plafonnés à un niveau atteignable après une vie d'entraînement rigoureux.
import { musclesOf, ROLE_XP } from "./body.js";

// Coefficients Dots (Tim Konertz), du degré 0 au degré 4.
const DOTS = {
  M: [-307.75076, 24.0900756, -0.1918759221, 0.0007391293, -0.000001093],
  F: [-57.96288, 13.6175032, -0.1126655495, 0.0005158568, -0.0000010706],
};
export const dotsCoefficient = (bodyweight, sex) => 500 / DOTS[sex].reduce((sum, c, i) => sum + c * bodyweight ** i, 0);

// Part habituelle de chaque mouvement dans un total.
export const SHARE = { squat: 0.35, bench: 0.24, deadlift: 0.41 };

export const TIERS = [
  { name: "Débutant", dots: 0 },
  { name: "Novice", dots: 200 },
  { name: "Initié", dots: 250 },
  { name: "Intermédiaire", dots: 300 },
  { name: "Avancé", dots: 350 },
  { name: "Expert", dots: 400 },
  { name: "Élite", dots: 450 },
];
export const TOP_DOTS = TIERS.at(-1).dots;

export function tierOf(dots) {
  const index = TIERS.findLastIndex((t) => dots >= t.dots);
  const next = TIERS[index + 1] ?? null;
  return {
    dots: Math.round(dots),
    tier: TIERS[index].name,
    next: next?.name ?? null,
    progress: next ? (dots - TIERS[index].dots) / (next.dots - TIERS[index].dots) : 1,
  };
}

// Athlète : poids de corps et sexe du .env, sinon de la dernière compétition. Sans eux, pas d'échelle de force.
export function athleteFrom(env, meets = []) {
  const latest = [...meets].sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  const bodyweight = Number(env.BODYWEIGHT) || latest?.bodyweight || null;
  const sex = (env.SEX || latest?.sex || "").toUpperCase().slice(0, 1);
  if (!bodyweight || !DOTS[sex]) return null;
  return { bodyweight, sex, meets: meets.map(({ date, squat, bench, deadlift }) => ({ date, squat, bench, deadlift })) };
}

const roundTo = (value, step) => Math.round(value / step) * step;

// Tout exercice chargé compte, machines comprises : la note ne porte que sur le programme en cours, souvent fait dans
// la même salle, et une valeur aberrante ne survit pas au programme suivant.
// Points Dots d'une charge sur un exercice, et charge à soulever pour un nombre de points donné.
const comparable = (x) => x.reference in SHARE && x.ratio > 0;
const dotsFor = (kg, x, coef) => (kg / x.ratio / SHARE[x.reference]) * coef;
const kgFor = (dots, x, coef) => roundTo((dots / coef) * SHARE[x.reference] * x.ratio, 2.5);

const COMPETITION_NAMES = { squat: "Squat de compétition", bench: "Développé couché de compétition", deadlift: "Soulevé de terre de compétition" };

// Force sur le programme en cours (sessions) : meilleure perf de chaque exercice comparable, 1RM estimé ou charge réussie
// en compète depuis le début du programme. Pour les trois mouvements, le max de référence du tableur (trainingMaxes) sert
// de point de départ tant qu'aucune perf du programme ne le remplace, même plus basse. La force ne redescend pas pendant
// le programme et repart avec le suivant. Force de chaque zone : moyenne des exercices qui la travaillent, pondérée par le
// rôle de la zone ; les mouvements de compétition comptent double, leurs charges étant confirmées en compète.
// allSessions : tout l'historique, pour retrouver le classement des mouvements de compétition pas encore faits.
export function computeStrength(sessions, athlete, { trainingMaxes = {}, allSessions = sessions } = {}) {
  if (!athlete) return null;
  const coef = dotsCoefficient(athlete.bodyweight, athlete.sex);
  const start = sessions.map((s) => s.date).filter(Boolean).sort()[0];
  const exercises = {};
  for (const s of sessions) {
    for (const x of s.exercises) {
      if (!x.done || !comparable(x)) continue;
      const ex = (exercises[x.canonical] ??= { x, best: 0, source: "estimé" });
      ex.best = Math.max(ex.best, x.e1rm ?? 0);
    }
  }
  for (const ex of Object.values(exercises)) {
    if (!ex.x.competition || !start) continue;
    for (const m of athlete.meets) {
      if (m.date >= start && (m[ex.x.reference] ?? 0) > ex.best) Object.assign(ex, { best: m[ex.x.reference], source: "compète" });
    }
  }
  for (const [lift, max] of Object.entries(trainingMaxes)) {
    if (!(lift in SHARE) || !max) continue;
    const known = Object.values(exercises).find((ex) => ex.x.competition && ex.x.reference === lift);
    if (known?.best > 0) continue;
    const x = allSessions.flatMap((s) => s.exercises).find((e) => e.competition && e.lift === lift)
      ?? { canonical: COMPETITION_NAMES[lift], lift, emoji: "🏋️", muscles: [] };
    exercises[x.canonical] = { x: { ...x, competition: true, reference: lift, ratio: 1 }, best: max, source: "référence" };
  }

  const list = Object.values(exercises).filter((ex) => ex.best > 0).map(({ x, best, source }) => {
    const rank = tierOf(dotsFor(best, x, coef));
    const nextDots = TIERS.find((t) => t.name === rank.next)?.dots;
    return {
      name: x.canonical, emoji: x.emoji, competition: Boolean(x.competition), best, source, ...rank,
      nextKg: nextDots ? kgFor(nextDots, x, coef) : null,
      muscles: musclesOf(x),
    };
  });

  const zones = {};
  for (const ex of list) {
    for (const { zone, role } of ex.muscles) {
      const weight = ROLE_XP[role] * (ex.competition ? 2 : 1);
      if (!weight) continue;
      const z = (zones[zone] ??= { sum: 0, weight: 0, exercises: [] });
      z.sum += ex.dots * weight;
      z.weight += weight;
      z.exercises.push({ name: ex.name, emoji: ex.emoji, tier: ex.tier, best: ex.best, source: ex.source, next: ex.next, nextKg: ex.nextKg, weight });
    }
  }
  return {
    athlete,
    tiers: TIERS,
    exercises: list.map(({ muscles, ...ex }) => ex).sort((a, b) => b.dots - a.dots),
    zones: Object.fromEntries(
      Object.entries(zones).map(([id, z]) => [
        id,
        { ...tierOf(z.sum / z.weight), exercises: z.exercises.sort((a, b) => b.weight - a.weight || b.best - a.best).slice(0, 4) },
      ]),
    ),
  };
}
