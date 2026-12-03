// Notifications push via ntfy (https://ntfy.sh ou un serveur ntfy à soi) : NTFY_URL = adresse complète du sujet.
// Facultatif : sans NTFY_URL, rien n'est envoyé.

export const notifyEnabled = () => Boolean(process.env.NTFY_URL);

const num = (n) => String(n).replace(".", ",");
const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;

// Titre et options en paramètres d'URL (les en-têtes HTTP n'acceptent pas les accents ni les emojis).
async function send({ title, message, tags = [], priority }) {
  const url = new URL(process.env.NTFY_URL);
  url.searchParams.set("title", title);
  if (tags.length) url.searchParams.set("tags", tags.join(","));
  if (priority) url.searchParams.set("priority", priority);
  if (process.env.NTFY_CLICK_URL) url.searchParams.set("click", process.env.NTFY_CLICK_URL);
  const headers = process.env.NTFY_TOKEN ? { Authorization: `Bearer ${process.env.NTFY_TOKEN}` } : {};
  const response = await fetch(url, { method: "POST", body: message, headers });
  if (!response.ok) throw new Error(`ntfy a répondu ${response.status}`);
}

const recordLine = (r) =>
  `${r.emoji} ${r.name} : ${r.weight || r.rep ? `${num(r.load)} kg × ${num(r.reps)}` : "plus fort que jamais"}${r.previous ? ` (avant ${num(r.previous)} kg)` : ""}`;

// Ce que la synchro vient de faire gagner : un seul message, titré par la plus belle nouvelle.
export async function notifyProgress(before, game) {
  if (!before) return; // premier lancement : tout serait « nouveau »
  const records = game.records.filter((r) => !before.records.some((p) => p.id === r.id));
  const badges = game.badges.filter((b) => b.unlocked && !before.badges.find((p) => p.id === b.id)?.unlocked);
  const levelUp = game.level > before.level;
  if (!records.length && !badges.length && !levelUp) return;

  const lines = [];
  if (levelUp) lines.push(`🎉 Niveau ${game.level} : ${game.title}`);
  for (const r of records) lines.push(recordLine(r));
  for (const b of badges) lines.push(`${b.icon} Succès : ${b.name}`);
  const title = levelUp ? "Niveau supérieur !" : records.length > 1 ? `${records.length} nouveaux records` : records.length ? "Nouveau record" : "Succès débloqué";
  await send({ title, message: lines.join("\n"), tags: [levelUp ? "tada" : records.length ? "trophy" : "medal"] });
}

// Rappel quand il ne reste plus de marge : autant de séances à faire que de jours dans la semaine.
// Une seule fois par semaine (renvoie la semaine rappelée, à garder jusqu'à la synchro suivante).
export async function remindWeek(game, today, remindedWeek, hour = new Date().getHours()) {
  if (hour < 8 || hour >= 21) return remindedWeek; // pas de notification la nuit
  const { week, done, judged } = game.thisWeek ?? {};
  const missing = game.sessionsPerWeek - done;
  if (!judged || missing <= 0 || remindedWeek === week) return remindedWeek;
  const daysLeft = 7 - ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7); // lundi : 7, dimanche : 1
  if (missing < daysLeft) return remindedWeek;
  const message = missing > daysLeft
    ? `Il manque ${plural(missing, "séance")} cette semaine, il ne reste que ${plural(daysLeft, "jour")}. La série repartira de zéro, mais chaque séance compte quand même.`
    : `Il manque ${plural(missing, "séance")} et il reste ${plural(daysLeft, "jour")} : une séance par jour pour boucler la semaine 💪`;
  await send({ title: "Semaine à boucler", message, tags: ["calendar"] });
  return week;
}
