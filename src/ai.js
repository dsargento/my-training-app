// Couche IA : (1) comprendre les noms d'exercices du tableur, (2) jouer le coach.
// Sans clé API, l'appli tourne quand même avec un classement par mots-clés et sans coach.
import Anthropic from "@anthropic-ai/sdk";
import { musclesByKeywords, ROLES, ZONE_IDS } from "./body.js";

const MODEL = "claude-opus-5-5";

export const aiEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

let client;
const getClient = () => (client ??= new Anthropic());

// "fallbacks: default" relance la requête sur un autre modèle si Claude la refuse.
async function ask({ system, prompt, effort, schema, maxTokens }) {
  const response = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    output_config: { effort, ...(schema && { format: { type: "json_schema", schema } }) },
    messages: [{ role: "user", content: prompt }],
  });
  if (response.stop_reason === "refusal") throw new Error("Le modèle a refusé la requête.");
  if (response.stop_reason === "max_tokens") throw new Error("Réponse tronquée (max_tokens atteint).");
  return response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

// ---------- 1. Classement des exercices

const LIFTS = ["squat", "bench", "deadlift", "other"];
const EQUIPMENT = ["barre", "haltères", "machine", "câble", "poids du corps", "autre"];

const EXERCISE_SCHEMA = {
  type: "object",
  properties: {
    exercises: {
      type: "array",
      items: {
        type: "object",
        properties: {
          raw: { type: "string", description: "Nom exact tel qu'il apparaît dans le tableur" },
          canonical: { type: "string", description: "Nom canonique en français ; deux variantes identiques doivent avoir le même" },
          lift: { type: "string", enum: LIFTS },
          competition: { type: "boolean", description: "Vrai uniquement pour le mouvement de compétition lui-même" },
          muscles: {
            type: "array",
            items: {
              type: "object",
              properties: { zone: { type: "string", enum: ZONE_IDS }, role: { type: "string", enum: ROLES } },
              required: ["zone", "role"],
              additionalProperties: false,
            },
          },
          emoji: { type: "string" },
          equipment: { type: "string", enum: EQUIPMENT },
          reference: { type: "string", enum: ["squat", "bench", "deadlift", "none"] },
          ratio: { type: "number" },
        },
        required: ["raw", "canonical", "lift", "competition", "muscles", "emoji", "equipment", "reference", "ratio"],
        additionalProperties: false,
      },
    },
  },
  required: ["exercises"],
  additionalProperties: false,
};

const COMPETITION_NAMES = { squat: "Competition squat", bench: "Competition bench", deadlift: "Competition deadlift" };

export function classifyByKeywords(name) {
  const n = name.toLowerCase();
  const lift = /deadlift|\bdl\b|soulevé/.test(n) ? "deadlift"
    : /bench|couché/.test(n) ? "bench"
    : /squat/.test(n) ? "squat"
    : "other";
  const competition = lift !== "other" && /competition|compétition/.test(n);
  // Les notes entre parenthèses ("(% of E1RM)") ne changent pas l'exercice ; le mouvement de compétition
  // garde un seul nom (« Competition pause bench » est le bench de compétition, toujours marqué).
  const base = n.replace(/\s*\([^)]*\)/g, "").trim().replace(/\s+/g, " ");
  return {
    canonical: competition ? COMPETITION_NAMES[lift] : base.replace(/^./, (c) => c.toUpperCase()),
    lift,
    competition,
    muscles: musclesByKeywords(name, lift),
    emoji: { squat: "🦵", bench: "💪", deadlift: "🏗️", other: "🏋️" }[lift],
    // Sans IA, seules les variantes des trois mouvements se comparent, à peine moins lourdes que la version de compétition.
    equipment: lift === "other" ? "autre" : "barre",
    reference: lift === "other" ? "none" : lift,
    ratio: competition ? 1 : lift === "other" ? 0 : 0.85,
    source: "mots-clés",
  };
}

// Version du classement IA : à augmenter quand les consignes changent, pour que tout soit reclassé une fois.
export const CLASSIFIER_VERSION = 6;

