const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const kg = (n) => (n >= 1000 ? `${(n / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} t` : `${Math.round(n)} kg`);
const num = (n) => String(n).replace(".", ",");
const LIFT_NAMES = { squat: "Squat", bench: "Développé couché", deadlift: "Soulevé de terre" };

// "140 kg × 5", ou juste le constat quand seul le 1RM estimé a progressé.
const recordText = (r) => (r.weight || r.rep ? `${num(r.load)} kg × ${num(r.reps)}` : "plus fort que jamais 💪");
const recordDetail = (r) => `${r.name} ${recordText(r)}${r.previous ? ` (avant ${num(r.previous)} kg)` : ""}${r.allTime ? " · record absolu" : ""}`;

function toast(message, isError = false) {
  const el = $("toast");
  el.textContent = message;
  el.className = isError ? "toast error" : "toast";
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 4000);
}

// Markdown minimal pour le texte du coach (échappé d'abord).
function markdown(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(.+?)\*/g, "<i>$1</i>");
  let html = "";
  let list = false;
  for (const line of text.split("\n")) {
    const item = line.match(/^\s*[-*]\s+(.*)/);
    if (item) {
      if (!list) html += "<ul>";
      list = true;
      html += `<li>${inline(item[1])}</li>`;
      continue;
    }
    if (list) html += "</ul>";
    list = false;
    const heading = line.match(/^#{1,4}\s+(.*)/);
    if (heading) html += `<h3>${inline(heading[1])}</h3>`;
    else if (line.trim()) html += `<p>${inline(line)}</p>`;
  }
  return html + (list ? "</ul>" : "");
}

function renderHero(g) {
  $("programName").textContent = g.programName;
  $("level").textContent = g.level;
  $("title").textContent = g.title;
  const pct = g.current / g.needed;
  $("xpfill").style.width = `${pct * 100}%`;
  $("xptext").textContent = `${g.xp} XP · encore ${g.needed - g.current} XP avant le niveau ${g.level + 1}`;
  const ring = $("ring");
  const c = 2 * Math.PI * 52;
  ring.style.strokeDasharray = c;
  ring.style.strokeDashoffset = c * (1 - pct);
}

function renderTiles(g) {
  const tiles = [
    [`${g.sessionsDone}/${g.sessionsTotal}`, "séances faites"],
    [kg(g.tonnage), "soulevés au total"],
    [`${g.streak} 🔥`, "séances enchaînées"],
    [`${g.perfectSessions} 💎`, "séances parfaites"],
  ];
  $("tiles").innerHTML = tiles.map(([v, l]) => `<div class="tile"><b>${v}</b><span>${l}</span></div>`).join("");
}

function renderNext(next) {
  if (!next) {
    $("next").innerHTML = `<p class="empty">Programme terminé. Légendaire. 🏆</p>`;
    return;
  }
  const rows = next.exercises
    .filter((x) => x.sets > 0 || x.done)
    .map((x) => {
      const sugg = x.suggested?.some(Boolean)
        ? `<b>${x.suggested.map((v) => v ?? "?").join(" · ")} kg</b><span class="muted">suggéré</span>`
        : `<span class="muted">—</span>`;
      const reach = x.recordWithinReach ? `<span class="reach" title="La charge suggérée bat ta meilleure perf">🎯 record possible</span>` : "";
      return `<div class="ex">
        <div class="ex-emoji">${esc(x.emoji)}</div>
        <div><div class="ex-name">${esc(x.name)}</div>
          <div class="ex-presc">${x.sets} × ${esc(x.repsText)} · ${esc(x.intensityText)}${x.rest ? ` · repos ${x.rest}s` : ""}</div></div>
        <div class="ex-sugg">${sugg}${reach}</div>
      </div>`;
    })
    .join("");
  $("next").innerHTML = `<p class="quest-meta">Semaine ${next.week} · Jour ${next.day} · ${esc(next.block)}</p>${rows}
    <p class="muted small">Remplis la colonne <b>Load</b> dans ton tableur, puis synchronise pour encaisser l'XP.</p>`;
}

