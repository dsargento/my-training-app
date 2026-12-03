// Lit la grille du programme : un onglet = un bloc, une ligne "Exercise" = un jour,
// et chaque groupe de colonnes Sets/Reps/Intensity/Load(/Rest) = une semaine.
import * as XLSX from "xlsx";

const COLUMN_NAMES = ["sets", "reps", "intensity", "load", "rest"];

const clean = (v) => String(v ?? "").trim();

// "RPE 6.5/.7.5/8.5" -> [6.5, 7.5, 8.5]
export function numberList(text) {
  return clean(text)
    .replace(/,/g, ".")
    .split("/")
    .map((part) => parseFloat(part.replace(/[^\d.]/g, "").replace(/^\.+/, "")))
    .filter((n) => Number.isFinite(n));
}

// Charges réellement soulevées : une barre ratée ("147 fail") ou une durée ("8s") n'en est pas une.
const loadList = (text) => numberList(clean(text).split("/").filter((part) => !/fail|miss|raté|échec|\d\s*s$/i.test(part.trim())).join("/"));

// Exercice sauté volontairement : la case Load est remplie pour que la séance soit complète, sans charge.
const SKIPPED = /^(x|skip|skipped|sauté|-|—)$/i;

// Étale une liste de valeurs sur le nombre de séries (une seule valeur = toutes les séries).
function perSet(values, sets) {
  if (!values.length || !sets) return [];
  return Array.from({ length: sets }, (_, i) => values[Math.min(i, values.length - 1)]);
}

function parseEntry(raw) {
  const sets = parseInt(raw.sets, 10) || 0;
  const skipped = SKIPPED.test(clean(raw.load));
  const firstReps = parseFloat(clean(raw.reps)); // "5(8)" -> 5, "15/4" (myo-reps) -> 15
  const reps = Number.isFinite(firstReps) ? firstReps : 0;
  const lifted = skipped ? [] : loadList(raw.load);
  // Une série ratée n'est pas complétée par la charge précédente : "140/145/147 fail" = deux séries soulevées.
  const failed = /fail|miss|raté|échec/i.test(clean(raw.load));
  const loads = failed ? lifted.slice(0, sets || lifted.length) : perSet(lifted, sets || lifted.length);
  // Les pourcentages ("67%") ne sont pas des RPE ; un RPE est entre 1 et 10.
  const rpes = /%/.test(raw.intensity) ? [] : perSet(numberList(raw.intensity).filter((n) => n <= 10), sets);
  // Pourcentage du 1RM ("67%", "65/70/75%") ; une baisse relative ("-5% Load Drop") n'en est pas un.
  const isPercent = /%/.test(raw.intensity) && !/-\s*\d|drop|baisse/i.test(raw.intensity);
  // Seuls les nombres devant un "%" comptent : "70% (of E1RM)" ne doit pas lire le 1 de E1RM.
  const percentText = clean(raw.intensity).split("%").slice(0, -1).join("/");
  const percents = isPercent ? perSet(numberList(percentText).filter((n) => n >= 30 && n <= 105), sets) : [];
  return {
    sets,
    reps,
    repsText: clean(raw.reps),
    intensityText: clean(raw.intensity),
    loadText: clean(raw.load),
    rest: parseInt(raw.rest, 10) || null,
    loads,
    rpes,
    percents,
    done: clean(raw.load) !== "" && !skipped,
    skipped,
    tonnage: loads.reduce((sum, load) => sum + load * reps, 0),
  };
}