// À (re)classer : un nom jamais vu, classé par mots-clés alors que l'IA est disponible, ou avec d'anciennes consignes.
export const needsClassification = (info) =>
  !info || (aiEnabled() && (info.source !== "ia" || info.version !== CLASSIFIER_VERSION));

// known : noms canoniques déjà attribués par l'IA, pour que les nouvelles écritures retombent sur les mêmes.
export async function classifyExercises(names, known = []) {
  if (!names.length) return {};
  const byKeywords = () => Object.fromEntries(names.map((n) => [n, classifyByKeywords(n)]));
  if (!aiEnabled()) return byKeywords();

  let text;
  try {
    text = await classifyWithAi(names, known);
  } catch (err) {
    // Une IA indisponible ne bloque pas la synchro : mots-clés pour cette fois, nouvel essai à la suivante.
    console.warn(`Classement IA impossible, mots-clés en attendant : ${err.message}`);
    return byKeywords();
  }

  // Le modèle ne répond souvent qu'une fois pour deux écritures à la casse près ("2ct pause bench" / "2ct Pause Bench") :
  // sa réponse vaut pour toutes les écritures identiques une fois normalisées.
  const key = (name) => name.toLowerCase().replace(/\s+/g, " ").trim();
  const result = {};
  for (const ex of JSON.parse(text).exercises) {
    for (const n of names) if (key(n) === key(ex.raw)) result[n] ??= { ...ex, raw: n, source: "ia", version: CLASSIFIER_VERSION };
  }
  // Tout nom oublié par le modèle retombe sur le classement par mots-clés.
  for (const n of names) result[n] ??= classifyByKeywords(n);
  return result;
}

function classifyWithAi(names, known) {
  const context = known.length
    ? `Noms canoniques déjà utilisés (reprends-les à l'identique pour un même exercice) :\n${known.map((n) => `- ${n}`).join("\n")}\n\n`
    : "";
  return ask({
    system:
      "Tu analyses le programme de powerlifting d'un athlète, saisi dans un tableur avec des noms d'exercices libres " +
      "(anglais, français, abréviations, variantes comme tempo 3-0-0, pause 2ct, myo-reps). " +
      "Pour chaque nom, donne un nom canonique en français : les écritures différentes d'un même exercice " +
      "(ex. « Competition bench » et « Competition Bench ») partagent le même nom canonique, " +
      "mais une variante (pause, tempo, high-bar) reste un exercice distinct de la version de compétition. " +
      "Exceptions : les notes entre parenthèses (« (% of E1RM) », « (seconds per side) ») ne changent pas l'exercice, " +
      "et « Competition pause bench » est le bench de compétition (toujours marqué en compète). " +
      "`lift` = le mouvement de compétition (squat, bench, deadlift) dont l'exercice est une variante directe : " +
      "le même mouvement à la barre, modifié par une pause, un tempo, une prise, des butées, la position de la barre " +
      "ou des pieds (pause bench, tempo squat, Larsen press, Spoto press, squat barre haute, SSB, deficit ou stiff-leg deadlift). " +
      "Les exercices d'assistance qui travaillent les mêmes muscles sans être ce mouvement sont `other` : développé militaire, " +
      "développé incliné, presse à cuisses, hack squat, squat bulgare, leg extension, rowing. " +
      "`competition` = vrai seulement pour la version de compétition exacte. " +
      "`muscles` = les zones travaillées avec leur rôle : `principal` pour le ou les moteurs du mouvement (1 ou 2), " +
      "`secondaire` pour celles qui l'assistent nettement, `stabilisation` pour celles qui maintiennent la posture " +
      "(ex. soulevé de terre : ischios et fessiers principaux, lombaires secondaires, dorsaux et trapèzes en stabilisation). " +
      "`emoji` = un emoji lié au sport ou au mouvement, jamais un drapeau ni un symbole sans rapport. " +
      "`equipment` = barre, haltères, machine, câble, poids du corps, ou autre si l'équipement n'est pas précisé " +
      "ou varie (« tirage au choix », « hack squat / pendulum squat »). " +
      "`reference` et `ratio` servent à comparer la force sur tous les exercices : `reference` = le mouvement de compétition " +
      "le plus proche par les muscles moteurs (squat, bench ou deadlift), ou none si l'exercice ne se mesure pas en charge " +
      "(poids du corps, gainage, durée) ; `ratio` = 1RM typique de l'exercice divisé par le 1RM du mouvement de référence, " +
      "chez un pratiquant entraîné et équilibré (1 pour le mouvement de compétition, environ 0,6 pour un développé militaire " +
      "rapporté au bench, environ 0,3 pour un curl biceps rapporté au bench ; 0 si reference vaut none).",
    prompt: `${context}Exercices à classer :\n${names.map((n) => `- ${n}`).join("\n")}`,
    effort: "low",
    schema: EXERCISE_SCHEMA,
    maxTokens: 16000,
  });
}