function renderBosses(bosses) {
  $("bosses").innerHTML = bosses
    .map((b) => {
      const last = b.records.at(-1);
      const status = last
        ? `Dernier : <b>${recordText(last)}</b> · S${last.week} J${last.day}`
        : b.history.length ? "Ta première séance sert de référence : bats-la !" : "Pas encore affronté";
      const max = Math.max(...b.history.map((h) => h.e1rm), 1);
      const min = Math.min(...b.history.map((h) => h.e1rm)) * 0.9;
      const bars = b.history.length
        ? `<div class="spark">${b.history
            .map((h) => `<i class="${h.e1rm === b.best ? "best" : ""}" style="height:${((h.e1rm - min) / (max - min || 1)) * 85 + 15}%" title="${esc(h.program)} · Semaine ${h.week} : ${h.e1rm} kg"></i>`)
            .join("")}</div>`
        : `<div class="spark-empty">Pas encore affronté</div>`;
      return `<div class="boss">
        <div class="boss-head"><span class="boss-name">${LIFT_NAMES[b.lift]}</span>
          <span class="boss-val">${b.records.length} <small>record${b.records.length > 1 ? "s" : ""}</small> 🏆</span></div>
        <p class="boss-status">${status}</p>
        <div class="one-rm">
          <p class="boss-1rm">1RM estimé <b>${b.best ? `${num(b.best)} kg` : "?"}</b></p>
          ${bars}
        </div>
      </div>`;
    })
    .join("");
}

// Table reps × RPE de l'exercice choisi, calculée sur sa séance la plus récente.
let tablesData = null;

function renderTableSelect(g) {
  tablesData = g;
  const select = $("tableSelect");
  const previousChoice = select.value;
  const today = [...new Set((g.next?.exercises ?? []).map((x) => x.canonical))].filter((n) => g.loadTables[n]);
  const others = Object.keys(g.loadTables).filter((n) => !today.includes(n)).sort((a, b) => a.localeCompare(b, "fr"));
  const option = (n) => `<option value="${esc(n)}">${esc(g.loadTables[n].emoji)} ${esc(n)}</option>`;
  select.innerHTML =
    (today.length ? `<optgroup label="Prochaine séance">${today.map(option).join("")}</optgroup>` : "") +
    (others.length ? `<optgroup label="Autres exercices">${others.map(option).join("")}</optgroup>` : "");
  select.hidden = !today.length && !others.length;
  if (g.loadTables[previousChoice]) select.value = previousChoice;
  renderLoadTable();
}

function renderLoadTable() {
  const t = tablesData?.loadTables[$("tableSelect").value];
  if (!t) {
    $("loadTable").innerHTML = `<p class="empty">Remplis la colonne Load d'un exercice pour obtenir sa table de charges.</p>`;
    return;
  }
  const fmt = (n) => (n == null ? "–" : String(n).replace(".", ","));
  const rpes = tablesData.tableRpes;
  // Cases de la prescription de la prochaine séance pour cet exercice.
  const planned = new Set(
    (tablesData.next?.exercises ?? []).filter((x) => x.canonical === t.name).flatMap((x) => x.rpes.map((r) => `${x.reps}|${r}`)),
  );
  const src = t.source;
  $("loadTable").innerHTML = `
    <p class="table-source">D'après <b>S${src.week} J${src.day}</b> : ${esc(src.label)} ${src.sets} × ${esc(src.repsText)} à
      <b>${esc(src.loadText)} kg</b> (${esc(src.intensityText)}) → 1RM estimé <b>${fmt(t.e1rm)} kg</b></p>
    <div class="table-wrap"><table class="load-table">
      <thead><tr><th>Reps</th>${rpes.map((r) => `<th>@${fmt(r)}</th>`).join("")}</tr></thead>
      <tbody>${t.rows
        .map((row) => `<tr><th>${row.reps}</th>${row.loads
          .map((load, i) => `<td class="${planned.has(`${row.reps}|${rpes[i]}`) ? "hit" : ""}">${fmt(load)}</td>`)
          .join("")}</tr>`)
        .join("")}</tbody>
    </table></div>
    <p class="muted small">Charges en kg, arrondies à 2,5 kg. Surligné : la prescription de ta prochaine séance.
      Le tableau se met à jour à chaque nouvelle séance remplie pour cet exercice.</p>`;
}

