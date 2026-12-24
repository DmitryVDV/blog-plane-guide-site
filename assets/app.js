// Interface. State lives in memory and in this browser's localStorage only.
(function () {
  "use strict";
  const G = globalThis.GUIDE, D = G.data, E = globalThis.Engine;
  const { QUESTIONS, BY_KEY, ROLES } = E;
  const $ = (sel) => document.querySelector(sel);
  const main = $("#main");
  const STORE = "bpg.run", THEME_STORE = "bpg.theme";
  const MOOD_KEYS = ["mood", "interest"];
  const FULL = Object.values(QUESTIONS).filter((q) => q.stage < 5).map((q) => q.id);
  const STAGE5 = Object.values(QUESTIONS).filter((q) => q.stage === 5).map((q) => q.id);
  const THEMES = [
    ["daybreak", "Daybreak", "Light, calm, bookish"],
    ["night-flight", "Night Flight", "Dark indigo with starlight"],
    ["signal", "Signal", "Bold, bright, loud"],
    ["blueprint", "Blueprint", "Deep blue drafting sheet"],
    ["petal", "Petal", "Soft, round, warm pink"],
  ];
  const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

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

  // ---------- state ----------

  const fresh = () => ({
    mode: null, answers: {}, visited: {}, cleared: {}, rememberMood: false, upgraded: false, swaps: {}, last: "",
    tasks: [], review: {}, madeOn: "",
    plan: { result: "", why: "", drop: "", ifCue: "", ifThen: "", obText: "", obThen: "", skips: "", comeBack: "",
      day: "", reportTo: "", date: "", sceneDo: "", sceneBlock: "", sceneCope: "" },
  });
  let state = load();
  let editing = null;   // where to return after editing one answer
  let aiReply = null;   // a pasted AI reply; never stored

  function load() {
    const base = fresh();
    try {
      const saved = JSON.parse(recall(STORE));
      if (saved && typeof saved === "object") {
        const merged = { ...base, ...saved, plan: { ...base.plan, ...saved.plan } };
        // Drop answers that are no longer valid options.
        Object.entries(merged.answers).forEach(([k, v]) => {
          const q = BY_KEY[k];
          if (!q || (q.options && !q.options.some((o) => o.value === v))) delete merged.answers[k];
        });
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
    result.methods = result.methods.map((m) => {
      const own = state.swaps[m.role];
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
  const nameOf = (id) => `${id} ${G.methods[id]}`;
  const quote = (s) => `“${s}”`;
  const NOTES = {
    M16: () => state.answers.must === "must" && "For a mandatory goal, M16 means “change the way or make the step smaller”, not “let it go”.",
    M13: () => "Choose M13 only if you want to yourself.",
  };

  const PLANE = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 9 30 16 3 23l5-7z" fill="currentColor"/></svg>';
  const ROLE_ICONS = {
    [ROLES[0]]: '<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="20" cy="20" r="16"/><circle cx="20" cy="20" r="8.5"/><circle cx="20" cy="20" r="2" fill="currentColor"/></svg>',
    [ROLES[1]]: '<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"><path d="M4 20h20M17 9l13 11-13 11M36 8v24"/></svg>',
    [ROLES[2]]: '<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"><path d="M34 20a14 14 0 1 1-4.6-10.4M35 5v7.500h-7.500"/></svg>',
  };
  const roleBlock = (role) => h("div", { class: "role" }, h("span", { html: ROLE_ICONS[role] }),
    h("div", {}, h("strong", {}, role), h("span", {}, G.roleQuestions[role])));

  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.classList.add("on");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("on"), 2600);
  }
  function ask(title, text, yes, onYes) {
    const d = $("#confirm-dialog");
    d.replaceChildren(h("h2", { id: "confirm-title" }, title), h("p", {}, text),
      h("div", { class: "actions" }, button(yes, () => { d.close(); onYes(); }), button("Cancel", () => d.close(), "quiet")));
    d.showModal();
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast("Copied"); return; } catch (e) { /* fall through */ }
    const box = h("textarea", { style: "position:fixed;opacity:0" }); box.value = text;
    document.body.append(box); box.select();
    const ok = document.execCommand("copy"); box.remove();
    toast(ok ? "Copied" : "Copying is blocked here. Select the text and copy it by hand.");
  }
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = h("a", { href: url, download: name }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Saved ${name}`);
  }
  const grow = (t) => { if (!CSS.supports("field-sizing", "content")) { t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; } };
  const isoIn = (days, from) => {
    const d = from ? new Date(from + "T12:00") : new Date(); d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const niceDate = (iso) => (iso ? new Date(iso + "T12:00").toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : "");

  // A control bound to one property of one object in state. Adds a print twin,
  // because browsers clip long text inside form controls on paper.
  let uid = 0;
  function bound(obj, key, { kind = "area", options, placeholder, label, onchange, id = "f" + ++uid } = {}) {
    const show = () => (kind === "date" ? niceDate(obj[key]) : options ? (options.find((o) => o[0] === obj[key]) || ["", ""])[1] : obj[key] || "");
    const twin = h("span", { class: "print-value" }, show());
    const update = (e) => { obj[key] = e.target.value; twin.textContent = show(); if (kind === "area") grow(e.target); save(); if (onchange) onchange(); };
    const common = { id, "aria-label": label, placeholder };
    const el = kind === "area" ? h("textarea", { ...common, rows: 1, oninput: update })
      : kind === "select" ? h("select", { ...common, onchange: update }, options.map(([v, t]) => h("option", { value: v }, t || "Choose")))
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
    return h("div", { class: "table-wrap " + cls, tabindex: 0, role: "region", "aria-label": "Table: " + head[0] },
      h("table", {}, h("thead", {}, h("tr", {}, head.map((x) => h("th", { scope: "col" }, x)))),
        h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c, i) => h("td", { "data-label": head[i] }, c)))))));
  }

  // ---------- starting, restarting, clearing ----------

  function begin(mode) {
    const start = () => { state = { ...fresh(), mode }; editing = aiReply = null; save(); go("q/1.1"); };
    if (Object.keys(state.answers).length) ask("Start a new run?", "This replaces the answers and the plan saved in this browser.", "Start new run", start);
    else start();
  }
  const restart = () => ask("Start over?", "Your answers and plan for this goal will be erased from this browser.", "Start over",
    () => { state = fresh(); editing = aiReply = null; save(); go(""); });
  const anotherGoal = () => ask("Plan another goal?", "One run covers one goal. Your stage 1 answers stay; everything about the current goal is erased. Print or save this plan first if you want to keep it.", "Plan another goal", () => {
    const kept = {};
    stageOneIds().forEach((id) => { const k = QUESTIONS[id].key; if (state.answers[k] !== undefined) kept[k] = state.answers[k]; });
    state = { ...fresh(), mode: state.mode, rememberMood: state.rememberMood, cleared: state.cleared, answers: kept };
    editing = aiReply = null; save(); go("q/" + sequence().find((id) => QUESTIONS[id].stage > 1));
  });
  $("#clear-data").addEventListener("click", () => ask("Clear my data?", "This erases your answers, your plan, and your theme choice from this browser. It can’t be undone.", "Clear everything", () => {
    forget(STORE); forget(THEME_STORE);
    state = fresh(); editing = aiReply = null; applyTheme("daybreak", false); go(""); toast("Your data has been cleared");
  }));
  function upgrade() {
    state.mode = "full"; state.upgraded = true; editing = null; save();
    go("q/" + (missing(FULL)[0] || FULL.find((id) => !state.visited[id] && !answered(id)) || "4.5"));
  }

  // ---------- start page ----------

  function flight() {
    const stops = [[60, 292], [168, 226], [286, 176], [404, 128], [512, 70]];
    const names = D.stages.map((s) => s.title);
    return `<svg class="flight" viewBox="0 0 580 400" role="img" aria-label="A flight path through five stages: ${names.join(", ")}">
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
      started && h("div", { class: "note resume" }, h("p", {}, "You have a run in progress in this browser."),
        h("div", { class: "actions" }, link("Continue", state.last || "q/1.1", "button"), button("Start over", restart, "quiet"))),
      h("section", { class: "hero" },
        h("div", {}, h("h1", { tabindex: -1 }, "Find where your plan breaks, then fix it"),
          h("p", { class: "lede" }, "Answer a few questions about one yearly goal. You get three methods chosen by open rules, a first step for each, and a plan that fits on one page.")),
        h("div", { html: flight() })),
      h("section", { class: "choices", "aria-label": "Choose a version" },
        h("div", { class: "choice" }, h("div", { class: "count", "aria-hidden": "true" }, D.express.length), h("h2", {}, "Short version"),
          h("p", {}, "Seven questions, then your three methods. A good first look, and you can refine it with the full version later without answering again."),
          button("Start the short version", () => begin("express"))),
        h("div", { class: "choice" }, h("div", { class: "count", "aria-hidden": "true" }, FULL.length + STAGE5.length), h("h2", {}, "Full version"),
          h("p", {}, `${FULL.length} questions, your three methods, then ${STAGE5.length} more to build the plan. It takes better account of self-organization, attitude to mistakes, and past breakdowns.`),
          button("Start the full version", () => begin("full"), "quiet"))),
      h("section", { class: "section" }, h("h2", {}, "One run, one goal"),
        h("p", {}, "One person’s goals differ from each other, so the questions are about a single goal, not about you in general. For another goal, do another run.")),
      h("section", { class: "section" }, h("h2", {}, "Short or full?"),
        table(["", "Short", "Full"], [
          ["Questions before the result", String(D.express.length), String(FULL.length)],
          ["Checks your state first", "Energy and mood", "Energy, mood, interest, time, upcoming changes"],
          ["Looks at how you work", "No", "Finishing, style, reaction to mistakes"],
          ["Main obstacle", "Yes, and it always leads", "Yes, plus a second obstacle and past breakdowns"],
          ["Optional hint (M15 or M18)", "Not available", "At most one"],
          ["Plan and tasks", "Asks for your goal and weekly time first", "Goes straight to the plan"],
        ]),
        h("p", { class: "muted" }, "With random answers, the author reports that the two versions agreed on at least two of the three methods in about 94% of cases and on all three in about 60%. Repeating that check on this build gave about 92% and 55%. Real people’s answers will give different shares.")),
      h("section", { class: "section" }, h("h2", {}, "What this is not"),
        h("div", { class: "honest" },
          h("div", {}, h("h3", {}, "Not a diagnosis"), h("p", {}, "It is an aid to choosing. The two mood questions do not detect depression, and the guide does not replace a doctor’s help.")),
          h("div", {}, h("h3", {}, "Not a personality test"), h("p", {}, "It does not give you a type. It looks for the place where one specific plan breaks down.")),
          h("div", {}, h("h3", {}, "Not proven for you"), h("p", {}, "The questionnaire has not been tried on people. The points are the author’s judgment, and nothing shows that this beats giving everyone one good method."))),
        h("p", {}, link("Read what has and has not been tested", "about/how/" + G.docs.how.toc[7].id))));
  }

  // ---------- question screens ----------

  function rail(stage, planning) {
    const seq = sequence();
    const done = (s) => s < stage;
    return h("nav", { class: "rail", "aria-label": "Stages" }, h("ol", {}, D.stages.map((s) => {
      const first = s.id === 5 ? null : seq.find((id) => QUESTIONS[id].stage === s.id);
      const skipped = s.id < 5 && !first;
      const cls = s.id === stage ? "now" : done(s.id) && !skipped ? "done" : "";
      return h("li", { class: cls, "aria-current": s.id === stage && "step" },
        cls === "done" ? link(s.title, "q/" + first) : s.title,
        skipped && h("small", {}, "Full version only"),
        s.id === 5 && !planning && h("small", {}, "After your methods"));
    })));
  }

  const HINTS = {
    "1.4": () => state.mode === "express" && "This sets how many tasks fit into your 90-day plan. It does not change your methods.",
    "2.1": () => "Stuck? Finish the phrase: “On December 31 I will be able to show a friend…”",
    "2.3": () => "One run covers one goal. If you have several, say so here.",
    "2.4": () => "If the goal is mandatory and related to health or addiction, this questionnaire complements a doctor’s help but does not replace it.",
    "3.5": () => "This does not affect the choice of method. It suggests who gets your weekly report.",
    "3.6": () => "This does not affect the choice of method. It suggests what words to use for your goal (M19).",
    "4.1": () => "This is the most important answer: the method against this obstacle will be part of your result.",
    "4.5": () => "You will compare this with your result. If what worked before is not there, start with your own way.",
  };

  function moodNote(id) {
    const forgotten = !answered(id) && state.cleared[state.mode];
    const box = h("input", { type: "checkbox", checked: state.rememberMood, onchange: (e) => { state.rememberMood = e.target.checked; save(); } });
    return h("div", { class: "note small" },
      forgotten && h("p", {}, "You answered this before, but the answer was not kept. Answer again if anything has changed, or just continue."),
      h("p", {}, "Mood answers are not saved unless you allow it here, so after a refresh you may be asked again. The browser does keep the fact that you moved past this check. Mood answers never go into the AI prompt."),
      h("label", { class: "check" }, box, h("span", {}, "Remember my mood answers in this browser")));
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
    const seq = sequence();
    let i = seq.indexOf(id) + 1;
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
    const nextButton = h("button", { type: "submit", class: "button" }, editing && !planning ? "Save and return"
      : pos === seq.length - 1 ? (planning ? "Show my plan" : "Show my methods") : "Next");
    const refresh = () => nextButton.setAttribute("aria-disabled", String(!canNext()));
    const help = HINTS[id] && HINTS[id]();

    let body;
    if (planning && STAGE_FORMS[id]) body = STAGE_FORMS[id]();
    else if (isText(q)) {
      const b = bound(state.answers, q.key, { label: q.text });
      body = b.el;
    } else {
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
      else if (pos > 0) go("q/" + seq[pos - 1]);
      else go(planning ? "result" : "");
    };
    const form = h("form", { class: "question", novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      if (!canNext()) { toast("Choose an answer to continue"); return; }
      state.visited[id] = true; save(); next(id);
    } },
      h("div", { class: "progress", role: "progressbar", "aria-label": "Progress", "aria-valuemin": 1, "aria-valuemax": seq.length, "aria-valuenow": pos + 1 },
        h("i", { style: `width:${pct}%` }), h("span", { html: PLANE })),
      h("div", { class: "q-meta" }, h("span", {}, `Stage ${stage} of 5: ${D.stages[stage - 1].title}`),
        h("span", {}, planning ? `Plan step ${pos + 1} of ${seq.length}` : `Question ${pos + 1} of ${seq.length}`)),
      h("h1", { tabindex: -1 }, q.text),
      help && h("p", { class: "muted" }, help),
      h("div", { class: "body" }, body, MOOD_KEYS.includes(q.key) && moodNote(id)),
      h("div", { class: "actions" }, h("button", { type: "button", class: "button quiet", onclick: back }, "Back"), nextButton,
        optional && h("span", { class: "muted small" }, "Optional. You can leave this empty.")),
      h("div", { class: "quiz-foot small" },
        h("span", { class: "muted" }, `${state.mode === "express" ? "Short" : "Full"} version`),
        state.upgraded && !planning && textButton("Go back to my short result", () => { state.mode = "express"; state.upgraded = false; editing = null; save(); go("result"); }),
        textButton("Start over", restart)));
    form.querySelector(".progress svg").style.left = `calc(${pct}% - 14px)`;
    return h("div", { class: "view quiz" }, rail(stage, planning), form);
  }

  // ---------- stage 5 forms ----------

  const methodTip = (role) => {
    const m = selection().methods.find((x) => x.role === role);
    return h("div", { class: "note small" }, h("p", {}, h("strong", {}, `${role} method, ${nameOf(m.id)}. `), D.first_steps[m.id]));
  };
  const STAGE_FORMS = {
    "5.1": () => [field("I will know by", state.plan, "result", { placeholder: "A number, a date, or a fact" }), methodTip(ROLES[0])],
    "5.2": tasksForm,
    "5.3": () => [h("div", { class: "pair" }, field("If …", state.plan, "ifCue", { placeholder: "a moment that will definitely come" }), field("then I …", state.plan, "ifThen", { placeholder: "do this first small step" })), methodTip(ROLES[1])],
    "5.4": () => [h("div", { class: "pair" }, field("If I feel like …", state.plan, "obText", { placeholder: "putting it off" }), field("then I …", state.plan, "obThen")),
      h("p", { class: "small muted" }, "Name a specific inner cause, such as “I’ll want to put it off” or “I’ll feel ashamed of the draft”.")],
    "5.5": () => field("I will put off", state.plan, "drop"),
    "5.6": () => [h("div", { class: "pair" }, field("Skips I allow myself", state.plan, "skips", { placeholder: "1–2 a week" }), field("After a skip I", state.plan, "comeBack")), methodTip(ROLES[2])],
    "5.7": () => {
      const date = field("I review the goal on", state.plan, "date", { kind: "date" });
      const set = (iso) => { const i = date.querySelector("input"); i.value = iso; i.dispatchEvent(new Event("input")); };
      return [h("div", { class: "pair" }, field("Weekly check day", state.plan, "day", { kind: "select", options: [["", ""], ...DAYS.map((d) => [d, d])] }), date),
        h("p", { class: "small" }, "The catalog advises a quarterly review. ", textButton("Set it to 90 days from today", () => set(isoIn(90))))];
    },
  };

  const newTask = () => ({ title: "", type: "", when: "", track: "", because: "" });
  const typeOf = (t) => G.taskTypes.find((x) => x.key === t.type);
  const activeTasks = () => state.tasks.slice(0, limit());
  const parkedNote = () => {
    const n = state.tasks.length - limit();
    return n > 0 && h("div", { class: "note warn small no-print" }, h("p", {}, `Your limit is now ${limit()}, so the last ${n === 1 ? "task is" : n + " tasks are"} left out of the plan. Remove ${n === 1 ? "one you need less" : "those you need less"} to choose which stay.`));
  };

  function tasksForm() {
    const box = h("div", { class: "body", style: "margin:0" });
    const max = limit();
    if (!state.tasks.length) state.tasks.push(newTask());
    const draw = (focusLast) => {
      const why = route() === "light" ? "You are on the light route, so the plan has one task and the smallest step."
        : state.answers.time ? `With the time you have, take on up to ${max} ${max === 1 ? "task" : "tasks"}.`
          : `You have not said how much time you have, so the plan’s maximum of ${max} applies.`;
      box.replaceChildren(
        h("p", {}, why),
        state.answers.tasks_text && state.mode === "full" ? h("div", { class: "note small" }, h("p", {}, h("strong", {}, "Your answer to 2.7: "), state.answers.tasks_text)) : "",
        parkedNote() || "",
        ...state.tasks.map(card),
        state.tasks.length < max ? h("div", {}, button("Add a task", () => { state.tasks.push(newTask()); save(); draw(true); }, "quiet")) : "",
        h("details", {}, h("summary", {}, "Task types and a worked example"),
          h("div", { class: "stack", style: "margin-top:0" }, typesTable(), workoutTable())));
      if (focusLast) box.querySelectorAll(".task")[state.tasks.length - 1].querySelector("textarea").focus();
    };
    const card = (t, i) => {
      const tech = h("p", { class: "small" });
      const track = field("What I track", t, "track", {});
      const show = () => {
        const k = typeOf(t);
        tech.replaceChildren(...(k ? [h("strong", {}, `Technique ${k.technique}: `), k.technique.split(" + ").map((m) => G.methods[m]).join(" with "), `. ${k.how}.`] : ["Choose a type to see the technique."]));
        track.querySelector("textarea").placeholder = k ? k.track : "";
      };
      show();
      return h("div", { class: "task" },
        h("div", { class: "task-head" }, h("h3", {}, `Task ${i + 1}`), state.tasks.length > 1 && textButton("Remove", () => { state.tasks.splice(i, 1); save(); draw(); })),
        field("Task", t, "title"),
        h("div", { class: "pair" }, field("Type", t, "type", { kind: "select", options: [["", ""], ...G.taskTypes.map((x) => [x.key, x.name])], onchange: show }), field("When and where", t, "when")),
        tech, track,
        field("If I do this, the result will be closer, because …", t, "because", { help: "If you can’t finish this phrase, take the task out of the 90-day plan." }));
    };
    draw();
    return box;
  }
  const typesTable = () => table(["Task type", "How to recognize it", "Example", "Technique", "What to track"], G.taskTypes.map((t) => [t.name, t.how, t.example, t.technique, t.track]));
  const workoutTable = () => h("div", {}, h("p", { class: "label", style: "margin-bottom:10px" }, "Worked example: “Complete 100 workouts by December”"),
    table(["Task", "Type", "Technique", "First step"], G.workout));

  // ---------- recovery ----------

  function recoveryView() {
    return h("div", { class: "view" },
      h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, "Recovery comes first"),
        h("p", {}, "You said that your mood has been low almost every day or that almost nothing brings you joy. So the questionnaire stops here, and this guide takes the place of a yearly plan. This is not a diagnosis.")),
      h("ol", { class: "steps" }, G.recovery.map((s) => h("li", { class: /harming yourself/.test(s) && "urgent" }, s))),
      h("div", { class: "note", style: "margin-top:28px" }, h("p", {}, h("strong", {}, `${nameOf("M20")}, evidence level ${D.evidence.M20}. `), D.first_steps.M20)),
      h("div", { class: "actions no-print", style: "margin-top:28px" },
        button("Print this guide", () => window.print()),
        button("Change my stage 1 answers", () => go("q/1.1"), "quiet"),
        button("Start over", restart, "quiet")));
  }

  // ---------- result ----------

  const saidList = (keys, a) => keys.filter((k) => a[k] !== undefined).map((k) => `${quote(labelOf(k, a[k]))} (${BY_KEY[k].id})`);
  const joinAnd = (xs) => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);

  function reason(m, a) {
    if (m.via === "choice") return `You chose this yourself instead of ${nameOf(m.replaced.id)}.`;
    if (m.via === "lead") return `This will most likely suit you, because you answered ${joinAnd(saidList(m.leadKeys, a))}. The method against your main obstacle is always part of the result.`;
    if (m.via === "default") {
      const who = m.id === "M05" ? "suits a beginner" : m.id === "M16" ? "suits the light route" : "is the default for this role";
      return `None of your answers gave points to a method in this role, so the default applies: ${m.id} ${who}.`;
    }
    const keys = [...new Set([...m.because].sort((x, y) => y.points - x.points).flatMap((b) => b.keys))];
    return `This will most likely suit you, because you answered ${joinAnd(saidList(keys, a))}.`;
  }
  function points(m, a) {
    if (!m.because.length) return null;
    const tie = m.tied.length && `It tied with ${joinAnd(m.tied)} on ${m.points}. ${D.evidence[m.tied[0]] !== D.evidence[m.id] ? "The higher evidence level decided it." : "The evidence level is the same, so the lower number decided it."}`;
    return h("details", { class: "small no-print" }, h("summary", {}, `How the points add up: ${m.points}`),
      h("ul", { class: "why-list" }, m.because.map((b) => h("li", {}, `+${b.points} for ${joinAnd(saidList(b.keys, a))}`)), m.via === "lead" && h("li", {}, "Included as the lead method, whatever its points"), tie && h("li", {}, tie)));
  }
  function swapper(m, result) {
    const base = m.replaced || m;
    const id = "swap-" + m.id;
    return h("details", { class: "small no-print push" }, h("summary", {}, "Replace this method"),
      h("div", { class: "field" }, h("label", { for: id }, `Another ${m.role.toLowerCase()} method`),
        h("select", { id, onchange: (e) => { if (e.target.value === base.id) delete state.swaps[m.role]; else state.swaps[m.role] = e.target.value; save(); render(true); toast("Method replaced"); } },
          D.slots[m.role].filter((x) => x === base.id || !result.excluded[x]).map((x) => { const o = h("option", { value: x }, nameOf(x) + (x === base.id ? " (selected by the rules)" : "")); o.selected = x === m.id; return o; })),
        h("p", { class: "muted" }, "Methods your answers rule out are not listed. That choosing for yourself helps here is the author’s assumption.")));
  }
  const levelTag = (id) => h("span", { class: "tag" }, `Evidence level ${D.evidence[id]}`);

  function answersList() {
    const ids = sequence();
    return h("details", { class: "no-print" }, h("summary", {}, "Your answers"),
      h("ul", { class: "answers" }, ids.map((id) => {
        const q = QUESTIONS[id], v = state.answers[q.key];
        return h("li", {}, h("span", { class: "muted" }, `${id}. ${q.text}`), h("span", {}, v ? (isText(q) ? v : labelOf(q.key, v)) : MOOD_KEYS.includes(q.key) ? "Not kept" : "Skipped"),
          h("button", { type: "button", class: "link-button", "aria-label": `Edit answer ${id}`, onclick: () => { editing = "result"; go("q/" + id); } }, "Edit"));
      })));
  }

  function resultView() {
    const a = active(), r = selection(), light = r.route === "light";
    return h("div", { class: "view" },
      h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, "Your three methods"),
        h("p", {}, "A plan can break in three places: the goal is badly set, the action never starts, or you give up. Here is one method for each."),
        light && h("div", { class: "note" }, h("p", {}, h("strong", {}, "You are on the light route. "), "One goal, one task, the smallest step, and no hard stakes. Demanding methods (M03, M04, M13, M21) are not offered."))),
      h("div", { class: "cards" }, r.methods.map((m) => h("article", { class: "card" }, roleBlock(m.role),
        h("h2", {}, G.methods[m.id]),
        h("div", { class: "tags" }, h("span", { class: "tag" }, m.id), levelTag(m.id), m.via === "lead" && h("span", { class: "tag lead" }, "Against your main obstacle"), m.via === "choice" && h("span", { class: "tag lead" }, "Your choice")),
        h("p", {}, reason(m, a)),
        h("div", { class: "first-step" }, h("b", {}, "First step today"), D.first_steps[m.id]),
        NOTES[m.id] && NOTES[m.id]() && h("p", { class: "small" }, NOTES[m.id]()),
        points(m, a), swapper(m, r)))),
      h("div", { class: "stack" },
        r.hint && h("div", { class: "note" }, h("h3", {}, `One extra hint: ${nameOf(r.hint)}`),
          h("p", {}, `You answered ${saidList(Object.keys(D.hints.find((x) => x.method === r.hint).if), a).join("")}. ${D.first_steps[r.hint]}`), h("div", { class: "tags" }, levelTag(r.hint))),
        a.helped_text && h("div", { class: "note" }, h("h3", {}, "Compare with what worked before"),
          h("p", {}, `You wrote: ${quote(a.helped_text)}. If that does not match these methods, start with your own way.`)),
        a.must === "must" && h("div", { class: "note" }, h("p", {}, "Your goal is mandatory. If it is related to health or addiction, this guide complements a doctor’s help but does not replace it.")),
        h("div", { class: "cta no-print" }, h("div", {}, h("h2", {}, "Now build the plan"), h("p", {}, "The name of a method changes nothing until there is a first action.")),
          button(state.plan.ifCue || state.plan.result || state.madeOn ? "Continue my plan" : "Build my plan", () => go(state.madeOn ? "plan" : "q/" + planSequence()[0]))),
        state.mode === "express" && h("div", { class: "note no-print" }, h("h3", {}, "Refine this with the full version"),
          h("p", {}, "The short version skips how you work, your second obstacle, and past breakdowns. Your answers so far are kept, so you only answer the rest. The result may change."),
          h("div", {}, button("Answer the remaining questions", upgrade, "quiet"))),
        h("p", { class: "small muted" }, "The result comes from fixed rules, so the same answers always give the same methods. The points are the author’s judgment. Evidence levels run from A (ranked highest) to D and come from a separate catalog that is not included here; they describe a method in general, not its fit for you."),
        answersList(),
        h("div", { class: "actions no-print" }, link("Build a plan with AI", "prompts", "button quiet"), link("Make photos", "prompts/photo", "button quiet"), button("Print", () => window.print(), "quiet"), button("Start over", restart, "quiet"))));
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
    const p = state.plan, r = selection(), a = active(), tasks = activeTasks().filter((t) => t.title || t.type || t.when);
    const from = niceDate(isoIn(14, state.madeOn)), to = niceDate(isoIn(28, state.madeOn));
    const goal = sheetLine("By the end of the year it will be a fact that", solo("By the end of the year it will be a fact that", state.answers, "goal_text"));
    goal.classList.add("goal-line");
    return h("div", { class: "view" },
      h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, "Your one-page plan"),
        h("p", { class: "no-print" }, "Every line can be edited right here and is saved in this browser."),
        h("div", { class: "actions no-print" }, button("Print or save as PDF", () => window.print()), button("Download as text", () => download("my-plan.md", planText()), "quiet"), button("Copy", () => copy(planText()), "quiet"))),
      parkedNote(),
      h("article", { class: "sheet", "aria-label": "One-page plan" }, goal,
        a.frame && h("p", { class: "small muted no-print" }, `Wording tip (M19, evidence level ${D.evidence.M19}): you chose ${quote(labelOf("frame", a.frame))}, so write the goal in the language of ${a.frame === "growth" ? "growth" : "security"}.`),
        sheetLine("Sign of the result", solo("Sign of the result", p, "result")),
        sheetLine("Why this matters to me", solo("Why this matters to me", p, "why")),
        sheetLine("My three methods", h("div", { class: "trio" }, r.methods.map((m) => h("div", {}, h("span", {}, m.role), h("strong", {}, nameOf(m.id))))), r.hint && h("p", { class: "small" }, `Hint: ${nameOf(r.hint)}`)),
        sheetLine("For this I will put off", solo("For this I will put off", p, "drop")),
        sheetLine("First step", part("If", p, "ifCue"), part("then I", p, "ifThen")),
        sheetLine("My inner obstacle", solo("My inner obstacle", p, "obText"), part("If it shows up, then I", p, "obThen")),
        sheetLine("Allowed skips", solo("Allowed skips", p, "skips"), part("After a skip I", p, "comeBack")),
        sheetLine("I check every week", part("Day", p, "day", { kind: "select", options: [["", ""], ...DAYS.map((d) => [d, d])] }), part("The report goes to", p, "reportTo")),
        sheetLine("A scene from an ordinary day", part("I am doing", p, "sceneDo"), part("What gets in my way is", p, "sceneBlock"), part("I handle it like this:", p, "sceneCope")),
        sheetLine("I review the goal", solo("I review the goal on", p, "date", { kind: "date" }), h("p", { class: "small" }, "Options: continue, change, let go and replace.", a.must === "must" && " This goal is mandatory, so change the way or make the step smaller instead of letting go.")),
        h("div", {}, h("h3", { style: "margin-bottom:12px" }, `Tasks for 90 days (up to ${limit()})`),
          tasks.length ? table(["Task", "Type", "Technique", "When and where", "What I track"], tasks.map((t) => { const k = typeOf(t) || {}; return [t.title, k.name || "", k.technique || "", t.when, t.track || k.track || ""]; }))
            : h("p", { class: "muted" }, "No tasks yet."),
          tasks.some((t) => t.title && !t.because.trim()) && h("p", { class: "small no-print", style: "margin-top:12px" }, "Some tasks have no “because”. If you can’t say how a task brings the result closer, take it out."),
          h("p", { class: "no-print", style: "margin-top:12px" }, link("Edit tasks", "q/5.2"))),
        h("p", { class: "small" }, `Check how it is going between ${from} and ${to}: did I use the method, am I doing more of the actions that matter, what got in the way?`)),
      h("section", { class: "section no-print" }, h("h2", {}, "After 2–4 weeks"), h("p", {}, `Come back between ${from} and ${to} and answer three questions.`), reviewForm()),
      h("section", { class: "section no-print" }, h("h2", {}, "What next?"),
        h("div", { class: "actions" }, link("Build a plan with AI", "prompts", "button quiet"), link("Make photos", "prompts/photo", "button quiet"), link("Back to my methods", "result", "button quiet"), button("Plan another goal", anotherGoal, "quiet"), button("Start over", restart, "quiet"))));
  }

  function reviewForm() {
    const v = state.review, out = h("div", { role: "status" });
    const yesNo = [["", ""], ["yes", "Yes"], ["no", "No"]];
    const advise = () => {
      let msg = null;
      if (v.used === "no") msg = [h("p", {}, "Simplify the first step before you change anything else."), h("div", {}, link("Edit the first step", "q/5.3"))];
      else if (v.used === "yes" && v.more === "no") msg = [h("p", {}, "You used the method but nothing has shifted. Go back to question 4.1 and change the method."),
        h("div", {}, textButton("Go to question 4.1", () => { editing = "result"; go("q/4.1"); }))];
      else if (v.used === "yes" && v.more === "yes") msg = [h("p", {}, "It is working. Keep going until your review date.")];
      out.replaceChildren(...(msg ? [h("div", { class: "note" }, msg)] : []));
    };
    advise();
    return h("div", { class: "review" }, h("div", { class: "pair" },
      field("Did I use the method?", v, "used", { kind: "select", options: yesNo, onchange: advise }),
      field("Am I doing more of the actions that matter?", v, "more", { kind: "select", options: yesNo, onchange: advise })),
      field("What got in the way?", v, "blocked"), out);
  }

  function planText() {
    const p = state.plan, r = selection(), x = (s) => (s || "").trim() || "______";
    const cell = (s) => (s || "").replace(/\s+/g, " ").replace(/\|/g, "\\|").trim() || " ";
    const rows = activeTasks().filter((t) => t.title || t.type || t.when).map((t) => { const k = typeOf(t) || {}; return `| ${[t.title, k.name, k.technique, t.when, t.track || k.track].map(cell).join(" | ")} |`; });
    return [
      "# My one-page plan", "",
      `- **By the end of the year it will be a fact that:** ${x(state.answers.goal_text)}`,
      `- **Sign of the result:** ${x(p.result)}`,
      `- **Why this matters to me:** ${x(p.why)}`,
      `- **My three methods:** ${r.methods.map((m) => `${m.role.toLowerCase()} ${nameOf(m.id)}`).join(", ")}`,
      ...(r.hint ? [`- **Hint:** ${nameOf(r.hint)}`] : []),
      `- **For this I will put off:** ${x(p.drop)}`,
      `- **If** ${x(p.ifCue)}, **then I** ${x(p.ifThen)}`,
      `- **My inner obstacle:** ${x(p.obText)}. **If it shows up, then I** ${x(p.obThen)}`,
      `- **Allowed skips:** ${x(p.skips)}. **After a skip I:** ${x(p.comeBack)}`,
      `- **I check every week:** day ${x(p.day)}, the report goes to ${x(p.reportTo)}`,
      `- **A scene from an ordinary day:** I am doing ${x(p.sceneDo)}, what gets in my way is ${x(p.sceneBlock)}, I handle it like this: ${x(p.sceneCope)}`,
      `- **I review the goal:** date ${x(niceDate(p.date))}. Options: continue, change, let go and replace`, "",
      "| Task for 90 days | Type | Technique | When and where | What I track |", "|---|---|---|---|---|", ...(rows.length ? rows : ["| | | | | |"]), "",
      "**After 2–4 weeks:** did I use the method, am I doing more of the actions that matter, what got in the way?", "",
      "**First steps**", "", ...r.methods.map((m) => `- ${nameOf(m.id)} (evidence level ${D.evidence[m.id]}): ${D.first_steps[m.id]}`), "",
    ].join("\n");
  }

  // ---------- prompts ----------

  const fill = (tpl, values) => tpl.replace(/\{\{([\w.]+)\}\}/g, (_, k) => values[k]);
  const NA = "not answered";
  function planPrompt() {
    const a = active(), p = state.plan, r = selection();
    const say = (k) => (a[k] ? labelOf(k, a[k]) : NA), text = (k) => (a[k] || "").trim() || NA, x = (s) => (s || "").trim() || NA;
    const tasks = activeTasks().filter((t) => t.title).map((t) => { const k = typeOf(t); return `${t.title.trim()} (type: ${k ? k.name.toLowerCase() : NA}; when and where: ${x(t.when)}; tracking: ${t.track.trim() || (k ? k.track : NA)})`; }).join("; ");
    const why = p.why.trim() && p.why.trim() !== labelOf("motivation", a.motivation) ? `${a.motivation ? say("motivation") + "; " : ""}${p.why.trim()}` : say("motivation");
    return fill(D.prompts.plan, {
      route: r.route === "light" ? "Light" : "Standard", goal_text: text("goal_text"), motivation: why,
      goal_type: say("goal_type"), must: a.must ? (a.must === "must" ? "Mandatory" : "Can be given up") : `mandatory or not: ${NA}`, experience: say("experience"),
      tasks_text: text("tasks_text"), frame: say("frame"), ob: say("ob"), helped_text: text("helped_text"),
      methods: r.methods.map((m) => `${m.role}: ${nameOf(m.id)}`).join("; ") + `; hint: ${r.hint ? nameOf(r.hint) : "none"}`,
      task_limit: String(limit()),
      plan_answers: ["", `5.1 Sign of the result: ${x(p.result)}`, `5.2 Tasks: ${tasks || NA}`, `5.3 First step: if ${x(p.ifCue)}, then I ${x(p.ifThen)}`,
        `5.4 Inner obstacle: if I feel like ${x(p.obText)}, then I ${x(p.obThen)}`, `5.5 I will put off: ${x(p.drop)}`,
        `5.6 Allowed skips: ${x(p.skips)}; after a skip I: ${x(p.comeBack)}`, `5.7 Weekly check: ${x(p.day)}; the report goes to: ${x(p.reportTo)}; goal review: ${x(niceDate(p.date))}`].join("\n"),
    });
  }

  const PORTRAIT_LINE = "Use the attached portrait of me to preserve my features, skin texture and proportions.";
  function photoPrompt(v, portrait) {
    const x = (s) => (s || "").trim() || "[fill this in]";
    const text = fill(D.prompts.photo, { "goal.title": x(v.goal), "first_step.action": x(v.action), "first_step.when_where": x(v.when), scene: x(v.scene) });
    return portrait ? text : text.replace(PORTRAIT_LINE, "Do not show my face.");
  }

  // Checks from “How to turn it into HTML”: valid JSON, same methods, tasks within the limit.
  function checkReply(raw) {
    let j;
    try { j = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch (e) { return { ok: false, lines: ["✗ This is not valid JSON: " + e.message] }; }
    if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, lines: ["✗ Expected one JSON object."] };
    const r = selection(), want = r.methods.map((m) => m.id), lines = ["✓ The JSON is valid."];
    let ok = true;
    const check = (good, yes, no) => { ok = ok && good; lines.push((good ? "✓ " + yes : "✗ " + no)); };
    const got = Array.isArray(j.methods) ? j.methods.map((m) => String((m && m.id) || "").slice(0, 3)) : [];
    check(want.every((id) => got.includes(id)) && got.every((id) => want.includes(id) || id === r.hint), "The methods are unchanged.", `The methods changed. Expected ${want.join(", ")}, got ${got.join(", ") || "none"}.`);
    const tasks = Array.isArray(j.tasks) ? j.tasks : null;
    check(!!tasks && tasks.length <= limit(), `The number of tasks is within your limit of ${limit()}.`, tasks ? `There are ${tasks.length} tasks, but your limit is ${limit()}.` : "The list of tasks is missing.");
    if (tasks) check(tasks.every((t) => t && G.taskTypes.some((k) => k.key === t.type)), "Every task has a known type.", "A task has an unknown type.");
    const guessed = Array.isArray(j.suggested_fields) ? j.suggested_fields : [];
    lines.push(guessed.length ? "Check what the AI assumed: " + guessed.map((g) => (typeof g === "string" ? g : JSON.stringify(g))).join("; ") : "The AI listed no assumptions of its own. Check for them anyway.");
    lines.push("Check yourself: is the goal written in your words?");
    return { ok, lines, json: j };
  }

  function shareBlock(getText, file, what) {
    const pre = h("pre", { tabindex: 0, "aria-label": "Exact text of the prompt" });
    const agree = h("input", { type: "checkbox" });
    const copyB = button("Copy the prompt", () => copy(getText())), saveB = button("Download the prompt", () => download(file, getText()), "quiet");
    const sync = () => { copyB.disabled = saveB.disabled = !agree.checked; };
    agree.addEventListener("change", sync); sync();
    const refresh = () => { pre.textContent = getText(); agree.checked = false; sync(); };
    refresh();
    return { refresh, node: h("div", { class: "stack", style: "margin-top:0" }, h("p", { class: "label" }, "This is exactly what you would share"), pre,
      h("label", { class: "check" }, agree, h("span", {}, what)), h("div", { class: "actions" }, copyB, saveB)) };
  }

  function promptsView(focusPhoto) {
    const p = state.plan;
    const scene = [p.sceneDo && `I am doing this: ${p.sceneDo}.`, p.sceneBlock && `What gets in my way: ${p.sceneBlock}.`, p.sceneCope && `I handle it like this: ${p.sceneCope}.`].filter(Boolean).join(" ");
    const v = { goal: state.answers.goal_text || "", action: p.ifThen, when: p.ifCue, scene };
    if (aiReply) takeReply(aiReply);
    function takeReply(j) {
      const s = (o, k) => (o && typeof o[k] === "string" ? o[k] : "");
      v.goal = s(j.goal, "title") || v.goal; v.action = s(j.first_step, "action") || v.action; v.when = s(j.first_step, "when_where") || v.when; v.scene = s(j, "scene") || v.scene;
    }
    const plan = shareBlock(planPrompt, "ai-plan-prompt.txt", "I have read this text and agree to share it with an AI service I choose myself.");
    let portrait = false;
    const photo = shareBlock(() => photoPrompt(v, portrait), "photo-prompt.txt", "I have read this text and agree to share it with an image service I choose myself.");
    const photoFields = h("div", { class: "stack", style: "margin-top:0" });
    const drawFields = () => {
      const f = (label, key) => {
        const id = "photo-" + key;
        const t = h("textarea", { id, rows: 1, oninput: (e) => { v[key] = e.target.value; grow(t); photo.refresh(); } }); t.value = v[key];
        return h("div", { class: "field" }, h("label", { for: id }, label), t);
      };
      photoFields.replaceChildren(h("div", { class: "pair" }, f("Goal", "goal"), f("Action", "action")), h("div", { class: "pair" }, f("Time and place", "when"), f("Scene", "scene")));
    };
    drawFields();

    const reply = h("textarea", { id: "ai-reply", class: "tall", placeholder: "Paste the JSON here" });
    const out = h("div", { role: "status" });
    const check = () => {
      const res = checkReply(reply.value);
      aiReply = res.ok ? res.json : null;
      out.replaceChildren(h("div", { class: "note" + (res.ok ? "" : " warn") }, h("ul", { class: "checks-out" }, res.lines.map((l) => h("li", {}, l))),
        res.ok && h("p", {}, "The photo prompt below now uses this reply.")));
      if (res.ok) { takeReply(res.json); drawFields(); photo.refresh(); }
    };

    return h("div", { class: "view" },
      h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, "Optional prompts"),
        h("p", {}, "Your plan works without this step. The guide only prepares text: it does not contact any AI or image service. What you do with the text is up to you."),
        h("div", { class: "actions" }, link("Back to my methods", "result", "button quiet"), link("My plan", "plan", "button quiet"))),
      h("section", { class: "prompt", style: "margin-top:0" }, h("h2", {}, "A plan from your answers"),
        h("p", {}, "The AI writes up the plan. The methods are already chosen by the rules, and the prompt tells it not to replace them."),
        h("div", { class: "note small" }, h("p", {}, "Your answers about mood and interest are not in this text. Everything you typed yourself is included word for word, so look it over for anything private.")),
        plan.node,
        h("h3", {}, "Check the AI’s reply"),
        h("div", { class: "field" }, h("label", { for: "ai-reply" }, "The reply is checked here in your browser and is not saved"), reply),
        h("div", {}, button("Check the reply", check, "quiet")), out),
      h("section", { class: "prompt", id: "photo" }, h("h2", { tabindex: -1 }, "Two photographs of an ordinary step"),
        h("p", {}, "The photos show the next step, not the final success. Put them where the action begins, next to your if–then phrase, and keep whichever viewpoint feels closer to you. The photo is a reminder of the step but does not replace it."),
        h("p", { class: "muted" }, "The studies behind this looked at imagination, not at AI photographs. That is why the photos are optional and earn no points."),
        photoFields,
        h("label", { class: "check" }, h("input", { type: "checkbox", onchange: (e) => { portrait = e.target.checked; photo.refresh(); } }),
          h("span", {}, "I will attach my own portrait in the service I use. This guide never asks for it. Leave this off, and the prompt asks for your face not to be shown.")),
        photo.node));
  }

  // ---------- methods library and documents ----------

  const USED_AS = { M15: "Hint after mistakes", M18: "Hint about announcing", M19: "Wording of the goal", M20: "Recovery route" };
  function methodsView() {
    const list = h("div", { class: "library" }), filters = ["All", ...ROLES, "Other"];
    const bar = h("div", { class: "filters", role: "group", "aria-label": "Filter by role" });
    const show = (f) => {
      bar.replaceChildren(...filters.map((x) => h("button", { type: "button", "aria-pressed": String(x === f), onclick: () => { show(x); bar.children[filters.indexOf(x)].focus(); } }, x)));
      list.replaceChildren(...Object.keys(G.methods).filter((id) => f === "All" || (E.roleOf(id) || "Other") === f).map((id) =>
        h("article", { class: "card" }, h("div", { class: "tags" }, h("span", { class: "tag" }, id), levelTag(id), h("span", { class: "tag" }, E.roleOf(id) || USED_AS[id])),
          h("h3", {}, G.methods[id]), h("p", {}, D.first_steps[id]))));
    };
    show("All");
    return h("div", { class: "view" }, h("div", { class: "page-head" }, h("h1", { tabindex: -1 }, "All 21 methods"),
      h("p", {}, "Each method with its evidence level and what to do today. Full descriptions are in a separate catalog that is not part of this guide.")),
      bar, list,
      h("p", { style: "margin-top:24px" }, "For a mandatory goal, M16 means “change the way or make the step smaller”, not “let it go”. Choose M13 only if you want to yourself."),
      h("section", { class: "section" }, h("h2", {}, "Examples of results"), h("p", {}, "These come from the same rules the questionnaire uses."), table(["Situation", ...ROLES, "Hint"], G.examples)),
      h("section", { class: "section" }, h("h2", {}, "Which technique for which task"), h("p", {}, "A goal answers “what will become a fact”; a task answers “what I do”. One goal can contain tasks of different types."), typesTable(), workoutTable()));
  }

  function docsView(which) {
    const doc = G.docs[which];
    const prose = h("div", { class: "prose", html: doc.html });
    return h("div", { class: "view docs" },
      h("nav", { class: "toc no-print", "aria-label": "Documents" },
        h("div", { class: "doc-tabs" }, Object.entries(G.docs).map(([k, d]) => h("a", { href: "#/about/" + k, "aria-current": k === which && "page" }, d.title))),
        h("ul", {}, doc.toc.map((t) => h("li", {}, link(t.title, `about/${which}/${t.id}`)))),
        h("p", { class: "small muted", style: "margin-top:18px" }, "Research links open an outside website, and only when you click them.")),
      prose);
  }

  // ---------- themes ----------

  function applyTheme(id, remember = true) {
    const t = THEMES.find((x) => x[0] === id) || THEMES[0];
    document.documentElement.dataset.theme = t[0];
    $("#theme-name").textContent = t[1];
    if (remember) keep(THEME_STORE, t[0]);
  }
  $("#theme-button").addEventListener("click", () => {
    const d = $("#theme-dialog"), now = document.documentElement.dataset.theme;
    d.replaceChildren(h("div", { class: "dialog-head" }, h("h2", { id: "theme-title" }, "Choose a theme"), button("Done", () => d.close(), "quiet")),
      h("div", { class: "theme-grid", role: "radiogroup", "aria-labelledby": "theme-title" }, THEMES.map(([id, name, about]) =>
        h("label", { class: "theme-card" }, h("input", { type: "radio", name: "theme", value: id, checked: id === now, onchange: () => applyTheme(id) }),
          h("span", { class: "mini", "data-theme": id, "aria-hidden": "true" }, h("b", {}, "Three methods"), h("span", {}, "I can’t get started"), h("i", {}, "Next")),
          h("span", { class: "theme-label" }, h("b", {}, name), h("small", {}, about))))));
    d.showModal();
    d.querySelector("input:checked").focus();
  });

  // ---------- router ----------

  function view(parts) {
    const [page, arg, anchor] = parts;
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
    document.title = (h1 && parts[0] ? h1.textContent + " · " : "") + "Blog Plane Guide";
    if (stay === true) { scrollTo(0, y); return; }
    const target = parts[0] === "about" && parts[2] ? document.getElementById(parts[2]) : parts[1] === "photo" ? $("#photo h2") : null;
    if (target) { target.scrollIntoView(); target.focus({ preventScroll: true }); } else {
      scrollTo(0, 0);
      if (!first && h1) h1.focus({ preventScroll: true });
    }
    first = false;
  }
  $("#skip").addEventListener("click", (e) => { e.preventDefault(); main.focus(); main.scrollIntoView(); });
  // Clearing the data in one tab clears it in every other open tab too.
  addEventListener("storage", (e) => {
    if (e.key === STORE && e.newValue === null) { forget(STORE); state = fresh(); editing = aiReply = null; go(""); }
  });
  addEventListener("hashchange", () => render());
  applyTheme(recall(THEME_STORE), false);
  render();
})();
