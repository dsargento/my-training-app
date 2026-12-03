// Moteur de jeu : tout est calculé ici de façon déterministe (l'IA ne touche pas aux points).
import { computeBody } from "./body.js";
import { computeStrength } from "./strength.js";

// Table RPE (Tuchscherer) : % du 1RM selon les "reps effectives" = reps + (10 - RPE).
const RPE_TABLE = [1, 0.955, 0.922, 0.892, 0.863, 0.837, 0.811, 0.786, 0.762, 0.739, 0.707, 0.68, 0.653, 0.626, 0.599];

export function percentOf1RM(reps, rpe) {
  const effective = reps + (10 - rpe);
  if (!(effective >= 1) || effective > RPE_TABLE.length) return null;
  const low = Math.floor(effective);
  const high = Math.min(low + 1, RPE_TABLE.length);
  const t = effective - low;
  return RPE_TABLE[low - 1] * (1 - t) + RPE_TABLE[high - 1] * t;
}

// Meilleur 1RM estimé d'un exercice fait, sur les séries où charge et RPE prévu sont connus
// (au-delà de 15 reps effectives, la table ne sait plus estimer).
export function estimate1RM(entry) {
  let best = null;
  entry.loads.forEach((load, i) => {
    const pct = entry.rpes[i] ? percentOf1RM(entry.reps, entry.rpes[i]) : null;
    if (pct) best = Math.max(best ?? 0, load / pct);
  });
  return best && Math.round(best * 10) / 10;
}

const roundTo = (value, step) => Math.round(value / step) * step;

const WEEK_MS = 7 * 24 * 3600 * 1000;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
// Lundi de la semaine d'une date "AAAA-MM-JJ", en millisecondes (UTC).
export function mondayOf(day) {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return ms - ((new Date(ms).getUTCDay() + 6) % 7) * 24 * 3600 * 1000;
}

const TABLE_REPS = Array.from({ length: 12 }, (_, i) => i + 1);
const TABLE_RPES = [5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];

function loadAt(e1rm, reps, rpe) {
  const pct = percentOf1RM(reps, rpe);
  return pct ? roundTo(e1rm * pct, 2.5) : null;
}

// Un titre par niveau ; au-delà du dernier, la légende continue en chiffres romains (Légende II, III…).
const LEVEL_TITLES = [
  "Recrue", "Apprenti de la barre", "Écuyer du rack", "Chevalier du squat", "Gardien de la plateforme",
  "Forgeron de la fonte", "Champion de fer", "Briseur de plateaux", "Maître des disques", "Seigneur du powerlifting",
  "Porteur de magnésie", "Baron du bench", "Comte du soulevé", "Duc du squat", "Gardien des trois mouvements",
  "Vétéran de la plateforme", "Maître du RPE", "Architecte de la force", "Colosse", "Titan",
  "Titan d'acier", "Seigneur des titans", "Demi-dieu de la fonte", "Légende",
];

function roman(n) {
  const digits = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  return digits.reduce((out, [value, letters]) => {
    for (; n >= value; n -= value) out += letters;
    return out;
  }, "");
}

const levelTitle = (level) =>
  level <= LEVEL_TITLES.length ? LEVEL_TITLES[level - 1] : `${LEVEL_TITLES.at(-1)} ${roman(level - LEVEL_TITLES.length + 1)}`;

const xpForLevel = (level) => 50 * (level - 1) * level; // 0, 100, 300, 600, 1000...

function levelFromXp(xp) {
  let level = 1;
  while (xp >= xpForLevel(level + 1)) level += 1;
  return {
    level,
    title: levelTitle(level),
    current: xp - xpForLevel(level),
    needed: xpForLevel(level + 1) - xpForLevel(level),
  };
}

const LIFT_ORDER = ["squat", "bench", "deadlift", "other"];

export const XP = { exercise: 10, perTonne: 10, perfectSession: 50, fullWeek: 150, record: 25 };