$("tableSelect").addEventListener("change", renderLoadTable);

// Les 1RM estimés restent cachés tant qu'on ne les demande pas (choix mémorisé dans le navigateur).
function show1RM(visible) {
  $("bossCard").classList.toggle("show-1rm", visible);
  $("toggle1rm").textContent = visible ? "Masquer les 1RM" : "Voir les 1RM";
  $("toggle1rm").setAttribute("aria-pressed", visible);
  try {
    localStorage.setItem("show1rm", visible ? "1" : "");
  } catch {}
}
let initial1RM = false;
try {
  initial1RM = localStorage.getItem("show1rm") === "1";
} catch {}
show1RM(initial1RM);
$("toggle1rm").addEventListener("click", () => show1RM(!$("bossCard").classList.contains("show-1rm")));

function renderMap(map) {
  const weeks = [...new Set(map.map((s) => s.week))];
  $("map").innerHTML = weeks
    .map((w) => {
      const nodes = map.filter((s) => s.week === w);
      const deload = /deload/i.test(nodes[0].block);
      return `<div class="map-week"><small>${deload ? "Deload" : `S${w}`}</small>${nodes
        .map((s) => `<div class="node ${s.status} ${s.isNext ? "next" : ""} ${deload ? "deload" : ""}" title="${esc(s.block)} · Semaine ${s.week} · Jour ${s.day}${s.xp ? ` · +${s.xp} XP` : ""}">J${s.day}</div>`)
        .join("")}</div>`;
    })
    .join("");
  $("map").insertAdjacentHTML(
    "afterend",
    $("map").nextElementSibling?.classList.contains("legend")
      ? ""
      : `<div class="legend"><span><i style="background:var(--gold)"></i>Parfaite</span><span><i style="background:var(--green)"></i>Faite</span><span><i style="border:1px dashed var(--muted)"></i>Sautée</span><span><i style="border:2px solid var(--violet)"></i>Prochaine</span><span><i style="background:var(--panel-2);border:1px solid var(--line)"></i>À venir</span></div>`,
  );
}

function renderBadges(badges) {
  $("badges").innerHTML = badges
    .map((b) => `<div class="badge ${b.unlocked ? "unlocked" : "locked"}">
      <div class="badge-icon">${b.icon}</div>
      <div><div class="badge-name">${esc(b.name)}</div><div class="badge-desc">${esc(b.desc)}</div>
        ${b.unlocked ? "" : `<div class="badge-bar"><i style="width:${(b.progress / b.goal) * 100}%"></i></div>`}</div>
    </div>`)
    .join("");
}

