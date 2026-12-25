// Interface. State lives in memory and in this browser's local/session storage only.
(function () {
  "use strict";
  const G = globalThis.GUIDE, D = G.data, E = globalThis.Engine;
  const { QUESTIONS, BY_KEY, ROLES } = E;
  const { t } = globalThis.I18N;
  const $ = (sel) => document.querySelector(sel);
  const main = $("#main");
  const STORE = "bpg.run", THEME_STORE = "bpg.theme", LANG_STORE = "bpg.lang";
  const HANDOFF = "bpgLanguageHandoff";
  const MOOD_KEYS = ["mood", "interest"];
  const FULL = Object.values(QUESTIONS).filter((q) => q.stage < 5).map((q) => q.id);
  const STAGE5 = Object.values(QUESTIONS).filter((q) => q.stage === 5).map((q) => q.id);
  const THEMES = [
    ["daybreak", "themeNameDaybreak", "themeAboutDaybreak"],
    ["night-flight", "themeNameNightFlight", "themeAboutNightFlight"],
    ["signal", "themeNameSignal", "themeAboutSignal"],
    ["blueprint", "themeNameBlueprint", "themeAboutBlueprint"],
    ["petal", "themeNamePetal", "themeAboutPetal"],
  ];
  const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const LEGACY_ROLES = { Goal: 0, Action: 1, "Follow-through": 2, "Цель": 0, "Действие": 1, "Удержание": 2 };

  // ---------- storage ----------

  // Chrome sometimes loses localStorage on the first reload of a page opened from a
  // file, so each value also has a copy in sessionStorage, which ends with the tab.
  const STORES = ["localStorage", "sessionStorage"];
  const each = (fn) => STORES.forEach((name) => { try { fn(window[name]); } catch (e) { /* storage blocked: works in memory */ } });
  const keep = (key, value) => each((s) => s.setItem(key, value));
  const forget = (key) => each((s) => s.removeItem(key));
  function recall(key) {
    let found = null;
    each((s) => { if (found === null) found = s.getItem(key); });
    return found;
  }

  // ---------- state and one-time language handoff ----------

  const fresh = () => ({
    mode: null, answers: {}, visited: {}, cleared: {}, rememberMood: false, upgraded: false, swaps: {}, last: "",
    tasks: [], review: {}, madeOn: "",
    plan: { result: "", why: "", drop: "", ifCue: "", ifThen: "", obText: "", obThen: "", skips: "", comeBack: "",
      day: "", reportTo: "", date: "", sceneDo: "", sceneBlock: "", sceneCope: "" },
  });
  // Remove the handoff before doing anything else. It is never retained in history.
  const handoff = history.state && history.state[HANDOFF];
  if (handoff) history.replaceState(null, "", location.href);
  let state = load(handoff && handoff.state);
  let editing = handoff ? handoff.editing || null : null; // where to return after editing one answer
  let aiReply = handoff ? handoff.aiReply || null : null; // parsed pasted reply; never persistently stored
  let aiReplyRaw = handoff ? handoff.aiReplyRaw || "" : "";
  let restoredScroll = handoff && Number.isFinite(handoff.scrollY) ? handoff.scrollY : null;

  function normalizeSwaps(swaps) {
    const out = {};
    Object.entries(swaps || {}).forEach(([key, id]) => {
      const index = /^\d+$/.test(key) ? Number(key) : LEGACY_ROLES[key];
      if (index >= 0 && index < ROLES.length && D.slots[ROLES[index]].includes(id)) out[index] = id;
    });
    return out;
  }
  function load(supplied) {
    const base = fresh();
    try {
      const saved = supplied || JSON.parse(recall(STORE));
      if (saved && typeof saved === "object") {
        const merged = { ...base, ...saved, plan: { ...base.plan, ...saved.plan } };
        // Drop answers that are no longer valid options.
        Object.entries(merged.answers).forEach(([k, v]) => {
          const q = BY_KEY[k];
          if (!q || (q.options && !q.options.some((o) => o.value === v))) delete merged.answers[k];
        });
        merged.swaps = normalizeSwaps(merged.swaps);
        const oldDays = { "Понедельник": "Monday", "Вторник": "Tuesday", "Среда": "Wednesday", "Четверг": "Thursday", "Пятница": "Friday", "Суббота": "Saturday", "Воскресенье": "Sunday" };
        merged.plan.day = oldDays[merged.plan.day] || merged.plan.day;
        return merged;
      }
    } catch (e) { /* storage blocked or damaged: start clean */ }
    return base;
  }
  function save() {
    const copy = structuredClone(state);
    if (!copy.rememberMood) MOOD_KEYS.forEach((k) => { delete copy.answers[k]; });
    keep(STORE, JSON.stringify(copy));
  }
  const sequence = () => (state.mode === "express" ? D.express : FULL);
  // The short version never asks for the goal itself or for time, and the plan needs both.
  const planSequence = () => (state.mode === "express" ? ["2.1", "1.4", ...STAGE5] : STAGE5);
  const isText = (q) => q.type === "text";
  const answered = (id) => state.answers[QUESTIONS[id].key] !== undefined;

  // The answers that count in this version. A low mood or lost interest always counts.
  function active() {
    if (state.mode !== "express") return { ...state.answers };
    const keys = [...D.express.map((id) => QUESTIONS[id].key), ...MOOD_KEYS, "time", "goal_text"];
    return Object.fromEntries(Object.entries(state.answers).filter(([k]) => keys.includes(k)));
  }
  const route = () => E.route(active());
  const limit = () => E.taskLimit(active());

  // Unanswered required questions. Mood answers that were deliberately not stored
  // do not count as missing once the route check has been passed.
  function missing(ids) {
    return ids.filter((id) => {
      const q = QUESTIONS[id];
      return !isText(q) && !answered(id) && !(MOOD_KEYS.includes(q.key) && state.cleared[state.mode]);
    });
  }
  const stageOneIds = () => sequence().filter((id) => QUESTIONS[id].stage === 1);

  // Returns "ok", "recovery", or the id of a question that must be answered first.
  function gate(needAll) {
    const gap = missing(stageOneIds())[0];
    if (gap) return gap;
    if (route() === "recovery") { state.cleared = {}; save(); return "recovery"; }
    if (!state.cleared[state.mode]) { state.cleared[state.mode] = true; save(); }
    return needAll ? missing(sequence())[0] || "ok" : "ok";
  }

  function selection() {
    const result = E.select(active());
    result.methods = result.methods.map((m, index) => {
      const own = state.swaps[index];
      return own && own !== m.id && !result.excluded[own]
        ? { role: m.role, id: own, via: "choice", replaced: m, points: result.points[own] || 0, because: [], tied: [] } : m;
    });
    return result;
  }

  // ---------- small helpers ----------

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v === null || v === undefined || v === false) return;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "html") el.innerHTML = v; // only for markup shipped with the guide
      else if (k === "value" || k === "checked" || k === "disabled") el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    });
    kids.flat(Infinity).forEach((kid) => { if (kid !== null && kid !== undefined && kid !== false) el.append(kid); });
    return el;
  }
  const go = (hash) => { if (location.hash === "#/" + hash) render(); else location.hash = "#/" + hash; };
  const link = (text, hash, cls) => h("a", { href: "#/" + hash, class: cls }, text);
  const button = (text, onclick, cls = "") => h("button", { type: "button", class: "button " + cls, onclick }, text);
  const textButton = (text, onclick) => h("button", { type: "button", class: "link-button", onclick }, text);
  const labelOf = (key, value) => { const o = BY_KEY[key].options.find((x) => x.value === value); return o ? o.label : ""; };
  // Values initially copied from an answer remain user-editable. Translate only
  // those the user did not change before switching languages.
  if (handoff && handoff.autoDefaults) {
    if (handoff.autoDefaults.why && state.answers.motivation) state.plan.why = labelOf("motivation", state.answers.motivation);
    if (handoff.autoDefaults.reportTo && state.answers.report) state.plan.reportTo = labelOf("report", state.answers.report);
  }
  const nameOf = (id) => `${id} ${G.methods[id]}`;
  const roleName = (role) => G.roleNames[role];
  const quote = (s) => `“${s}”`;
  const dayName = (day) => DAYS.includes(day) ? t("day" + day) : day || "";
  const dayOptions = () => [["", ""], ...DAYS.map((d) => [d, dayName(d)])];
  const NOTES = { M16: () => state.answers.must === "must" && t("mandatoryM16"), M13: () => t("chooseM13") };

  const PLANE = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 9 30 16 3 23l5-7z" fill="currentColor"/></svg>';
  const ROLE_ICONS = {
    [ROLES[0]]: '<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="20" cy="20" r="16"/><circle cx="20" cy="20" r="8.5"/><circle cx="20" cy="20" r="2" fill="currentColor"/></svg>',
    [ROLES[1]]: '<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"><path d="M4 20h20M17 9l13 11-13 11M36 8v24"/></svg>',
    [ROLES[2]]: '<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"><path d="M34 20a14 14 0 1 1-4.6-10.4M35 5v7.500h-7.500"/></svg>',
  };
  const roleBlock = (role) => h("div", { class: "role" }, h("span", { html: ROLE_ICONS[role] }),
    h("div", {}, h("strong", {}, roleName(role)), h("span", {}, G.roleQuestions[role])));

  let toastTimer;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg; el.classList.add("on");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("on"), 2600);
  }
  function ask(title, text, yes, onYes) {
    const d = $("#confirm-dialog");
    d.replaceChildren(h("h2", { id: "confirm-title" }, title), h("p", {}, text),
      h("div", { class: "actions" }, button(yes, () => { d.close(); onYes(); }), button(t("cancel"), () => d.close(), "quiet")));
    d.showModal();
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast(t("copied")); return; } catch (e) { /* fall through */ }
    const box = h("textarea", { style: "position:fixed;opacity:0" }); box.value = text;
    document.body.append(box); box.select();
    const ok = document.execCommand("copy"); box.remove();
    toast(ok ? t("copied") : t("copyBlocked"));
  }
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = h("a", { href: url, download: name }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(t("savedFile", { name }));
  }
  const grow = (el) => { if (!CSS.supports("field-sizing", "content")) { el.style.height = "auto"; el.style.height = el.scrollHeight + 2 + "px"; } };
  const isoIn = (days, from) => {
    const d = from ? new Date(from + "T12:00") : new Date(); d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const niceDate = (iso) => (iso ? new Date(iso + "T12:00").toLocaleDateString(G.locale, { year: "numeric", month: "long", day: "numeric" }) : "");

  // A control bound to one property of one object in state. Adds a print twin,
  // because browsers clip long text inside form controls on paper.
  let uid = 0;
  function bound(obj, key, { kind = "area", options, placeholder, label, onchange, id = "f" + ++uid } = {}) {
    const show = () => (kind === "date" ? niceDate(obj[key]) : options ? (options.find((o) => o[0] === obj[key]) || ["", ""])[1] : obj[key] || "");
    const twin = h("span", { class: "print-value" }, show());
    const update = (e) => { obj[key] = e.target.value; twin.textContent = show(); if (kind === "area") grow(e.target); save(); if (onchange) onchange(); };
    const common = { id, "aria-label": label, placeholder };
    const el = kind === "area" ? h("textarea", { ...common, rows: 1, oninput: update })
      : kind === "select" ? h("select", { ...common, onchange: update }, options.map(([v, text]) => h("option", { value: v }, text || t("choose"))))
        : h("input", { ...common, type: kind, oninput: update });
    el.value = obj[key] || "";
    if (kind === "area") requestAnimationFrame(() => grow(el));
    return { el, twin, id };
  }
  function field(label, obj, key, opts = {}) {
    const b = bound(obj, key, opts);
    return h("div", { class: "field" }, h("label", { for: b.id }, label), opts.help && h("p", { class: "small muted" }, opts.help), b.el);
  }
  function table(head, rows, cls = "stack-table") {
    return h("div", { class: "table-wrap " + cls, tabindex: 0, role: "region", "aria-label": t("tablePrefix") + ": " + head[0] },
      h("table", {}, h("thead", {}, h("tr", {}, head.map((x) => h("th", { scope: "col" }, x)))),
        h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c, i) => h("td", { "data-label": head[i] }, c)))))));
  }

  // ---------- starting, restarting, clearing ----------

  function begin(mode) {
    const start = () => { state = { ...fresh(), mode }; editing = aiReply = null; aiReplyRaw = ""; save(); go("q/1.1"); };
    if (Object.keys(state.answers).length) ask(t("startNewTitle"), t("startNewText"), t("startNewYes"), start);
    else start();
  }
  const restart = () => ask(t("restartTitle"), t("restartText"), t("restartYes"),
    () => { state = fresh(); editing = aiReply = null; aiReplyRaw = ""; save(); go(""); });
  const anotherGoal = () => ask(t("anotherTitle"), t("anotherText"), t("anotherYes"), () => {
    const kept = {};
    stageOneIds().forEach((id) => { const k = QUESTIONS[id].key; if (state.answers[k] !== undefined) kept[k] = state.answers[k]; });
    state = { ...fresh(), mode: state.mode, rememberMood: state.rememberMood, cleared: state.cleared, answers: kept };
    editing = aiReply = null; aiReplyRaw = ""; save(); go("q/" + sequence().find((id) => QUESTIONS[id].stage > 1));
  });
  $("#clear-data").addEventListener("click", () => ask(t("clearTitle"), t("clearText"), t("clearYes"), () => {
    forget(STORE); forget(THEME_STORE);
    state = fresh(); editing = aiReply = null; aiReplyRaw = ""; applyTheme("daybreak", false); go(""); toast(t("clearedToast"));
  }));
  function upgrade() {
    state.mode = "full"; state.upgraded = true; editing = null; save();
    go("q/" + (missing(FULL)[0] || FULL.find((id) => !state.visited[id] && !answered(id)) || "4.5"));
  }

  // ---------- start page ----------

  function flight() {
    const stops = [[60, 292], [168, 226], [286, 176], [404, 128], [512, 70]];
    const names = D.stages.map((s) => s.title);
    return `<svg class="flight" viewBox="0 0 580 400" role="img" aria-label="${t("flightLabel", { names: names.join(", ") })}">
      <circle class="sun" cx="478" cy="256" r="58"/>
      <path class="hill-a" d="M0 330 C120 250 210 300 300 286 S480 236 580 296 V400 H0z"/>
      <path class="hill-b" d="M0 368 C140 318 260 372 380 344 S520 332 580 350 V400 H0z"/>
      <path class="path" d="M60 292 C100 250 130 240 168 226 S240 200 286 176 S360 152 404 128 S480 96 512 70"/>
      ${stops.map(([x, y], i) => `<circle class="stop" cx="${x}" cy="${y}" r="7"/>` + (i === 4
        ? `<text x="580" y="${y + 48}" text-anchor="end">${names[i]}</text>`
        : `<text x="${x + 12}" y="${y + 25}">${names[i]}</text>`)).join("")}
      <path class="plane" d="M514 60 566 20 550 78 536 62z"/></svg>`;
  }

  function startView() {
    const started = state.mode && Object.keys(state.answers).length > 0;
    return h("div", { class: "view" },
      started && h("div", { class: "note resume" }, h("p", {}, t("resumeText")),
        h("div", { class: "actions" }, link(t("continue"), state.last || "q/1.1", "button"), button(t("startOver"), restart, "quiet"))),
      h("section", { class: "hero" },
        h("div", {}, h("h1", { tabindex: -1 }, t("heroTitle")), h("p", { class: "lede" }, t("heroLede"))),
        h("div", { html: flight() })),
      h("section", { class: "choices", "aria-label": t("chooseVersion") },
        h("div", { class: "choice" }, h("div", { class: "count", "aria-hidden": "true" }, D.express.length), h("h2", {}, t("shortTitle")),
          h("p", {}, t("shortDescription")), button(t("startShort"), () => begin("express"))),
        h("div", { class: "choice" }, h("div", { class: "count", "aria-hidden": "true" }, FULL.length + STAGE5.length), h("h2", {}, t("fullTitle")),
          h("p", {}, t("fullDescription", { count: FULL.length, planCount: STAGE5.length })), button(t("startFull"), () => begin("full"), "quiet"))),
      h("section", { class: "section" }, h("h2", {}, t("oneRunTitle")), h("p", {}, t("oneRunText"))),
      h("section", { class: "section" }, h("h2", {}, t("compareTitle")),
        table(["", t("short"), t("full")], [
          [t("comparisonQuestions"), String(D.express.length), String(FULL.length)],
          [t("comparisonState"), t("comparisonStateShort"), t("comparisonStateFull")],
          [t("comparisonWork"), t("comparisonWorkShort"), t("comparisonWorkFull")],
          [t("comparisonObstacle"), t("comparisonObstacleShort"), t("comparisonObstacleFull")],
          [t("comparisonHint"), t("comparisonHintShort"), t("comparisonHintFull")],
          [t("comparisonPlan"), t("comparisonPlanShort"), t("comparisonPlanFull")],
        ]), h("p", { class: "muted" }, t("comparisonFootnote"))),
      h("section", { class: "section" }, h("h2", {}, t("notTitle")),
        h("div", { class: "honest" },
          h("div", {}, h("h3", {}, t("notDiagnosisTitle")), h("p", {}, t("notDiagnosisText"))),
          h("div", {}, h("h3", {}, t("notPersonalityTitle")), h("p", {}, t("notPersonalityText"))),
          h("div", {}, h("h3", {}, t("notProvenTitle")), h("p", {}, t("notProvenText")))),
        h("p", {}, link(t("testedLink"), "about/how/" + G.docs.how.toc[7].id))));
  }

  // ---------- question screens ----------

  function rail(stage, planning) {
    const seq = sequence();
    const done = (s) => s < stage;
    return h("nav", { class: "rail", "aria-label": t("stagesLabel") }, h("ol", {}, D.stages.map((s) => {
      const first = s.id === 5 ? null : seq.find((id) => QUESTIONS[id].stage === s.id);
      const skipped = s.id < 5 && !first;
      const cls = s.id === stage ? "now" : done(s.id) && !skipped ? "done" : "";
      return h("li", { class: cls, "aria-current": s.id === stage && "step" },
        cls === "done" ? link(s.title, "q/" + first) : s.title,
        skipped && h("small", {}, t("fullOnly")), s.id === 5 && !planning && h("small", {}, t("afterMethods")));
    })));
  }

  const HINTS = {
    "1.4": () => state.mode === "express" && t("hintTime"), "2.1": () => t("hintGoal"),
    "2.3": () => t("hintGoalType"), "2.4": () => t("hintMandatory"), "3.5": () => t("hintReport"),
    "3.6": () => t("hintFrame"), "4.1": () => t("hintObstacle"), "4.5": () => t("hintHelped"),
  };

  function moodNote(id) {
    const forgotten = !answered(id) && state.cleared[state.mode];
    const box = h("input", { type: "checkbox", checked: state.rememberMood, onchange: (e) => { state.rememberMood = e.target.checked; save(); } });
    return h("div", { class: "note small" }, forgotten && h("p", {}, t("moodForgotten")), h("p", {}, t("moodPrivacy")),
      h("label", { class: "check" }, box, h("span", {}, t("moodRemember"))));
  }

  // Runs the route check when stage 1 ends, then moves on.
  function next(id) {
    const planning = planSequence().includes(id) && isPlanning(id);
    if (editing && !planning) { const to = editing; editing = null; go(to); return; }
    if (planning) {
      const seq = planSequence(); const i = seq.indexOf(id);
      if (i === seq.length - 1) go("plan"); else go("q/" + seq[i + 1]);
      return;
    }
    const seq = sequence(); let i = seq.indexOf(id) + 1;
    if (state.upgraded) while (i < seq.length && (isText(QUESTIONS[seq[i]]) ? state.visited[seq[i]] : answered(seq[i]))) i++;
    go(i >= seq.length ? "result" : "q/" + seq[i]);
  }
  // In the short version 2.1 and 1.4 belong to plan building, not to the seven questions.
  const isPlanning = (id) => QUESTIONS[id].stage === 5 || (state.mode === "express" && !D.express.includes(id));

  function questionView(id) {
    const q = QUESTIONS[id], planning = isPlanning(id);
    const seq = planning ? planSequence() : sequence();
    const pos = seq.indexOf(id), stage = planning ? 5 : q.stage;
    const pct = ((pos + 1) / seq.length) * 100;
    const optional = isText(q) || planning;
    const canNext = () => optional || answered(id) || (MOOD_KEYS.includes(q.key) && state.cleared[state.mode]);
    const nextButton = h("button", { type: "submit", class: "button" }, editing && !planning ? t("saveReturn")
      : pos === seq.length - 1 ? (planning ? t("showPlan") : t("showMethods")) : t("next"));
    const refresh = () => nextButton.setAttribute("aria-disabled", String(!canNext()));
    const help = HINTS[id] && HINTS[id]();
    let body;
    if (planning && STAGE_FORMS[id]) body = STAGE_FORMS[id]();
    else if (isText(q)) body = bound(state.answers, q.key, { label: q.text }).el;
    else {
      body = h("fieldset", {}, h("legend", { class: "sr-only" }, q.text), h("div", { class: "options" }, q.options.map((o) =>
        h("label", { class: "option" }, h("input", { type: "radio", name: "answer", value: o.value, checked: state.answers[q.key] === o.value, onchange: () => {
          state.answers[q.key] = o.value;
          if (q.key !== "time") state.swaps = {};
          if (MOOD_KEYS.includes(q.key)) state.cleared = {};
          save(); refresh();
        } }), h("span", {}, o.label)))));
    }
    refresh();
    const back = () => {
      if (editing && !planning) { const to = editing; editing = null; go(to); }
      else if (pos > 0) go("q/" + seq[pos - 1]); else go(planning ? "result" : "");
    };
    const form = h("form", { class: "question", novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      if (!canNext()) { toast(t("chooseAnswer")); return; }
      state.visited[id] = true; save(); next(id);
    } },
      h("div", { class: "progress", role: "progressbar", "aria-label": t("progressLabel"), "aria-valuemin": 1, "aria-valuemax": seq.length, "aria-valuenow": pos + 1 },
        h("i", { style: `width:${pct}%` }), h("span", { html: PLANE })),
      h("div", { class: "q-meta" }, h("span", {}, t("stageMeta", { stage, title: D.stages[stage - 1].title })),
        h("span", {}, planning ? t("planStepMeta", { pos: pos + 1, count: seq.length }) : t("questionMeta", { pos: pos + 1, count: seq.length }))),
      h("h1", { tabindex: -1 }, q.text), help && h("p", { class: "muted" }, help),
      h("div", { class: "body" }, body, MOOD_KEYS.includes(q.key) && moodNote(id)),
      h("div", { class: "actions" }, h("button", { type: "button", class: "button quiet", onclick: back }, t("back")), nextButton,
        optional && h("span", { class: "muted small" }, t("optionalEmpty"))),
      h("div", { class: "quiz-foot small" },
        h("span", { class: "muted" }, t("versionMeta", { version: state.mode === "express" ? t("short") : t("full") })),
        state.upgraded && !planning && textButton(t("backShortResult"), () => { state.mode = "express"; state.upgraded = false; editing = null; save(); go("result"); }),
        textButton(t("startOver"), restart)));
    form.querySelector(".progress svg").style.left = `calc(${pct}% - 14px)`;
    return h("div", { class: "view quiz" }, rail(stage, planning), form);
  }

  // ---------- stage 5 forms ----------

  const methodTip = (role) => {
    const m = selection().methods.find((x) => x.role === role);
    return h("div", { class: "note small" }, h("p", {}, h("strong", {}, t("roleMethod", { role: roleName(role), method: nameOf(m.id) })), D.first_steps[m.id]));
  };
  const STAGE_FORMS = {
    "5.1": () => [field(t("knowBy"), state.plan, "result", { placeholder: t("knowByPlaceholder") }), methodTip(ROLES[0])],
    "5.2": tasksForm,
    "5.3": () => [h("div", { class: "pair" }, field(t("ifCue"), state.plan, "ifCue", { placeholder: t("ifCuePlaceholder") }), field(t("thenI"), state.plan, "ifThen", { placeholder: t("thenIPlaceholder") })), methodTip(ROLES[1])],
    "5.4": () => [h("div", { class: "pair" }, field(t("ifFeel"), state.plan, "obText", { placeholder: t("ifFeelPlaceholder") }), field(t("thenI"), state.plan, "obThen")), h("p", { class: "small muted" }, t("innerCauseHelp"))],
    "5.5": () => field(t("willPostpone"), state.plan, "drop"),
    "5.6": () => [h("div", { class: "pair" }, field(t("allowedSkips"), state.plan, "skips", { placeholder: t("skipsPlaceholder") }), field(t("afterSkip"), state.plan, "comeBack")), methodTip(ROLES[2])],
    "5.7": () => {
      const date = field(t("reviewDate"), state.plan, "date", { kind: "date" });
      const set = (iso) => { const input = date.querySelector("input"); input.value = iso; input.dispatchEvent(new Event("input")); };
      return [h("div", { class: "pair" }, field(t("weeklyDay"), state.plan, "day", { kind: "select", options: dayOptions() }), date),
        h("p", { class: "small" }, t("quarterlyAdvice"), textButton(t("setNinety"), () => set(isoIn(90))))];
    },
  };

  const newTask = () => ({ title: "", type: "", when: "", track: "", because: "" });
  const typeOf = (task) => G.taskTypes.find((x) => x.key === task.type);
  const activeTasks = () => state.tasks.slice(0, limit());
  const parkedNote = () => {
    const n = state.tasks.length - limit();
    return n > 0 && h("div", { class: "note warn small no-print" }, h("p", {}, t(n === 1 ? "parkedOne" : "parkedMany", { limit: limit(), count: n })));
  };

  function tasksForm() {
    const box = h("div", { class: "body", style: "margin:0" });
    const max = limit();
    if (!state.tasks.length) state.tasks.push(newTask());
    const draw = (focusLast) => {
      const why = route() === "light" ? t("tasksLight") : state.answers.time ? t(max === 1 ? "tasksTimeOne" : "tasksTimeMany", { count: max }) : t("tasksNoTime", { count: max });
      box.replaceChildren(h("p", {}, why),
        state.answers.tasks_text && state.mode === "full" ? h("div", { class: "note small" }, h("p", {}, h("strong", {}, t("yourAnswer27")), state.answers.tasks_text)) : "",
        parkedNote() || "", ...state.tasks.map(card),
        state.tasks.length < max ? h("div", {}, button(t("addTask"), () => { state.tasks.push(newTask()); save(); draw(true); }, "quiet")) : "",
        h("details", {}, h("summary", {}, t("taskTypesExample")), h("div", { class: "stack", style: "margin-top:0" }, typesTable(), workoutTable())));
      if (focusLast) box.querySelectorAll(".task")[state.tasks.length - 1].querySelector("textarea").focus();
    };
    const card = (task, i) => {
      const tech = h("p", { class: "small" });
      const track = field(t("whatTrack"), task, "track", {});
      const show = () => {
        const k = typeOf(task);
        tech.replaceChildren(...(k ? [h("strong", {}, t("technique", { technique: k.technique })), k.technique.split(" + ").map((m) => G.methods[m]).join(t("techniqueJoin")), `. ${k.how}.`] : [t("chooseTaskType")]));
        track.querySelector("textarea").placeholder = k ? k.track : "";
      };
      show();
      return h("div", { class: "task" },
        h("div", { class: "task-head" }, h("h3", {}, t("taskNumber", { number: i + 1 })), state.tasks.length > 1 && textButton(t("remove"), () => { state.tasks.splice(i, 1); save(); draw(); })),
        field(t("task"), task, "title"),
        h("div", { class: "pair" }, field(t("type"), task, "type", { kind: "select", options: [["", ""], ...G.taskTypes.map((x) => [x.key, x.name])], onchange: show }), field(t("whenWhere"), task, "when")),
        tech, track, field(t("taskBecause"), task, "because", { help: t("taskBecauseHelp") }));
    };
    draw();
    return box;
  }
  const typesTable = () => table([t("taskType"), t("howRecognize"), t("example"), t("techniqueHeader"), t("trackHeader")], G.taskTypes.map((x) => [x.name, x.how, x.example, x.technique, x.track]));
  const workoutTable = () => h("div", {}, h("p", { class: "label", style: "margin-bottom:10px" }, t("workoutTitle")), table([t("task"), t("type"), t("techniqueHeader"), t("firstStep")], G.workout));

  // ---------- recovery ----------

  function recoveryView() {
    return h("div", { class: "view" },
      h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, t("recoveryTitle")), h("p", {}, t("recoveryIntro"))),
      h("ol", { class: "steps" }, G.recoverySteps.map((s) => h("li", { class: s.urgent && "urgent" }, s.text))),
      h("div", { class: "note", style: "margin-top:28px" }, h("p", {}, h("strong", {}, t("evidenceInline", { method: nameOf("M20"), level: D.evidence.M20 })), D.first_steps.M20)),
      h("div", { class: "actions no-print", style: "margin-top:28px" }, button(t("printGuide"), () => window.print()), button(t("changeStageOne"), () => go("q/1.1"), "quiet"), button(t("startOver"), restart, "quiet")));
  }

  // ---------- result ----------

  const saidList = (keys, a) => keys.filter((k) => a[k] !== undefined).map((k) => `${quote(labelOf(k, a[k]))} (${BY_KEY[k].id})`);
  const joinAnd = (xs) => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + t("and") + xs[xs.length - 1]);

  function reason(m, a) {
    if (m.via === "choice") return t("reasonChoice", { method: nameOf(m.replaced.id) });
    if (m.via === "lead") return t("reasonLead", { answers: joinAnd(saidList(m.leadKeys, a)) });
    if (m.via === "default") {
      const who = m.id === "M05" ? t("defaultBeginner") : m.id === "M16" ? t("defaultLight") : t("defaultRole");
      return t("reasonDefault", { id: m.id, who });
    }
    const keys = [...new Set([...m.because].sort((x, y) => y.points - x.points).flatMap((b) => b.keys))];
    return t("reasonScore", { answers: joinAnd(saidList(keys, a)) });
  }
  function points(m, a) {
    if (!m.because.length) return null;
    const tie = m.tied.length && t(D.evidence[m.tied[0]] !== D.evidence[m.id] ? "tieHigher" : "tieLower", { methods: joinAnd(m.tied), points: m.points });
    return h("details", { class: "small no-print" }, h("summary", {}, t("pointsSummary", { points: m.points })),
      h("ul", { class: "why-list" }, m.because.map((b) => h("li", {}, t("pointsFor", { points: b.points, answers: joinAnd(saidList(b.keys, a)) }))), m.via === "lead" && h("li", {}, t("leadRegardless")), tie && h("li", {}, tie)));
  }
  function swapper(m, result) {
    const base = m.replaced || m, index = ROLES.indexOf(m.role), id = "swap-" + m.id;
    return h("details", { class: "small no-print push" }, h("summary", {}, t("replaceMethod")),
      h("div", { class: "field" }, h("label", { for: id }, t("anotherRoleMethod", { role: roleName(m.role).toLowerCase() })),
        h("select", { id, onchange: (e) => { if (e.target.value === base.id) delete state.swaps[index]; else state.swaps[index] = e.target.value; save(); render(true); toast(t("methodReplaced")); } },
          D.slots[m.role].filter((x) => x === base.id || !result.excluded[x]).map((x) => { const o = h("option", { value: x }, nameOf(x) + (x === base.id ? t("selectedByRules") : "")); o.selected = x === m.id; return o; })),
        h("p", { class: "muted" }, t("replacementNote"))));
  }
  const levelTag = (id) => h("span", { class: "tag" }, t("evidenceLevel", { level: D.evidence[id] }));

  function answersList() {
    return h("details", { class: "no-print" }, h("summary", {}, t("yourAnswers")), h("ul", { class: "answers" }, sequence().map((id) => {
      const q = QUESTIONS[id], v = state.answers[q.key];
      return h("li", {}, h("span", { class: "muted" }, `${id}. ${q.text}`), h("span", {}, v ? (isText(q) ? v : labelOf(q.key, v)) : MOOD_KEYS.includes(q.key) ? t("notKept") : t("skipped")),
        h("button", { type: "button", class: "link-button", "aria-label": t("editAnswer", { id }), onclick: () => { editing = "result"; go("q/" + id); } }, t("edit")));
    })));
  }

  function resultView() {
    const a = active(), r = selection(), light = r.route === "light";
    return h("div", { class: "view" },
      h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, t("resultTitle")), h("p", {}, t("resultIntro")),
        light && h("div", { class: "note" }, h("p", {}, h("strong", {}, t("lightStrong")), t("lightExplanation")))),
      h("div", { class: "cards" }, r.methods.map((m) => h("article", { class: "card" }, roleBlock(m.role), h("h2", {}, G.methods[m.id]),
        h("div", { class: "tags" }, h("span", { class: "tag" }, m.id), levelTag(m.id), m.via === "lead" && h("span", { class: "tag lead" }, t("againstObstacle")), m.via === "choice" && h("span", { class: "tag lead" }, t("yourChoice"))),
        h("p", {}, reason(m, a)), h("div", { class: "first-step" }, h("b", {}, t("firstStepToday")), D.first_steps[m.id]),
        NOTES[m.id] && NOTES[m.id]() && h("p", { class: "small" }, NOTES[m.id]()), points(m, a), swapper(m, r)))),
      h("div", { class: "stack" },
        r.hint && h("div", { class: "note" }, h("h3", {}, t("extraHint", { method: nameOf(r.hint) })),
          h("p", {}, `${t("reasonScore", { answers: saidList(Object.keys(D.hints.find((x) => x.method === r.hint).if), a).join("") })} ${D.first_steps[r.hint]}`), h("div", { class: "tags" }, levelTag(r.hint))),
        a.helped_text && h("div", { class: "note" }, h("h3", {}, t("compareWorked")), h("p", {}, t("youWrote", { text: quote(a.helped_text) }))),
        a.must === "must" && h("div", { class: "note" }, h("p", {}, t("mandatoryNote"))),
        h("div", { class: "cta no-print" }, h("div", {}, h("h2", {}, t("buildPlanTitle")), h("p", {}, t("buildPlanText"))),
          button(state.plan.ifCue || state.plan.result || state.madeOn ? t("continuePlan") : t("buildPlan"), () => go(state.madeOn ? "plan" : "q/" + planSequence()[0]))),
        state.mode === "express" && h("div", { class: "note no-print" }, h("h3", {}, t("refineTitle")), h("p", {}, t("refineText")), h("div", {}, button(t("answerRemaining"), upgrade, "quiet"))),
        h("p", { class: "small muted" }, t("rulesFootnote")), answersList(),
        h("div", { class: "actions no-print" }, link(t("buildAI"), "prompts", "button quiet"), link(t("makePhotos"), "prompts/photo", "button quiet"), button(t("print"), () => window.print(), "quiet"), button(t("startOver"), restart, "quiet"))));
  }

  // ---------- plan ----------

  function defaultsForPlan() {
    const p = state.plan, a = active();
    if (!state.madeOn) {
      state.madeOn = isoIn(0);
      if (!p.why && a.motivation) p.why = labelOf("motivation", a.motivation);
      if (!p.reportTo && a.report) p.reportTo = labelOf("report", a.report);
      if (!p.sceneBlock) p.sceneBlock = p.obText;
      if (!p.sceneCope) p.sceneCope = p.obThen;
      save();
    }
  }
  const sheetLine = (label, ...parts) => h("div", { class: "line" }, h("div", { class: "label" }, label), h("div", { class: "parts" }, parts));
  function part(label, obj, key, opts = {}) {
    const b = bound(obj, key, opts);
    return h("div", { class: "part" }, h("label", { for: b.id }, label), h("div", {}, b.el, b.twin));
  }
  const solo = (label, obj, key, opts) => { const b = bound(obj, key, { label, ...opts }); return h("div", {}, b.el, b.twin); };

  function planView() {
    defaultsForPlan();
    const p = state.plan, r = selection(), a = active(), tasks = activeTasks().filter((x) => x.title || x.type || x.when);
    const from = niceDate(isoIn(14, state.madeOn)), to = niceDate(isoIn(28, state.madeOn));
    const goal = sheetLine(t("goalFact"), solo(t("goalFact"), state.answers, "goal_text")); goal.classList.add("goal-line");
    return h("div", { class: "view" },
      h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, t("planTitle")), h("p", { class: "no-print" }, t("planIntro")),
        h("div", { class: "actions no-print" }, button(t("printPdf"), () => window.print()), button(t("downloadText"), () => download("my-plan.md", planText()), "quiet"), button(t("copy"), () => copy(planText()), "quiet"))),
      parkedNote(),
      h("article", { class: "sheet", "aria-label": t("onePagePlan") }, goal,
        a.frame && h("p", { class: "small muted no-print" }, t("wordingTip", { level: D.evidence.M19, answer: quote(labelOf("frame", a.frame)), frame: a.frame === "growth" ? t("frameGrowth") : t("frameSecurity") })),
        sheetLine(t("signResult"), solo(t("signResult"), p, "result")), sheetLine(t("whyMatters"), solo(t("whyMatters"), p, "why")),
        sheetLine(t("myMethods"), h("div", { class: "trio" }, r.methods.map((m) => h("div", {}, h("span", {}, roleName(m.role)), h("strong", {}, nameOf(m.id))))), r.hint && h("p", { class: "small" }, t("hintLabel", { method: nameOf(r.hint) }))),
        sheetLine(t("forThisPostpone"), solo(t("forThisPostpone"), p, "drop")),
        sheetLine(t("firstStepLabel"), part(t("ifLabel"), p, "ifCue"), part(t("thenLabel"), p, "ifThen")),
        sheetLine(t("innerObstacle"), solo(t("innerObstacle"), p, "obText"), part(t("ifShowsUp"), p, "obThen")),
        sheetLine(t("allowedSkipsLabel"), solo(t("allowedSkipsLabel"), p, "skips"), part(t("afterSkip"), p, "comeBack")),
        sheetLine(t("checkWeekly"), part(t("day"), p, "day", { kind: "select", options: dayOptions() }), part(t("reportGoes"), p, "reportTo")),
        sheetLine(t("ordinaryScene"), part(t("doing"), p, "sceneDo"), part(t("getsInWay"), p, "sceneBlock"), part(t("handleLike"), p, "sceneCope")),
        sheetLine(t("reviewGoal"), solo(t("reviewGoalOn"), p, "date", { kind: "date" }), h("p", { class: "small" }, t("reviewOptions"), a.must === "must" && t("reviewMandatory"))),
        h("div", {}, h("h3", { style: "margin-bottom:12px" }, t("tasksNinety", { limit: limit() })),
          tasks.length ? table([t("task"), t("type"), t("techniqueHeader"), t("whenWhere"), t("whatTrack")], tasks.map((task) => { const k = typeOf(task) || {}; return [task.title, k.name || "", k.technique || "", task.when, task.track || k.track || ""]; })) : h("p", { class: "muted" }, t("noTasks")),
          tasks.some((task) => task.title && !task.because.trim()) && h("p", { class: "small no-print", style: "margin-top:12px" }, t("missingBecause")),
          h("p", { class: "no-print", style: "margin-top:12px" }, link(t("editTasks"), "q/5.2"))),
        h("p", { class: "small" }, t("checkProgress", { from, to }))),
      h("section", { class: "section no-print" }, h("h2", {}, t("afterWeeks")), h("p", {}, t("comeBackReview", { from, to })), reviewForm()),
      h("section", { class: "section no-print" }, h("h2", {}, t("whatNext")), h("div", { class: "actions" }, link(t("buildAI"), "prompts", "button quiet"), link(t("makePhotos"), "prompts/photo", "button quiet"), link(t("backMethods"), "result", "button quiet"), button(t("anotherYes"), anotherGoal, "quiet"), button(t("startOver"), restart, "quiet"))));
  }

  function reviewForm() {
    const v = state.review, out = h("div", { role: "status" }), yesNo = [["", ""], ["yes", t("yes")], ["no", t("no")]];
    const advise = () => {
      let msg = null;
      if (v.used === "no") msg = [h("p", {}, t("simplifyStep")), h("div", {}, link(t("editFirstStep"), "q/5.3"))];
      else if (v.used === "yes" && v.more === "no") msg = [h("p", {}, t("usedNoShift")), h("div", {}, textButton(t("goQuestion41"), () => { editing = "result"; go("q/4.1"); }))];
      else if (v.used === "yes" && v.more === "yes") msg = [h("p", {}, t("workingKeep"))];
      out.replaceChildren(...(msg ? [h("div", { class: "note" }, msg)] : []));
    };
    advise();
    return h("div", { class: "review" }, h("div", { class: "pair" }, field(t("reviewUsed"), v, "used", { kind: "select", options: yesNo, onchange: advise }), field(t("reviewMore"), v, "more", { kind: "select", options: yesNo, onchange: advise })), field(t("reviewBlocked"), v, "blocked"), out);
  }

  function planText() {
    const p = state.plan, r = selection(), x = (s) => (s || "").trim() || "______";
    const cell = (s) => (s || "").replace(/\s+/g, " ").replace(/\|/g, "\\|").trim() || " ";
    const rows = activeTasks().filter((task) => task.title || task.type || task.when).map((task) => { const k = typeOf(task) || {}; return `| ${[task.title, k.name, k.technique, task.when, task.track || k.track].map(cell).join(" | ")} |`; });
    return [
      `# ${t("exportTitle")}`, "",
      `- **${t("exportGoal")}** ${x(state.answers.goal_text)}`,
      `- **${t("signResult")}:** ${x(p.result)}`, `- **${t("whyMatters")}:** ${x(p.why)}`,
      `- **${t("exportMethods")}** ${r.methods.map((m) => `${roleName(m.role).toLowerCase()} ${nameOf(m.id)}`).join(", ")}`,
      ...(r.hint ? [`- **${t("exportHint")}** ${nameOf(r.hint)}`] : []),
      `- **${t("exportPostpone")}** ${x(p.drop)}`,
      `- **${t("exportIf")}** ${x(p.ifCue)}, **${t("exportThen")}** ${x(p.ifThen)}`,
      `- **${t("exportObstacle")}** ${x(p.obText)}. **${t("exportIfShows")}** ${x(p.obThen)}`,
      `- **${t("exportSkips")}** ${x(p.skips)}. **${t("exportAfterSkip")}** ${x(p.comeBack)}`,
      `- **${t("exportWeekly")}** ${t("exportDay")} ${x(dayName(p.day))}, ${t("exportReport")} ${x(p.reportTo)}`,
      `- **${t("exportScene")}** ${t("exportDoing")} ${x(p.sceneDo)}, ${t("exportBlock")} ${x(p.sceneBlock)}, ${t("exportCope")} ${x(p.sceneCope)}`,
      `- **${t("exportReview")}** ${t("exportDate")} ${x(niceDate(p.date))}. ${t("exportOptions")}`, "",
      `| ${t("exportTask")} | ${t("type")} | ${t("techniqueHeader")} | ${t("whenWhere")} | ${t("whatTrack")} |`, "|---|---|---|---|---|", ...(rows.length ? rows : ["| | | | | |"]), "",
      `**${t("exportAfterWeeks")}** ${t("exportReviewQuestions")}`, "", `**${t("exportFirstSteps")}**`, "",
      ...r.methods.map((m) => `- ${nameOf(m.id)} (${t("exportEvidence", { level: D.evidence[m.id] })}): ${D.first_steps[m.id]}`), "",
    ].join("\n");
  }

  // ---------- prompts ----------

  const fill = (tpl, values) => tpl.replace(/\{\{([\w.]+)\}\}/g, (_, k) => values[k]);
  function planPrompt() {
    const a = active(), p = state.plan, r = selection(), NA = t("notAnswered");
    const say = (k) => (a[k] ? labelOf(k, a[k]) : NA), text = (k) => (a[k] || "").trim() || NA, x = (s) => (s || "").trim() || NA;
    const tasks = activeTasks().filter((task) => task.title).map((task) => { const k = typeOf(task); return `${task.title.trim()} (${t("promptTaskType")}: ${k ? k.name.toLowerCase() : NA}; ${t("promptTaskWhen")}: ${x(task.when)}; ${t("promptTracking")}: ${task.track.trim() || (k ? k.track : NA)})`; }).join("; ");
    const why = p.why.trim() && p.why.trim() !== labelOf("motivation", a.motivation) ? `${a.motivation ? say("motivation") + "; " : ""}${p.why.trim()}` : say("motivation");
    return fill(D.prompts.plan, {
      route: r.route === "light" ? t("promptRouteLight") : t("promptRouteFull"), goal_text: text("goal_text"), motivation: why,
      goal_type: say("goal_type"), must: a.must ? (a.must === "must" ? t("promptMandatory") : t("promptOptional")) : t("promptMandatoryUnknown", { value: NA }), experience: say("experience"),
      tasks_text: text("tasks_text"), frame: say("frame"), ob: say("ob"), helped_text: text("helped_text"),
      methods: r.methods.map((m) => `${roleName(m.role)}: ${nameOf(m.id)}`).join("; ") + `; ${t("promptHint")}: ${r.hint ? nameOf(r.hint) : t("none")}`,
      task_limit: String(limit()),
      plan_answers: ["", t("promptSign", { value: x(p.result) }), t("promptTasks", { value: tasks || NA }), t("promptFirstStep", { cue: x(p.ifCue), action: x(p.ifThen) }),
        t("promptObstacle", { obstacle: x(p.obText), action: x(p.obThen) }), t("promptPostpone", { value: x(p.drop) }),
        t("promptSkips", { skips: x(p.skips), action: x(p.comeBack) }), t("promptWeekly", { day: x(dayName(p.day)), report: x(p.reportTo), date: x(niceDate(p.date)) })].join("\n"),
    });
  }

  function photoPrompt(v, portrait) {
    const x = (s) => (s || "").trim() || t("fillThisIn");
    const text = fill(D.prompts.photo, { "goal.title": x(v.goal), "first_step.action": x(v.action), "first_step.when_where": x(v.when), scene: x(v.scene) });
    return portrait ? text : text.replace(G.promptMeta.portraitLine, G.promptMeta.noPortrait);
  }

  // Checks from “How to turn it into HTML”: valid JSON, same methods, tasks within the limit.
  function checkReply(raw) {
    let j;
    try { j = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch (e) { return { ok: false, lines: ["✗ " + t("replyInvalidJson")] }; }
    if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, lines: ["✗ " + t("replyExpectedObject")] };
    const r = selection(), want = r.methods.map((m) => m.id), lines = ["✓ " + t("replyValid")];
    let ok = true;
    const check = (good, yes, no) => { ok = ok && good; lines.push((good ? "✓ " + yes : "✗ " + no)); };
    const got = Array.isArray(j.methods) ? j.methods.map((m) => String((m && m.id) || "").slice(0, 3)) : [];
    check(want.every((id) => got.includes(id)) && got.every((id) => want.includes(id) || id === r.hint), t("replyMethodsSame"), t("replyMethodsChanged", { expected: want.join(", "), got: got.join(", ") || t("none") }));
    const tasks = Array.isArray(j.tasks) ? j.tasks : null;
    check(!!tasks && tasks.length <= limit(), t("replyTasksWithin", { limit: limit() }), tasks ? t("replyTasksOver", { count: tasks.length, limit: limit() }) : t("replyTasksMissing"));
    if (tasks) check(tasks.every((task) => task && G.taskTypes.some((k) => k.key === task.type)), t("replyTypesKnown"), t("replyTypeUnknown"));
    const guessed = Array.isArray(j.suggested_fields) ? j.suggested_fields : [];
    lines.push(guessed.length ? t("replyAssumptions", { fields: guessed.map((g) => (typeof g === "string" ? g : JSON.stringify(g))).join("; ") }) : t("replyNoAssumptions"));
    lines.push(t("replyCheckWords"));
    return { ok, lines, json: j };
  }

  function shareBlock(getText, file, what) {
    const pre = h("pre", { tabindex: 0, "aria-label": t("exactPrompt") });
    const agree = h("input", { type: "checkbox" });
    const copyB = button(t("copyPrompt"), () => copy(getText())), saveB = button(t("downloadPrompt"), () => download(file, getText()), "quiet");
    const sync = () => { copyB.disabled = saveB.disabled = !agree.checked; };
    agree.addEventListener("change", sync); sync();
    const refresh = () => { pre.textContent = getText(); agree.checked = false; sync(); };
    refresh();
    return { refresh, node: h("div", { class: "stack", style: "margin-top:0" }, h("p", { class: "label" }, t("exactShare")), pre,
      h("label", { class: "check" }, agree, h("span", {}, what)), h("div", { class: "actions" }, copyB, saveB)) };
  }

  function promptsView(focusPhoto) {
    const p = state.plan;
    const scene = [p.sceneDo && `${t("exportDoing")}: ${p.sceneDo}.`, p.sceneBlock && `${t("exportBlock")}: ${p.sceneBlock}.`, p.sceneCope && `${t("exportCope")}: ${p.sceneCope}.`].filter(Boolean).join(" ");
    const v = { goal: state.answers.goal_text || "", action: p.ifThen, when: p.ifCue, scene };
    if (aiReply) takeReply(aiReply);
    function takeReply(j) {
      const s = (o, k) => (o && typeof o[k] === "string" ? o[k] : "");
      v.goal = s(j.goal, "title") || v.goal; v.action = s(j.first_step, "action") || v.action; v.when = s(j.first_step, "when_where") || v.when; v.scene = s(j, "scene") || v.scene;
    }
    const plan = shareBlock(planPrompt, "ai-plan-prompt.txt", t("consentPlan"));
    let portrait = false;
    const photo = shareBlock(() => photoPrompt(v, portrait), "photo-prompt.txt", t("consentPhoto"));
    const photoFields = h("div", { class: "stack", style: "margin-top:0" });
    const drawFields = () => {
      const f = (label, key) => {
        const id = "photo-" + key, area = h("textarea", { id, rows: 1, oninput: (e) => { v[key] = e.target.value; grow(area); photo.refresh(); } }); area.value = v[key];
        return h("div", { class: "field" }, h("label", { for: id }, label), area);
      };
      photoFields.replaceChildren(h("div", { class: "pair" }, f(t("photoGoal"), "goal"), f(t("photoAction"), "action")), h("div", { class: "pair" }, f(t("photoWhen"), "when"), f(t("photoScene"), "scene")));
    };
    drawFields();
    const reply = h("textarea", { id: "ai-reply", class: "tall", placeholder: t("pasteJson"), oninput: () => { aiReplyRaw = reply.value; } });
    reply.value = aiReplyRaw || (aiReply ? JSON.stringify(aiReply, null, 2) : "");
    const out = h("div", { role: "status" });
    const check = () => {
      aiReplyRaw = reply.value;
      const res = checkReply(reply.value);
      aiReply = res.ok ? res.json : null;
      out.replaceChildren(h("div", { class: "note" + (res.ok ? "" : " warn") }, h("ul", { class: "checks-out" }, res.lines.map((line) => h("li", {}, line))), res.ok && h("p", {}, t("replyUsesPhoto"))));
      if (res.ok) { takeReply(res.json); drawFields(); photo.refresh(); }
    };
    return h("div", { class: "view" },
      h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, t("promptsTitle")), h("p", {}, t("promptsIntro")), h("div", { class: "actions" }, link(t("backMethods"), "result", "button quiet"), link(t("myPlan"), "plan", "button quiet"))),
      h("section", { class: "prompt", style: "margin-top:0" }, h("h2", {}, t("planFromAnswers")), h("p", {}, t("planPromptIntro")),
        h("div", { class: "note small" }, h("p", {}, t("promptPrivacy"))), plan.node, h("h3", {}, t("checkAIReply")),
        h("div", { class: "field" }, h("label", { for: "ai-reply" }, t("replyNotSaved")), reply), h("div", {}, button(t("checkReply"), check, "quiet")), out),
      h("section", { class: "prompt", id: "photo" }, h("h2", { tabindex: -1 }, t("photosTitle")), h("p", {}, t("photosIntro")), h("p", { class: "muted" }, t("photosEvidence")), photoFields,
        h("label", { class: "check" }, h("input", { type: "checkbox", onchange: (e) => { portrait = e.target.checked; photo.refresh(); } }), h("span", {}, t("portraitConsent"))), photo.node));
  }

  // ---------- methods library and documents ----------

  const USED_AS = { M15: () => t("usedM15"), M18: () => t("usedM18"), M19: () => t("usedM19"), M20: () => t("usedM20") };
  function methodsView() {
    const list = h("div", { class: "library" }), filters = [{ id: "All", label: t("all") }, ...ROLES.map((r) => ({ id: r, label: roleName(r) })), { id: "Other", label: t("other") }];
    const bar = h("div", { class: "filters", role: "group", "aria-label": t("filterRole") });
    const show = (filter) => {
      bar.replaceChildren(...filters.map((x) => h("button", { type: "button", "aria-pressed": String(x.id === filter), onclick: () => { show(x.id); bar.children[filters.findIndex((f) => f.id === x.id)].focus(); } }, x.label)));
      list.replaceChildren(...Object.keys(G.methods).filter((id) => filter === "All" || (E.roleOf(id) || "Other") === filter).map((id) =>
        h("article", { class: "card" }, h("div", { class: "tags" }, h("span", { class: "tag" }, id), levelTag(id), h("span", { class: "tag" }, E.roleOf(id) ? roleName(E.roleOf(id)) : USED_AS[id]())), h("h3", {}, G.methods[id]), h("p", {}, D.first_steps[id]))));
    };
    show("All");
    return h("div", { class: "view" }, h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, t("libraryTitle")), h("p", {}, t("libraryIntro"))), bar, list,
      h("p", { style: "margin-top:24px" }, t("libraryCaution")),
      h("section", { class: "section" }, h("h2", {}, t("examplesTitle")), h("p", {}, t("examplesIntro")), table([t("situation"), ...ROLES.map(roleName), t("hintHeader")], G.examples)),
      h("section", { class: "section" }, h("h2", {}, t("whichTechnique")), h("p", {}, t("goalTaskDifference")), typesTable(), workoutTable()));
  }

  function docsView(which) {
    const doc = G.docs[which], prose = h("div", { class: "prose", html: doc.html });
    const legal = h("section", { class: "legal", "aria-labelledby": "legal-title" }, h("h2", { id: "legal-title" }, t("legalTitle")), h("p", {}, t("rightsNotice")));
    return h("div", { class: "view docs" },
      h("nav", { class: "toc no-print", "aria-label": t("documentsLabel") },
        h("div", { class: "doc-tabs" }, Object.entries(G.docs).map(([k, d]) => h("a", { href: "#/about/" + k, "aria-current": k === which && "page" }, d.title))),
        h("ul", {}, doc.toc.map((item) => h("li", {}, link(item.title, `about/${which}/${item.id}`)))),
        h("p", { class: "small muted", style: "margin-top:18px" }, t("researchLinks"))), h("div", {}, prose, legal));
  }

  // ---------- themes and language ----------

  function applyTheme(id, remember = true) {
    const theme = THEMES.find((x) => x[0] === id) || THEMES[0];
    document.documentElement.dataset.theme = theme[0];
    $("#theme-name").textContent = t(theme[1]);
    if (remember) keep(THEME_STORE, theme[0]);
  }
  $("#theme-button").addEventListener("click", () => {
    const d = $("#theme-dialog"), now = document.documentElement.dataset.theme;
    d.replaceChildren(h("div", { class: "dialog-head" }, h("h2", { id: "theme-title" }, t("themeDialogTitle")), button(t("themeDone"), () => d.close(), "quiet")),
      h("div", { class: "theme-grid", role: "radiogroup", "aria-labelledby": "theme-title" }, THEMES.map(([id, name, about]) =>
        h("label", { class: "theme-card" }, h("input", { type: "radio", name: "theme", value: id, checked: id === now, onchange: () => applyTheme(id) }),
          h("span", { class: "mini", "data-theme": id, "aria-hidden": "true" }, h("b", {}, t("themeMiniMethods")), h("span", {}, t("themeMiniObstacle")), h("i", {}, t("themeMiniNext"))),
          h("span", { class: "theme-label" }, h("b", { "data-in-use": t("themeInUse") }, t(name)), h("small", {}, t(about)))))));
    d.showModal(); d.querySelector("input:checked").focus();
  });

  function localizedHash(hash, lang) {
    return hash.replace(/^(#\/about\/(?:how|questionnaire)\/)(?:ru-)?(how|q)-(\d+)$/, (_, base, kind, n) => base + (lang === "ru" ? "ru-" : "") + kind + "-" + n);
  }
  function switchLanguage(lang) {
    if (lang === G.lang) return;
    const autoDefaults = {
      why: !!state.answers.motivation && state.plan.why === labelOf("motivation", state.answers.motivation),
      reportTo: !!state.answers.report && state.plan.reportTo === labelOf("report", state.answers.report),
    };
    const transfer = { state: structuredClone(state), editing, aiReply, aiReplyRaw, autoDefaults, scrollY };
    keep(LANG_STORE, lang);
    history.replaceState({ [HANDOFF]: transfer }, "", localizedHash(location.hash, lang));
    location.reload();
  }
  document.querySelectorAll("#language-switch [data-lang]").forEach((b) => b.addEventListener("click", () => switchLanguage(b.dataset.lang)));

  function applyShell() {
    document.documentElement.lang = G.lang;
    $("#skip").textContent = t("skip"); $("#nav").setAttribute("aria-label", t("navMain"));
    $("[data-nav=methods]").textContent = t("navMethods"); $("[data-nav=about]").textContent = t("navHow");
    $("#theme-prefix").textContent = t("themePrefix"); $("#language-switch").setAttribute("aria-label", t("languageLabel"));
    document.querySelectorAll("#language-switch [data-lang]").forEach((b) => { const current = b.dataset.lang === G.lang; b.setAttribute("aria-pressed", String(current)); b.setAttribute("aria-label", b.dataset.lang === "ru" ? t("languageRussian") : t("languageEnglish")); });
    $("#privacy-note").textContent = t("privacyFooter"); $("#rights-notice").textContent = t("rightsNotice"); $("#clear-data").textContent = t("clearData");
    $("meta[name=description]").setAttribute("content", t("metaDescription"));
  }

  // ---------- router ----------

  function view(parts) {
    const [page, arg] = parts;
    if (page === "methods") return methodsView();
    if (page === "about") return docsView(G.docs[arg] ? arg : "how");
    if (["q", "result", "plan", "prompts"].includes(page) && state.mode) {
      const question = page === "q" && QUESTIONS[arg];
      if (page === "q" && !question) return startView();
      const planning = question && isPlanning(arg);
      if (question && !planning && question.stage === 1) return questionView(arg);
      const status = gate(!question || planning);
      if (status === "recovery") return recoveryView();
      if (status !== "ok") { history.replaceState(null, "", "#/q/" + status); return questionView(status); }
      if (question) return questionView(arg);
      return page === "result" ? resultView() : page === "plan" ? planView() : promptsView(arg === "photo");
    }
    return startView();
  }

  let first = true;
  function render(stay) {
    const parts = location.hash.replace(/^#\/?/, "").split("/");
    if (parts[0] !== "q") editing = null;
    const y = scrollY;
    main.replaceChildren(view(parts));
    const now = location.hash.replace(/^#\/?/, "");
    if (/^(q|result|plan|prompts)/.test(now) && state.mode) { state.last = now; save(); }
    document.querySelectorAll("[data-nav]").forEach((a) => { if (a.dataset.nav === parts[0]) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    const h1 = main.querySelector("h1");
    document.title = (h1 && parts[0] ? h1.textContent + " · " : "") + t("appTitle");
    if (restoredScroll !== null) { const top = restoredScroll; restoredScroll = null; scrollTo(0, top); first = false; return; }
    if (stay === true) { scrollTo(0, y); return; }
    const target = parts[0] === "about" && parts[2] ? document.getElementById(parts[2]) : parts[1] === "photo" ? $("#photo h2") : null;
    if (target) { target.scrollIntoView(); target.focus({ preventScroll: true }); } else {
      scrollTo(0, 0); if (!first && h1) h1.focus({ preventScroll: true });
    }
    first = false;
  }
  $("#skip").addEventListener("click", (e) => { e.preventDefault(); main.focus(); main.scrollIntoView(); });
  // Clearing the data in one tab clears it in every other open tab too.
  addEventListener("storage", (e) => {
    if (e.key === STORE && e.newValue === null) { forget(STORE); state = fresh(); editing = aiReply = null; aiReplyRaw = ""; go(""); }
  });
  addEventListener("hashchange", () => render());
  applyShell(); applyTheme(recall(THEME_STORE), false); render();
})();