// Compare un exercice fait aux meilleures perfs passées et met ces perfs à jour.
// La première fois qu'un exercice apparaît, il sert de référence : pas de record.
function checkRecord(best, x) {
  const top = Math.max(0, ...x.loads);
  if (!top) return null;
  const b = best[x.canonical];
  if (!b) {
    best[x.canonical] = { load: top, byReps: x.reps ? { [x.reps]: top } : {}, e1rm: x.e1rm };
    return null;
  }
  const atReps = x.reps ? b.byReps[x.reps] : undefined;
  const kinds = {
    weight: top > b.load, // charge la plus lourde jamais faite
    rep: atReps != null && top > atReps, // plus lourd à ce nombre de reps
    strength: x.e1rm != null && b.e1rm != null && x.e1rm > b.e1rm, // 1RM estimé en hausse
  };
  const previous = kinds.rep ? atReps : kinds.weight ? b.load : null;
  b.load = Math.max(b.load, top);
  if (x.reps) b.byReps[x.reps] = Math.max(atReps ?? 0, top);
  if (x.e1rm != null) b.e1rm = Math.max(b.e1rm ?? 0, x.e1rm);
  if (!kinds.weight && !kinds.rep && !kinds.strength) return null;
  return { ...kinds, load: top, reps: x.reps, previous };
}

// La charge suggérée battrait-elle la meilleure perf (tous reps confondus, ou à ce nombre de reps) ?
function recordWithinReach(b, x) {
  const top = Math.max(0, ...(x.suggested ?? []).filter(Boolean));
  if (!b || !top) return false;
  const atReps = x.reps ? b.byReps[x.reps] : undefined;
  return top > b.load || (atReps != null && top > atReps);
}