// --- Corps : un mannequin de face et de dos. La couleur dit la force de la zone (paliers Dots), le halo sa fréquence
// d'entraînement récente ; sans échelle de force (zone non mesurée, ou poids de corps inconnu), la couleur suit le niveau d'XP.
// Formes dessinées sur une grille de 120 × 250 ; les parties sans zone (tête, mains…) restent neutres.
const FIGURES = {
  face: [
    ["", "circle", { cx: 60, cy: 22, r: 13 }],
    ["", "rect", { x: 54, y: 33, width: 12, height: 9, rx: 3 }],
    ["epaules", "ellipse", { cx: 36, cy: 52, rx: 11, ry: 9 }],
    ["epaules", "ellipse", { cx: 84, cy: 52, rx: 11, ry: 9 }],
    ["pectoraux", "rect", { x: 41, y: 45, width: 18, height: 21, rx: 7 }],
    ["pectoraux", "rect", { x: 61, y: 45, width: 18, height: 21, rx: 7 }],
    ["abdominaux", "rect", { x: 47, y: 69, width: 26, height: 38, rx: 7 }],
    ["biceps", "ellipse", { cx: 28, cy: 78, rx: 6.5, ry: 14 }],
    ["biceps", "ellipse", { cx: 92, cy: 78, rx: 6.5, ry: 14 }],
    ["", "ellipse", { cx: 24, cy: 108, rx: 5, ry: 14 }],
    ["", "ellipse", { cx: 96, cy: 108, rx: 5, ry: 14 }],
    ["", "circle", { cx: 22, cy: 127, r: 5 }],
    ["", "circle", { cx: 98, cy: 127, r: 5 }],
    ["", "rect", { x: 44, y: 108, width: 32, height: 15, rx: 6 }],
    ["quadriceps", "ellipse", { cx: 48, cy: 152, rx: 10, ry: 28 }],
    ["quadriceps", "ellipse", { cx: 72, cy: 152, rx: 10, ry: 28 }],
    ["adducteurs", "ellipse", { cx: 56.5, cy: 138, rx: 3.5, ry: 14 }],
    ["adducteurs", "ellipse", { cx: 63.5, cy: 138, rx: 3.5, ry: 14 }],
    ["", "ellipse", { cx: 48, cy: 206, rx: 7, ry: 22 }],
    ["", "ellipse", { cx: 72, cy: 206, rx: 7, ry: 22 }],
    ["", "ellipse", { cx: 47, cy: 233, rx: 8, ry: 4 }],
    ["", "ellipse", { cx: 73, cy: 233, rx: 8, ry: 4 }],
  ],
  dos: [
    ["", "circle", { cx: 60, cy: 22, r: 13 }],
    ["trapezes", "path", { d: "M46 36 L74 36 L84 50 L60 70 L36 50 Z" }],
    ["epaules", "ellipse", { cx: 35, cy: 54, rx: 10, ry: 9 }],
    ["epaules", "ellipse", { cx: 85, cy: 54, rx: 10, ry: 9 }],
    ["dorsaux", "path", { d: "M41 60 L58 72 L57 100 L46 95 Z" }],
    ["dorsaux", "path", { d: "M79 60 L62 72 L63 100 L74 95 Z" }],
    ["lombaires", "rect", { x: 49, y: 96, width: 22, height: 15, rx: 6 }],
    ["triceps", "ellipse", { cx: 28, cy: 78, rx: 6.5, ry: 14 }],
    ["triceps", "ellipse", { cx: 92, cy: 78, rx: 6.5, ry: 14 }],
    ["", "ellipse", { cx: 24, cy: 108, rx: 5, ry: 14 }],
    ["", "ellipse", { cx: 96, cy: 108, rx: 5, ry: 14 }],
    ["", "circle", { cx: 22, cy: 127, r: 5 }],
    ["", "circle", { cx: 98, cy: 127, r: 5 }],
    ["fessiers", "ellipse", { cx: 50, cy: 123, rx: 10.5, ry: 11 }],
    ["fessiers", "ellipse", { cx: 70, cy: 123, rx: 10.5, ry: 11 }],
    ["ischios", "ellipse", { cx: 49, cy: 160, rx: 9, ry: 24 }],
    ["ischios", "ellipse", { cx: 71, cy: 160, rx: 9, ry: 24 }],
    ["mollets", "ellipse", { cx: 49, cy: 204, rx: 7, ry: 17 }],
    ["mollets", "ellipse", { cx: 71, cy: 204, rx: 7, ry: 17 }],
    ["", "ellipse", { cx: 48, cy: 233, rx: 8, ry: 4 }],
    ["", "ellipse", { cx: 72, cy: 233, rx: 8, ry: 4 }],
  ],
};
const BODY_LEVEL_FULL = 16; // niveau où une zone est pleinement dorée, quand sa force n'est pas mesurée
let selectedZone = null;