// ---------- 2. Coach

export async function coachReport(game) {
  const summary = {
    programme: game.programName,
    niveau: `${game.level} (${game.title})`,
    xp: game.xp,
    seances: `${game.sessionsDone}/${game.sessionsTotal}`,
    seancesParfaites: game.perfectSessions,
    enchainement: game.streak,
    tonnageTotalKg: Math.round(game.tonnage),
    recordsRecents: game.records.slice(-5).map((r) => ({ seance: r.session, exercice: r.canonical, charge: r.load, reps: r.reps, avant: r.previous, chargeMax: r.weight, recordReps: r.rep, plusFort: r.strength })),
    e1rmCompetition: game.bosses.map((b) => ({ mouvement: b.lift, meilleur: b.best, historique: b.history })),
    dernieresSeances: game.journal.slice(0, 4).map((s) => ({
      seance: s.key,
      bloc: s.block,
      statut: s.status,
      exercices: s.exercises.map((x) => ({
        nom: x.canonical,
        prevu: `${x.sets}x${x.repsText} @ ${x.intensityText}`,
        charges: x.loadText || "non fait",
        e1rm: x.e1rm,
      })),
    })),
    prochaineSeance: game.next && {
      seance: game.next.key,
      bloc: game.next.block,
      exercices: game.next.exercises.map((x) => ({
        nom: x.canonical,
        prevu: `${x.sets}x${x.repsText} @ ${x.intensityText}`,
        chargesSuggerees: x.suggested,
      })),
    },
    badgesProches: game.badges.filter((b) => !b.unlocked).sort((a, b) => b.progress / b.goal - a.progress / a.goal).slice(0, 3),
    zonesDuCorps: (game.body ?? []).map((z) => ({
      zone: z.name,
      niveau: z.level,
      titre: z.title,
      xpAvantNiveauSuivant: z.needed - z.current,
      derniereSeance: z.lastTrained,
    })),
  };

  return ask({
    system:
      "Tu es le coach d'une appli de suivi de musculation façon jeu de rôle, dont le but est d'ancrer une habitude " +
      "d'entraînement durable. L'athlète suit un programme de powerlifting en RPE (programme et bloc en cours dans les données). " +
      "Réponds en français, en tutoyant, avec un ton motivant et un peu épique mais concret. " +
      "Ton toujours positif, jamais culpabilisant : pas d'« alerte », pas de reproche pour une séance incomplète, un exercice " +
      "sauté ou une semaine plus légère. Avoir des points faibles et ne pas progresser à chaque séance est normal : " +
      "présente une zone peu travaillée comme un territoire à conquérir, une stagnation comme une étape. " +
      "Mets en avant la régularité, les records et les paliers (niveaux, succès, zones du corps) ; les 1RM et les charges " +
      "restent secondaires. Les charges sur machine ou câble dépendent de l'appareil : ne juge pas leur cohérence. " +
      "Structure : un titre court, 2-3 observations tirées des chiffres, puis la quête du jour pour la prochaine séance " +
      "avec un défi précis et atteignable. 180 mots maximum, Markdown simple. Les 1RM sont des estimations issues " +
      "des RPE prévus, pas des RPE réellement ressentis : dis-le si tu t'appuies dessus. N'invente aucune donnée absente.",
    prompt: `Données de l'athlète :\n${JSON.stringify(summary, null, 2)}`,
    effort: "medium",
    maxTokens: 16000,
  });
}