// trainingMaxes : maxes de référence du tableur par mouvement ({ squat, bench, deadlift }), facultatifs.
// athlete : poids de corps et sexe pour l'échelle de force (voir strength.js), facultatif.
export function computeGame(entries, exerciseInfo, firstSeen, currentIndex = 0, today = isoDay(Date.now()), trainingMaxes = {}, athlete = null) {
  const info = (name) => exerciseInfo[name] ?? { canonical: name, lift: "other", competition: false, emoji: "🏋️" };

  // --- Séances, dans l'ordre du programme
  const sessionMap = new Map();
  for (const e of entries) {
    if (!sessionMap.has(e.session)) {
      sessionMap.set(e.session, {
        key: e.session, program: e.program, programIndex: e.programIndex ?? 0,
        block: e.block, blockIndex: e.blockIndex, week: e.week, day: e.day, exercises: [],
      });
    }
    const e1rm = e.done ? estimate1RM(e) : null;
    sessionMap.get(e.session).exercises.push({ ...e, ...info(e.name), e1rm });
  }
  // Programmes archivés d'abord, puis le programme en cours ; l'XP, les records et le journal courent sur l'ensemble.
  const sessions = [...sessionMap.values()].sort((a, b) => a.programIndex - b.programIndex || a.week - b.week || a.day - b.day);
  const current = sessions.filter((s) => s.programIndex === currentIndex);

  let xp = 0;
  let tonnage = 0;
  let perfectSessions = 0;
  const journal = [];
  // Records par programme (la référence repart à chaque programme, utile en sèche ou après une coupure),
  // et records de tous les temps en parallèle.
  let best = {}; // par exercice : charge max, charge max par nombre de reps, 1RM estimé max
  let bestProgram = null;
  const bestEver = {};
  const allTime = {}; // par exercice : la charge la plus lourde jamais faite, et quand
  const records = []; // records battus, dans l'ordre chronologique

  for (const s of sessions) {
    if (s.programIndex !== bestProgram) {
      best = {};
      bestProgram = s.programIndex;
    }
    const planned = s.exercises.filter((x) => x.sets > 0);
    const done = s.exercises.filter((x) => x.done);
    s.tonnage = done.reduce((sum, x) => sum + x.tonnage, 0);
    // Une séance dont tous les exercices sont sautés (« x ») est passée, sans être faite : elle ne bloque pas la suivante.
    s.status = done.length === 0 ? (planned.length && planned.every((x) => x.skipped) ? "skipped" : "todo") : planned.every((x) => x.done) ? "perfect" : "done";
    s.xp = 0;
    s.records = 0;
    for (const x of done) {
      const top = Math.max(0, ...x.loads);
      if (top > (allTime[x.canonical]?.load ?? 0)) {
        allTime[x.canonical] = {
          name: x.canonical, emoji: x.emoji, lift: x.lift, competition: x.competition,
          load: top, reps: x.reps, program: s.program, date: firstSeen[s.key] ?? null,
        };
      }
      // Battre l'historique compte même si c'est la première séance de l'exercice dans ce programme.
      const inProgram = checkRecord(best, x);
      const ever = checkRecord(bestEver, x);
      x.record = inProgram || ever ? { ...(inProgram ?? ever), allTime: Boolean(ever) } : null;
      if (!x.record) continue;
      s.records += 1;
      records.push({
        id: `${s.key}|${x.canonical}`, session: s.key, program: s.program, programIndex: s.programIndex, week: s.week, day: s.day,
        name: x.name, canonical: x.canonical, emoji: x.emoji, lift: x.lift, competition: x.competition, ...x.record,
      });
    }
    if (done.length) {
      s.xp = done.length * XP.exercise + Math.round((s.tonnage / 1000) * XP.perTonne) + s.records * XP.record;
      if (s.status === "perfect") {
        s.xp += XP.perfectSession;
        perfectSessions += 1;
      }
      s.date = firstSeen[s.key] ?? null;
      journal.push(s);
    }
    xp += s.xp;
    tonnage += s.tonnage;
  }

  // --- Semaines complètes
  const counts = (s) => s.status === "done" || s.status === "perfect"; // séance faite (une séance sautée ne compte pas)
  const weeks = new Map();
  for (const s of sessions) {
    const key = `${s.programIndex}|${s.week}`;
    if (!weeks.has(key)) weeks.set(key, { week: s.week, block: s.block, sessions: [] });
    weeks.get(key).sessions.push(s);
  }
  const fullWeeks = [...weeks.values()].filter((w) => w.sessions.every(counts));
  xp += fullWeeks.length * XP.fullWeek;

  const lastDoneIndex = sessions.findLastIndex((s) => s.status !== "todo");
  const next = sessions.find((s, i) => i > lastDoneIndex) ?? null;
  // Une séance laissée vide alors qu'une suivante est commencée est sautée, comme une séance remplie de « x ».
  sessions.forEach((s, i) => {
    if (i < lastDoneIndex && s.status === "todo") s.status = "skipped";
  });

  // --- Semaines ratées : le tableur n'a pas de dates, une séance compte pour la semaine où une synchro l'a vue faite.
  // Le programme en cours prévoit N séances par semaine ; une semaine terminée avec moins de N séances en rate.
  // La semaine du début du programme et celle de la dernière synchro (pas finie) ne sont pas jugées.
  const sessionsPerWeek = Math.max(0, ...current.map((s) => s.day));
  const currentDates = current.filter((s) => s.date).map((s) => s.date).sort();
  const missedWeeks = [];
  if (currentDates.length) {
    const lastWeek = next ? mondayOf(today) : mondayOf(currentDates.at(-1)) + WEEK_MS; // programme fini : plus rien à rater
    for (let week = mondayOf(currentDates[0]) + WEEK_MS; week < lastWeek; week += WEEK_MS) {
      const done = currentDates.filter((d) => mondayOf(d) === week).length;
      if (done < sessionsPerWeek) missedWeeks.push({ week: isoDay(week), done, missed: sessionsPerWeek - done });
    }
  }

  // Semaine en cours (pour les rappels) : séances déjà faites, et si elle comptera (pas la semaine de début du programme).
  const thisMonday = mondayOf(today);
  const thisWeek = {
    week: isoDay(thisMonday),
    done: currentDates.filter((d) => mondayOf(d) === thisMonday).length,
    judged: Boolean(next) && currentDates.length > 0 && thisMonday > mondayOf(currentDates[0]),
  };

  // --- Enchaînement : séances faites d'affilée dans l'ordre du programme ; une séance sautée ou une semaine ratée remet à zéro.
  const misses = missedWeeks.map((w) => Date.parse(w.week));
  let streak = 0;
  let bestStreak = 0;
  let missIndex = 0;
  sessions.slice(0, lastDoneIndex + 1).forEach((s) => {
    if (!counts(s)) return (streak = 0);
    if (s.programIndex === currentIndex && s.date) {
      for (; missIndex < misses.length && misses[missIndex] < mondayOf(s.date); missIndex++) streak = 0;
    }
    streak += 1;
    bestStreak = Math.max(bestStreak, streak);
  });
  if (missIndex < misses.length) streak = 0; // semaine ratée depuis la dernière séance

  // --- Boss : 1RM estimé des trois mouvements de compétition, semaine par semaine
  const bosses = ["squat", "bench", "deadlift"].map((lift) => {
    const history = [];
    for (const s of sessions) {
      for (const x of s.exercises) {
        if (x.lift === lift && x.competition && x.e1rm) history.push({ program: s.program, week: s.week, session: s.key, e1rm: x.e1rm });
      }
    }
    const best = history.reduce((m, h) => Math.max(m, h.e1rm), 0) || null;
    return { lift, best, history, records: records.filter((r) => r.lift === lift && r.competition && r.programIndex === currentIndex) };
  });

  // --- Tables de charges : 1RM estimé sur la séance la plus récente de chaque exercice, croisé reps × RPE
  const latest = {};
  for (const s of sessions) {
    for (const x of s.exercises) if (x.e1rm) latest[x.canonical] = { s, x }; // ordre du programme : la dernière gagne
  }
  const loadTables = Object.fromEntries(
    Object.entries(latest).map(([name, { s, x }]) => [name, {
      name,
      emoji: x.emoji,
      competition: x.competition,
      e1rm: x.e1rm,
      source: { week: s.week, day: s.day, label: x.name, sets: x.sets, repsText: x.repsText, intensityText: x.intensityText, loadText: x.loadText },
      rows: TABLE_REPS.map((reps) => ({ reps, loads: TABLE_RPES.map((rpe) => loadAt(x.e1rm, reps, rpe)) })),
    }]),
  );

  // Charges suggérées pour la prochaine séance : mêmes données que les tables.
  // En RPE, via la table (1RM estimé, qui suit la forme du moment).
  // En pourcentage, comme le programme l'a prévu : sur le max de référence du mouvement (variantes comprises),
  // à défaut sur le 1RM estimé du mouvement de compétition, ou de l'exercice s'il ne se rattache à aucun des trois.
  const competitionTable = (lift) => Object.values(loadTables).find((t) => t.competition && latest[t.name]?.x.lift === lift);
  if (next) {
    for (const x of next.exercises) {
      const table = loadTables[x.canonical];
      const percentBase = x.lift !== "other" ? trainingMaxes[x.lift] ?? competitionTable(x.lift)?.e1rm : table?.e1rm;
      x.suggested = table && x.rpes.length ? x.rpes.map((rpe) => loadAt(table.e1rm, x.reps, rpe))
        : percentBase && x.percents?.length ? x.percents.map((pct) => roundTo((percentBase * pct) / 100, 2.5))
        : null;
      x.recordWithinReach = !x.done && recordWithinReach(best[x.canonical], x);
    }
  }

  // --- Badges
  const blockNames = [...new Set(current.map((s) => s.block))];
  const doneCount = sessions.filter(counts).length;
  const currentDone = current.filter(counts).length;
  const liftTonnage = (lift) => sessions.flatMap((s) => s.exercises).filter((x) => x.done && x.lift === lift).reduce((a, x) => a + x.tonnage, 0);

  const badges = [
    { id: "first", icon: "🔥", name: "Premier sang", desc: "Terminer ta première séance", progress: Math.min(doneCount, 1), goal: 1 },
    { id: "perfect", icon: "💎", name: "Perfectionniste", desc: "5 séances parfaites (tous les exercices faits)", progress: perfectSessions, goal: 5 },
    { id: "week", icon: "📅", name: "Semaine bouclée", desc: "Toutes les séances d'une semaine", progress: Math.min(fullWeeks.length, 1), goal: 1 },
    { id: "streak", icon: "⛓️", name: "Inarrêtable", desc: "8 séances enchaînées sans en sauter", progress: Math.min(bestStreak, 8), goal: 8 },
    { id: "record1", icon: "🏆", name: "Premier record", desc: "Battre ta meilleure perf sur un exercice", progress: Math.min(records.length, 1), goal: 1 },
    { id: "record10", icon: "🎖️", name: "Collectionneur", desc: "10 records battus", progress: Math.min(records.length, 10), goal: 10 },
    { id: "t10", icon: "🏗️", name: "10 tonnes", desc: "10 000 kg soulevés au total", progress: Math.min(tonnage, 10000), goal: 10000 },
    { id: "t100", icon: "🌋", name: "100 tonnes", desc: "100 000 kg soulevés au total", progress: Math.min(tonnage, 100000), goal: 100000 },
    { id: "squat", icon: "👑", name: "Roi du squat", desc: "30 tonnes soulevées en squat", progress: Math.min(liftTonnage("squat"), 30000), goal: 30000 },
    ...blockNames.map((name) => {
      const list = current.filter((s) => s.block === name);
      const isDeload = /deload/i.test(name);
      return {
        id: `block-${name}`,
        icon: isDeload ? "🧘" : "🏰",
        name: isDeload ? "Deload honoré" : `${name} conquis`,
        desc: isDeload ? "Faire toutes les séances de deload (oui, ça compte)" : `Toutes les séances de ${name}`,
        progress: list.filter(counts).length,
        goal: list.length,
      };
    }),
    { id: "all", icon: "🏆", name: "Programme terminé", desc: "Les " + current.length + " séances du programme", progress: currentDone, goal: current.length },
  ].map((b) => ({ ...b, unlocked: b.progress >= b.goal }));

  return {
    xp,
    ...levelFromXp(xp),
    tonnage,
    sessionsDone: currentDone,
    sessionsTotal: current.length,
    perfectSessions,
    fullWeeks: fullWeeks.length,
    streak,
    bestStreak,
    sessionsPerWeek,
    missedWeeks,
    thisWeek,
    body: computeBody(sessions, today),
    strength: computeStrength(current, athlete, { trainingMaxes, allSessions: sessions }),
    next,
    bosses,
    records,
    allTimeBests: Object.values(allTime).sort(
      (a, b) => b.competition - a.competition || LIFT_ORDER.indexOf(a.lift) - LIFT_ORDER.indexOf(b.lift) || a.name.localeCompare(b.name, "fr"),
    ),
    loadTables,
    tableRpes: TABLE_RPES,
    trainingMaxes,
    badges,
    journal: journal.reverse(),
    map: current.map(({ key, block, week, day, status, xp: sxp }) => ({ key, block, week, day, status, xp: sxp, isNext: key === next?.key })),
  };
}