// Intensité de la couleur d'une zone, de 0 (rien) à 1 (pleinement dorée). Pour la force, l'échelle part
// juste sous le palier Novice pour bien séparer les paliers qui comptent.
function forceFill(dots, strength) {
  const low = strength.tiers[1].dots - 50;
  const high = strength.tiers.at(-1).dots;
  return 0.12 + 0.88 * Math.min(Math.max((dots - low) / (high - low), 0), 1);
}

function zoneFill(zone, strength) {
  if (!zone.xp) return 0;
  const force = strength?.zones[zone.id];
  if (force) return forceFill(force.dots, strength);
  return 0.2 + 0.8 * Math.min(zone.level, BODY_LEVEL_FULL) / BODY_LEVEL_FULL;
}

function figureSvg(view, zones, strength) {
  const shapes = FIGURES[view]
    .map(([id, tag, attrs]) => {
      const zone = zones.find((z) => z.id === id);
      const attr = Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ");
      if (!zone) return `<${tag} class="body-neutral" ${attr}/>`;
      const glow = zone.freshness > 0 ? ` style="--glow:${zone.freshness.toFixed(2)}"` : "";
      const fill = zoneFill(zone, strength);
      const force = strength?.zones[zone.id];
      const unmeasured = strength && zone.xp && !force ? " unmeasured" : "";
      const label = force ? `${zone.name} · ${force.tier}` : `${zone.name} · niveau ${zone.level}`;
      return `<${tag} class="body-zone${unmeasured}${zone.freshness > 0 ? " fresh" : ""}${zone.id === selectedZone ? " selected" : ""}" data-zone="${zone.id}"
        fill-opacity="${fill.toFixed(2)}"${glow} ${attr}><title>${esc(label)}</title></${tag}>`;
    })
    .join("");
  return `<figure><svg viewBox="0 0 120 245" role="img" aria-label="Silhouette, vue de ${view === "face" ? "face" : "dos"}">${shapes}</svg>
    <figcaption class="muted small">${view === "face" ? "Face" : "Dos"}</figcaption></figure>`;
}

// D'où vient la charge retenue : le max de référence du tableur tant qu'aucune perf du programme ne le remplace.
const SOURCES = { référence: "max de référence du programme", compète: "en compète" };

function forceDetail(force) {
  if (!force) return `<p class="muted small">Force non mesurée : aucun exercice chargé du programme en cours ne la travaille encore.</p>`;
  const target = force.next && force.exercises.find((x) => x.nextKg);
  return `<div class="body-force"><span>💪 Force</span> <b>${esc(force.tier)}</b> <span class="muted small">${force.dots} Dots</span></div>
    ${force.next ? `<div class="badge-bar force-bar"><i style="width:${force.progress * 100}%"></i></div>` : ""}
    <p class="small">${force.exercises.map((x) => `${esc(x.emoji)} ${esc(x.name)} : <b>${num(Math.round(x.best * 10) / 10)} kg</b> <span class="muted">(${esc(x.tier)}${SOURCES[x.source] ? ` · ${SOURCES[x.source]}` : ""})</span>`).join("<br>")}</p>
    ${target ? `<p class="muted small">Prochain palier, ${esc(force.next)} : ${esc(target.name)} à ${num(target.nextKg)} kg.</p>` : ""}`;
}

