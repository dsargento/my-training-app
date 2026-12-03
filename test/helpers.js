// Fabrique de tableurs en mémoire, au format attendu par le parser.
import * as XLSX from "xlsx";
import { parseWorkbook } from "../src/parser.js";
import { classifyByKeywords } from "../src/ai.js";

const COLUMNS = ["Sets", "Reps", "Intensity", "Load", "Rest"];

// weeks[w][d] = liste d'exercices [nom, séries, reps, intensité, charge] du jour d de la semaine w+1.
export function blockSheet(weeks) {
  const rows = [["", ...weeks.flatMap((_, w) => [`Week ${w + 1}`, "", "", "", ""])]];
  weeks[0].forEach((day, d) => {
    rows.push([`Day ${d + 1}`]);
    rows.push(["Exercise", ...weeks.flatMap(() => COLUMNS)]);
    day.forEach(([name], i) => {
      rows.push([name, ...weeks.flatMap((week) => {
        const [, sets, reps, intensity, load = ""] = week[d][i];
        return [sets, reps, intensity, load, 120];
      })]);
    });
  });
  return XLSX.utils.aoa_to_sheet(rows);
}

export function workbook(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, sheet] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, Array.isArray(sheet) ? XLSX.utils.aoa_to_sheet(sheet) : sheet, name);
  }
  return wb;
}

// Entrées parsées d'un bloc, et le classement par mots-clés de leurs exercices (comme sans clé API).
export function program(weeks) {
  const entries = parseWorkbook(workbook({ Bloc: blockSheet(weeks) }));
  const info = Object.fromEntries([...new Set(entries.map((e) => e.name))].map((n) => [n, classifyByKeywords(n)]));
  return { entries, info };
}
