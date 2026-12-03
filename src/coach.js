import { musclesByKeywords, zoneOf } from "./body.js";

// Coach sans IA : un bilan rédigé à partir des chiffres du jeu, recalculé à chaque synchro.
// Priorité à la régularité, aux records et aux paliers ; les 1RM estimés restent au second plan.

const num = (n) => String(Math.round(n * 10) / 10).replace(".", ",");
const kg = (n) => (n >= 1000 ? `${num(n / 1000)} t` : `${Math.round(n)} kg`);
const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;
const sessionName = (s) => `S${s.week} J${s.day}`;
const daysBetween = (from, to) => Math.round((new Date(`${to}T12:00:00`) - new Date(`${from}T12:00:00`)) / 86400000);

function recordLine(x) {
  const r = x.record;
  const what = r.weight || r.rep ? `${num(r.load)} kg × ${num(r.reps)}` : "plus fort que jamais";
  return `${x.emoji} **${x.canonical}** : ${what}${r.previous ? ` (avant ${num(r.previous)} kg)` : ""}${r.allTime ? ", record absolu" : ""}`;
}

function headline(game, last, gap) {
  if (gap != null && gap >= 10) return "Le retour du guerrier";
  if (last.records) return "Les records tombent";
  if (game.streak >= 8 && game.streak === game.bestStreak) return "Série record en cours";
  if (last.status === "perfect") return "Séance parfaite";
  return "La quête continue";
}

export function staticCoach(game, today = new Date().toISOString().slice(0, 10)) {
  const last = game.journal[0];
  if (!last) {
    return "### Le voyage commence\n\nAucune séance faite pour l'instant. Remplis les charges de ta première séance dans le tableur, synchronise, et le coach prendra le relais.";
  }

  const gap = last.date ? daysBetween(last.date, today) : null;
  const lines = [`### ${headline(game, last, gap)}`, ""];

  // --- Dernière séance
  const done = last.exercises.filter((x) => x.done);
  const status = last.status === "perfect" ? "parfaite 💎" : `${done.length}/${last.exercises.filter((x) => x.sets > 0).length} exercices`;
  lines.push(`**Dernière séance (${sessionName(last)})** : ${status}, ${kg(last.tonnage)} soulevés, +${last.xp} XP.`);
  const records = done.filter((x) => x.record);
  if (records.length) {
    lines.push(`${plural(records.length, "record")} sur cette séance :`);
    for (const x of records) lines.push(`- ${recordLine(x)}`);
  }
  lines.push("");

  // --- Régularité et paliers
  const notes = [];
  if (gap != null && gap >= 10) notes.push(`Ça fait ${gap} jours depuis la dernière séance : reprends sans forcer, l'important est de revenir.`);
  if (game.streak >= 3) {
    notes.push(game.streak === game.bestStreak
      ? `${game.streak} séances enchaînées sans en sauter, ta meilleure série 🔥`
      : `${game.streak} séances enchaînées (record : ${game.bestStreak}) 🔥`);
  }
  // Seule la dernière semaine jugée intéresse : les plus anciennes sont déjà digérées.
  const miss = game.missedWeeks?.at(-1);
  if (miss && daysBetween(miss.week, today) < 14) {
    notes.push(`Semaine dernière : ${miss.done}/${game.sessionsPerWeek} séances, la série repart de zéro. Cette semaine, vise les ${game.sessionsPerWeek}.`);
  }
  notes.push(`${game.sessionsDone}/${game.sessionsTotal} séances du programme faites.`);
  // XP moyen des dernières séances pour estimer le prochain niveau.
  const recent = game.journal.slice(0, 5);
  const avgXp = recent.reduce((sum, s) => sum + s.xp, 0) / recent.length;
  const toLevel = game.needed - game.current;
  notes.push(`Niveau ${game.level + 1} dans ${toLevel} XP${avgXp > 0 ? `, environ ${plural(Math.ceil(toLevel / avgXp), "séance")}` : ""}.`);
  const badge = game.badges
    .filter((b) => !b.unlocked && b.progress > 0)
    .sort((a, b) => b.progress / b.goal - a.progress / a.goal)[0];
  if (badge) notes.push(`Succès le plus proche : ${badge.icon} **${badge.name}** (${Math.round((badge.progress / badge.goal) * 100)} %).`);
  const meet = game.trophies?.next;
  if (meet) notes.push(`🏟️ ${meet.name} dans ${plural(meet.weeksLeft, "semaine")}.`);
  for (const n of notes) lines.push(`- ${n}`);
  lines.push("");

  // --- Quête de la prochaine séance
  const next = game.next;
  if (!next) {
    lines.push("**Programme terminé** 🏆 Toutes les séances sont faites. Savoure, puis passe au suivant.");
    return lines.join("\n");
  }
  const planned = next.exercises.filter((x) => x.sets > 0);
  lines.push(`**Quête du jour (${sessionName(next)}, ${next.block})**`);
  const challenges = planned.filter((x) => x.recordWithinReach);
  for (const x of challenges) {
    lines.push(`- 🎯 ${x.emoji} **${x.canonical}** à ${num(Math.max(...x.suggested.filter(Boolean)))} kg : record à la clé.`);
  }
  // La zone la moins avancée que la séance va travailler : une occasion, pas un reproche.
  const zones = new Set(planned.flatMap((x) => (x.muscles?.length ? x.muscles : musclesByKeywords(x.name, x.lift)).map(zoneOf)));
  const zone = (game.body ?? []).filter((z) => zones.has(z.id)).sort((a, b) => a.xp - b.xp)[0];
  if (zone) {
    lines.push(zone.xp
      ? `- 🧍 Tes ${zone.name.toLowerCase()} (niv. ${zone.level}) en profitent : encore ${zone.needed - zone.current} XP avant le niveau ${zone.level + 1}.`
      : `- 🧍 Premiers points pour tes ${zone.name.toLowerCase()} : un nouveau territoire sur le mannequin.`);
  }
  const weekLeft = game.map.filter((s) => s.week === next.week && s.status === "todo");
  if (weekLeft.length === 1) lines.push(`- 📅 Dernière séance de la semaine ${next.week} : boucle-la pour +150 XP.`);
  lines.push(`- 💎 ${planned.length > 1 ? `Fais les ${planned.length} exercices` : "Fais l'exercice prévu"} pour une séance parfaite (+50 XP).`);
  return lines.join("\n");
}