function zoneDetail(z, strength) {
  if (!z.xp) {
    return `<div class="body-detail-name">${esc(z.name)}</div>
      <p class="muted">Territoire à conquérir : le premier exercice qui la travaille lui donnera ses premiers points.</p>`;
  }
  const last = z.lastTrained ? new Date(`${z.lastTrained}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long" }) : "";
  return `<div class="body-detail-name">${esc(z.name)} <span class="body-level">niv. ${z.level} · ${esc(z.title)}</span></div>
    <div class="badge-bar"><i style="width:${(z.current / z.needed) * 100}%"></i></div>
    <p class="muted small">${z.xp} XP · ${z.sets} séries · encore ${z.needed - z.current} XP avant le niveau ${z.level + 1}${last ? ` · dernière séance le ${last}` : ""}</p>
    ${strength ? forceDetail(strength.zones[z.id]) : `<p class="small">${z.exercises.map((x) => `${esc(x.emoji)} ${esc(x.name)}`).join(" · ")}</p>`}`;
}

// Légende des paliers : du plus discret au plus doré, comme sur le mannequin.
function strengthLegend(strength) {
  if (!strength) return "";
  return `<div class="force-legend" aria-label="Paliers de force">${strength.tiers
    .map((t) => `<span style="--fill:${forceFill(t.dots, strength).toFixed(2)}">${esc(t.name)}</span>`)
    .join("")}</div>`;
}

function renderBody(zones, strength) {
  $("bodyCard").hidden = !zones?.some((z) => z.xp);
  if ($("bodyCard").hidden) return;
  selectedZone ??= [...zones].sort((a, b) => b.freshness - a.freshness || b.level - a.level)[0].id;
  $("bodyFigures").innerHTML = figureSvg("face", zones, strength) + figureSvg("dos", zones, strength) + strengthLegend(strength);
  $("bodyDetail").innerHTML = zoneDetail(zones.find((z) => z.id === selectedZone), strength);
  const force = (z) => strength?.zones[z.id];
  $("bodyList").innerHTML = [...zones]
    .sort((a, b) => (force(b)?.dots ?? -1) - (force(a)?.dots ?? -1) || b.level - a.level || b.xp - a.xp)
    .map((z) => `<button class="body-chip${z.id === selectedZone ? " selected" : ""}" data-zone="${z.id}">
      <span>${esc(z.name)}</span><b>${force(z) ? esc(force(z).tier) : z.xp ? `niv. ${z.level}` : "–"}</b></button>`)
    .join("");
}

// Toucher une zone (sur le mannequin ou dans la liste) affiche son détail.
document.addEventListener("click", (event) => {
  const zone = event.target.closest?.("[data-zone]")?.dataset.zone;
  if (!zone || !previous?.body) return;
  selectedZone = zone;
  renderBody(previous.body, previous.strength);
});

const longDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
const placeText = (p) => (Number(p) === 1 ? "1er" : Number(p) ? `${p}e` : esc(p));

// Records de tous les temps : repliés et discrets, les records du programme restent la vedette.
function renderAllTime(bests) {
  if (!bests.length) return "";
  const month = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("fr-FR", { month: "short", year: "numeric" }) : "");
  return `<details class="alltime">
    <summary>Records de tous les temps</summary>
    <div class="alltime-list">${bests
      .map((b) => `<div class="alltime-row">
        <span>${esc(b.emoji)} ${esc(b.name)}</span>
        <span class="alltime-load">${num(b.load)} kg × ${num(b.reps)}</span>
        <span class="alltime-when">${esc(b.program)} · ${month(b.date)}</span>
      </div>`)
      .join("")}</div>
  </details>`;
}

function renderTrophies(t, allTimeBests) {
  $("trophyCard").hidden = !t.meets.length && !t.next && !allTimeBests.length;
  const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;
  $("trophySummary").textContent = t.meets.length
    ? [plural(t.meets.length, "compète"), t.wins && plural(t.wins, "victoire"), t.podiums > t.wins && plural(t.podiums, "podium")].filter(Boolean).join(" · ")
    : "";
  const next = t.next
    ? `<div class="trophy upcoming">
        <div class="trophy-icon">🎯</div>
        <div><div class="trophy-name">${esc(t.next.name)}</div>
          <div class="trophy-meta">${longDate(t.next.date)}</div>
          <div class="trophy-countdown">dans ${plural(t.next.weeksLeft, "semaine")}</div></div>
      </div>`
    : "";
  const meets = t.meets
    .map((m) => `<div class="trophy ${m.best ? "best" : ""}">
      <div class="trophy-icon">${m.icon}</div>
      <div><div class="trophy-name">${esc(m.name)}</div>
        <div class="trophy-meta">${placeText(m.place)} · ${longDate(m.date)}${m.town ? ` · ${esc(m.town)}` : ""}</div>
        ${m.total ? `<div class="trophy-total">${num(m.total)} <small>kg de total</small></div>` : ""}
        ${m.dots ? `<div class="trophy-dots">${num(Math.round(m.dots * 10) / 10)} Dots${m.bodyweight ? ` · ${num(m.bodyweight)} kg de corps` : ""}</div>` : ""}
        ${m.tags.length ? `<div class="trophy-tags">${m.tags.map((tag) => `<span class="pill">${esc(tag)}</span>`).join("")}</div>` : ""}</div>
    </div>`)
    .join("");
  $("trophies").innerHTML = next + meets;
  $("allTime").innerHTML = renderAllTime(allTimeBests);
}

// Le journal s'affiche par tranches : les plus récentes d'abord, le reste au clic sur « Voir plus ».
const JOURNAL_PAGE = 10;
let journalShown = JOURNAL_PAGE;

function renderJournal(journal, programName) {
  if (!journal.length) {
    $("journal").innerHTML = `<p class="empty">Aucune séance pour l'instant. La première quête t'attend.</p>`;
    return;
  }
  const remaining = journal.length - journalShown;
  const more = remaining > 0
    ? `<button type="button" id="journalMore" class="btn btn-small journal-more">Voir plus (${remaining} séance${remaining > 1 ? "s" : ""} restante${remaining > 1 ? "s" : ""})</button>`
    : "";
  $("journal").innerHTML = journal
    .slice(0, journalShown)
    .map((s) => {
      const date = s.date ? new Date(s.date).toLocaleDateString("fr-FR", { day: "numeric", month: "long" }) : "";
      const done = s.exercises
        .filter((x) => x.done)
        .map((x) => `${esc(x.name)} ${esc(x.loadText)}${x.record ? ` <span class="rec" title="Record${x.record.allTime ? " absolu" : " du programme"} : ${esc(recordText(x.record))}">🏆</span>` : ""}`)
        .join(" · ");
      return `<div class="log">
        <div class="log-head"><div><b>Semaine ${s.week} · Jour ${s.day}</b>${s.status === "perfect" ? `<span class="pill">💎 parfaite</span>` : ""}${s.records ? `<span class="pill">🏆 ${s.records} record${s.records > 1 ? "s" : ""}</span>` : ""}
          <span class="muted small"> ${s.program !== programName ? `${esc(s.program)} · ` : ""}${date} · ${kg(s.tonnage)}</span></div>
          <span class="log-xp">+${s.xp} XP</span></div>
        <div class="log-ex">${done}</div>
      </div>`;
    })
    .join("") + more;
  if (more) {
    $("journalMore").onclick = () => {
      journalShown += JOURNAL_PAGE;
      renderJournal(journal, programName);
    };
  }
}

let previous = null;

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json();
  if (res.status === 401) throw Object.assign(new Error(data.error), { needsLogin: true });
  if (!res.ok) throw new Error(data.error);
  return data;
}

// Synchro et coach sont réservés à l'athlète : on demande le mot de passe une fois, puis on réessaie.
function askPassword() {
  const dialog = $("login");
  $("loginError").textContent = "";
  $("password").value = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(false);
    $("loginForm").onsubmit = async (event) => {
      if (event.submitter?.value === "cancel") return;
      event.preventDefault();
      try {
        await api("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: $("password").value }) });
        resolve(true);
        dialog.close();
      } catch (err) {
        $("loginError").textContent = err.message;
      }
    };
  });
}

async function withLogin(action) {
  try {
    return await action();
  } catch (err) {
    if (!err.needsLogin || !(await askPassword())) throw err;
    return action();
  }
}

function render(g) {
  renderHero(g);
  renderTiles(g);
  renderNext(g.next);
  renderBosses(g.bosses);
  renderTableSelect(g);
  renderMap(g.map);
  renderTrophies(g.trophies, g.allTimeBests);
  renderBadges(g.badges);
  renderBody(g.body, g.strength);
  renderJournal(g.journal, g.programName);
  if (g.coach) {
    $("coach").classList.remove("muted");
    $("coach").innerHTML = markdown(g.coach.text);
  }
  $("coachBtn").hidden = !g.aiEnabled;
  // Un visiteur voit la page telle qu'à la dernière synchro ; le cadenas signale ce qui demande le mot de passe.
  const lock = g.authed ? "" : "🔒 ";
  // Avec la synchro automatique, le serveur relit le tableur tout seul : plus besoin du bouton.
  $("sync").hidden = Boolean(g.autoSyncMinutes);
  $("sync").textContent = `${lock || "⟳ "}Synchroniser`;
  $("coachBtn").textContent = `${lock}Demander un bilan`;
  const when = g.syncedAt && new Date(g.syncedAt).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  $("syncedAt").textContent = when ? `${g.autoSyncMinutes ? "Synchro auto" : "Synchro"} : ${when}` : "";
}

// Ce que ce navigateur a déjà vu : les nouveautés d'une synchro automatique sont annoncées à l'ouverture suivante.
const SEEN_KEY = "sport-quest:seen";
const seenOf = (g) => ({ xp: g.xp, level: g.level, records: g.records.map((r) => r.id), badges: g.badges.filter((b) => b.unlocked).map((b) => b.id) });

function readSeen() {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY));
  } catch {
    return null;
  }
}

function remember(g) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seenOf(g)));
  } catch {}
}

function announceChanges(g, seen, quiet = false) {
  const gained = g.xp - seen.xp;
  const newRecords = g.records.filter((r) => !seen.records.includes(r.id));
  const newBadges = g.badges.filter((b) => b.unlocked && !seen.badges.includes(b.id));
  if (g.level > seen.level) toast(`🎉 Niveau ${g.level} ! Tu es désormais ${g.title}.`);
  else if (newRecords.length) toast(`🏆 Nouveau record : ${newRecords.map(recordDetail).join(" · ")}`);
  else if (newBadges.length) toast(`🏅 Succès débloqué : ${newBadges.map((b) => b.name).join(", ")}`);
  else if (gained > 0) toast(`+${gained} XP`);
  else if (!quiet) toast("Synchronisé, rien de nouveau.");
}

async function load() {
  try {
    previous = await api("/api/game");
    render(previous);
    const seen = readSeen();
    if (seen) announceChanges(previous, seen, true);
    remember(previous);
  } catch (err) {
    toast(err.message, true);
  }
}

$("sync").addEventListener("click", async () => {
  $("sync").disabled = true;
  try {
    const g = await withLogin(() => api("/api/sync", { method: "POST" }));
    if (previous) announceChanges(g, seenOf(previous));
    render(g);
    remember(g);
    previous = g;
  } catch (err) {
    toast(err.message, true);
  } finally {
    $("sync").disabled = false;
  }
});

$("coachBtn").addEventListener("click", async () => {
  const btn = $("coachBtn");
  btn.disabled = true;
  btn.textContent = "Le coach réfléchit…";
  try {
    const data = await withLogin(() => api("/api/coach", { method: "POST" }));
    $("coach").classList.remove("muted");
    $("coach").innerHTML = markdown(data.text);
    previous.authed = true;
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = `${previous?.authed ? "" : "🔒 "}Demander un bilan`;
  }
});

load();
// Page restée ouverte (téléphone en poche à la salle) : on recharge en y revenant, pour voir la dernière synchro.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") load();
});