// --- Salle des trophées : les compétitions passées (OpenPowerlifting) et la prochaine en ligne de mire.
const MEDALS = { 1: "🥇", 2: "🥈", 3: "🥉" };

// Calculée à chaque affichage : le compte à rebours ne doit pas rester figé dans l'instantané.
export function upcomingMeet(nextMeet, today = new Date()) {
  const date = nextMeet?.date ? new Date(`${nextMeet.date}T12:00:00`) : null;
  return date && date > today
    ? { name: nextMeet.name || "Prochaine compète", date: nextMeet.date, weeksLeft: Math.ceil((date - today) / (7 * 24 * 3600 * 1000)) }
    : null;
}

export function computeTrophies(meets, nextMeet, today = new Date()) {
  let bestTotal = 0;
  let bestDots = 0;
  let podium = false;
  const trophies = [...meets]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((m, i) => {
      const place = Number(m.place) || null;
      const tags = [];
      if (i === 0) tags.push("Première compète");
      if (place === 1) tags.push("Victoire");
      else if (place && place <= 3 && !podium) tags.push("Premier podium");
      if (m.total && m.total > bestTotal) {
        if (i > 0) tags.push("Meilleur total");
        bestTotal = m.total;
      }
      // Les Dots ramènent le total au poids de corps : un meilleur Dots peut venir d'une compète plus légère.
      if (m.dots && m.dots > bestDots) {
        if (i > 0) tags.push("Meilleur Dots");
        bestDots = m.dots;
      }
      if (m.attemptsTaken === 9 && m.attemptsMade === 9) tags.push("9/9 sans faute");
      if (place && place <= 3) podium = true;
      return { ...m, icon: MEDALS[place] ?? "🏟️", tags, best: false };
    });

  for (const t of trophies) t.best = Boolean(t.total) && t.total === bestTotal;

  return {
    next: upcomingMeet(nextMeet, today),
    meets: trophies.reverse(),
    wins: trophies.filter((t) => Number(t.place) === 1).length,
    podiums: trophies.filter((t) => Number(t.place) <= 3).length,
  };
}
