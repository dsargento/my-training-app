// Niveaux par partie du corps : chaque série rapporte de l'XP aux zones travaillées, selon leur rôle.
// Ces niveaux ne baissent jamais ; seule la « fraîcheur » (zone travaillée récemment) s'estompe avec le temps.

// Zones du mannequin, de face ou de dos ; les mots servent à reconnaître une zone dans un texte libre.
export const ZONES = [
  { id: "pectoraux", name: "Pectoraux", view: "face", words: /pector|chest|pec\b/ },
  { id: "epaules", name: "Épaules", view: "face", words: /épaule|epaule|deltoïd|deltoid|shoulder/ },
  { id: "biceps", name: "Biceps", view: "face", words: /biceps|curl biceps/ },
  { id: "abdominaux", name: "Abdominaux", view: "face", words: /abdo|gainage|core|oblique|plank|planche/ },
  { id: "quadriceps", name: "Quadriceps", view: "face", words: /quadri|quads?\b/ },
  { id: "adducteurs", name: "Adducteurs", view: "face", words: /adduct/ },
  { id: "trapezes", name: "Trapèzes", view: "dos", words: /trapè|trapez|haut du dos|upper back|rhomboïd|rhomboid/ },
  { id: "dorsaux", name: "Dorsaux", view: "dos", words: /dorsa|grand dorsal|lats?\b|latissimus/ },
  { id: "triceps", name: "Triceps", view: "dos", words: /triceps/ },
  { id: "lombaires", name: "Lombaires", view: "dos", words: /lombaire|lower back|érecteur|erector/ },
  { id: "fessiers", name: "Fessiers", view: "dos", words: /fessier|glute/ },
  { id: "ischios", name: "Ischio-jambiers", view: "dos", words: /ischio|hamstring/ },
  { id: "mollets", name: "Mollets", view: "dos", words: /mollet|calf|calves/ },
];
export const ZONE_IDS = ZONES.map((z) => z.id);

// Zone d'un muscle écrit librement ("deltoïdes antérieurs" → epaules), ou null.
export function zoneOf(muscle) {
  const text = String(muscle).toLowerCase();
  if (ZONE_IDS.includes(text)) return text;
  return ZONES.find((z) => z.words.test(text))?.id ?? null;
}

// Sans IA : zones déduites du mouvement et de quelques mots du nom de l'exercice (la principale en premier).
const BY_LIFT = {
  squat: ["quadriceps", "fessiers", "adducteurs"],
  bench: ["pectoraux", "triceps", "epaules"],
  deadlift: ["ischios", "fessiers", "lombaires", "dorsaux"],
};
const BY_NAME = [
  [/leg curl|hamstring|ischio/, ["ischios"]],
  [/leg ext/, ["quadriceps"]],
  [/leg press|presse|hack|split squat|bulgar|fente|lunge/, ["quadriceps", "fessiers"]],
  [/calf|mollet/, ["mollets"]],
  [/row|rowing|tirage|pulldown|pull-?up|traction|vertical pull/, ["dorsaux", "trapezes", "biceps"]],
  [/face pull|lateral|élévation/, ["epaules", "trapezes"]],
  [/overhead|militaire|ohp|shoulder press/, ["epaules", "triceps"]],
  [/tricep/, ["triceps"]],
  [/curl/, ["biceps"]],
  [/plank|planche|gainage|abs|abdo|bird ?dog/, ["abdominaux", "lombaires"]],
  [/lombaire|back ext|ghr|hyperext/, ["lombaires", "fessiers", "ischios"]],
];

export function musclesByKeywords(name, lift) {
  const n = String(name).toLowerCase();
  return BY_NAME.find(([words]) => words.test(n))?.[1] ?? BY_LIFT[lift] ?? [];
}

// XP par série selon le rôle de la zone dans l'exercice. Une zone qui ne fait que stabiliser n'en gagne pas :
// elle n'y subit pas de surcharge progressive (sa fréquence et sa force ne sont pas comptées non plus).
export const ROLE_XP = { principal: 10, secondaire: 5, stabilisation: 0 };
export const ROLES = Object.keys(ROLE_XP);

// Zones d'un exercice avec leur rôle. Accepte le format de l'IA ({ zone, role }) comme une simple liste
// de muscles (la première principale, les autres secondaires), et retombe sur les mots-clés sans classement.
export function musclesOf(x) {
  const list = x.muscles?.length ? x.muscles : musclesByKeywords(x.name, x.lift);
  const seen = new Set();
  return list
    .map((m, i) => (typeof m === "string" ? { zone: zoneOf(m), role: i === 0 ? "principal" : "secondaire" } : { zone: zoneOf(m.zone), role: m.role in ROLE_XP ? m.role : "secondaire" }))
    .filter((m) => m.zone && !seen.has(m.zone) && seen.add(m.zone));
}
const xpForLevel = (level) => 50 * (level - 1) * level;

// Titres par paliers : on monte, on ne régresse pas.
const TITLES = [[1, "Éveil"], [3, "Initié"], [5, "Aguerri"], [8, "Solide"], [12, "Forgé"], [16, "Colosse"], [20, "Légendaire"]];
const titleFor = (level) => TITLES.findLast(([from]) => level >= from)[1];

const DAY_MS = 24 * 3600 * 1000;
// Fraîcheur : pleine jusqu'à 2 jours après la séance, puis s'estompe jusqu'à 0 à 3 semaines.
const freshness = (days) => (days <= 2 ? 1 : Math.max(0, 1 - (days - 2) / 19));

// sessions : séances du jeu (exercices déjà enrichis de leur classement), today : "AAAA-MM-JJ".
export function computeBody(sessions, today) {
  const zones = Object.fromEntries(ZONES.map((z) => [z.id, { xp: 0, sets: 0, lastTrained: null, exercises: {} }]));

  for (const s of sessions) {
    for (const x of s.exercises) {
      if (!x.done) continue;
      const sets = x.loads?.length || x.sets || 0;
      for (const { zone: id, role } of musclesOf(x)) {
        if (!ROLE_XP[role]) continue;
        const zone = zones[id];
        zone.xp += sets * ROLE_XP[role];
        zone.sets += sets;
        if (s.date && (!zone.lastTrained || s.date > zone.lastTrained)) zone.lastTrained = s.date;
        const ex = (zone.exercises[x.canonical] ??= { name: x.canonical, emoji: x.emoji, sets: 0, xp: 0 });
        ex.sets += sets;
        ex.xp += sets * ROLE_XP[role];
      }
    }
  }

  return ZONES.map(({ id, name, view }) => {
    const { xp, sets, lastTrained, exercises } = zones[id];
    let level = 1;
    while (xp >= xpForLevel(level + 1)) level += 1;
    const days = lastTrained ? Math.round((Date.parse(today) - Date.parse(lastTrained)) / DAY_MS) : null;
    return {
      id, name, view, xp, sets, level,
      title: titleFor(level),
      current: xp - xpForLevel(level),
      needed: xpForLevel(level + 1) - xpForLevel(level),
      lastTrained,
      freshness: days == null ? 0 : freshness(days),
      exercises: Object.values(exercises).sort((a, b) => b.xp - a.xp).slice(0, 4),
    };
  });
}