export function parseWorkbook(workbook) {
  const entries = [];
  let lastWeek = 0;

  workbook.SheetNames.forEach((block, blockIndex) => {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[block], {
      header: 1,
      raw: false, // texte affiché : "12/3" plutôt que la date que Sheets a cru y voir
      defval: "",
      blankrows: false,
    });

    const weekRow = rows.find((row) => row.some((c) => /week\s*\d+/i.test(c))) ?? [];
    const weekNumbers = weekRow
      .map((c) => clean(c).match(/week\s*(\d+)/i))
      .filter(Boolean)
      .map((m) => Number(m[1]));

    let groups = null;
    let day = 0;
    let order = 0;

    for (const row of rows) {
      const first = clean(row[0]);

      if (first.toLowerCase() === "exercise") {
        const starts = row.flatMap((c, i) => (clean(c).toLowerCase() === "sets" ? [i] : []));
        groups = starts.map((start, g) => {
          const end = starts[g + 1] ?? row.length;
          const columns = {};
          for (let i = start; i < end; i++) {
            const name = clean(row[i]).toLowerCase();
            if (COLUMN_NAMES.includes(name)) columns[name] = i;
          }
          // Certains modèles décalent l'en-tête : "Load" contient l'intensité, la charge est dans la colonne sans titre d'après.
          if (columns.intensity == null && columns.load != null && clean(row[columns.load + 1]) === "") {
            columns.intensity = columns.load;
            columns.load += 1;
          }
          return columns;
        });
        day += 1;
        order = 0;
        continue;
      }

      if (!groups || !first || /^day\s*\d+/i.test(first) || /week\s*\d+/i.test(first)) continue;

      const raws = groups.map((columns) => Object.fromEntries(COLUMN_NAMES.map((n) => [n, columns[n] != null ? row[columns[n]] : ""])));
      // Ligne sans aucune valeur : un intitulé ("5 Days from Competition"), pas un exercice.
      if (raws.every((raw) => Object.values(raw).every((v) => clean(v) === ""))) continue;

      order += 1;
      raws.forEach((raw, g) => {
        // Onglet sans "Week N" (ex. semaine d'affûtage) : il prend la suite des semaines précédentes.
        const week = weekNumbers[g] ?? lastWeek + g + 1;
        entries.push({
          block,
          blockIndex,
          week,
          day,
          order,
          session: `S${week}-J${day}`,
          name: first,
          ...parseEntry(raw),
        });
      });
    }
    lastWeek = Math.max(lastWeek, ...entries.map((e) => e.week));
  });

  return entries;
}

// Maxes de référence (facultatif) : un onglet avec une ligne d'en-tête "Lift" … "Max…", puis un mouvement et sa charge par ligne.
// Les nombres sont pris tels quels, dans l'unité du tableur.
export function parseTrainingMaxes(workbook) {
  for (const name of workbook.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: false, defval: "", blankrows: false });
    const header = rows.findIndex((row) => row.some((c) => clean(c).toLowerCase() === "lift") && row.some((c) => /max/i.test(clean(c))));
    if (header < 0) continue;
    const liftColumn = rows[header].findIndex((c) => clean(c).toLowerCase() === "lift");
    const maxColumn = rows[header].findIndex((c) => /max/i.test(clean(c)));
    return rows
      .slice(header + 1)
      .map((row) => ({ name: clean(row[liftColumn]), max: numberList(row[maxColumn])[0] }))
      .filter((m) => m.name && m.max > 0);
  }
  return [];
}

// La dernière séance commencée n'est prise en compte (datée, notée) qu'une fois chaque exercice prévu rempli, charge ou
// « x » s'il est sauté : on peut la noter au fur et à mesure. Dès qu'une séance suivante est commencée, elle compte telle
// quelle, incomplète ou sautée.
export function completeSessionsOnly(entries) {
  const order = (e) => e.week * 100 + e.day;
  const filled = (e) => e.done || e.skipped;
  const started = entries.filter(filled);
  if (!started.length) return entries;
  const last = Math.max(...started.map(order));
  const lastSession = started.find((e) => order(e) === last).session;
  const unfinished = entries.some((e) => e.session === lastSession && e.sets > 0 && !filled(e));
  if (!unfinished) return entries;
  return entries.map((e) => (e.session === lastSession && filled(e) ? { ...e, done: false, skipped: false, loads: [], tonnage: 0, pending: true } : e));
}
