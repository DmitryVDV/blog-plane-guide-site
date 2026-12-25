// Selection engine. Pure functions, no DOM. Every rule comes from a generated
// dataset; the default dataset is selected before this file is loaded.
(function (root) {
  "use strict";
  function forGuide(G) {
    const D = G.data;
    const ROLES = Object.keys(D.slots); // Stable indices: goal 0, action 1, follow-through 2

    const QUESTIONS = {};
    D.stages.forEach((s) => s.questions.forEach((q) => { QUESTIONS[q.id] = { ...q, stage: s.id }; }));
    const BY_KEY = {};
    Object.values(QUESTIONS).forEach((q) => { BY_KEY[q.key] = q; });

    // A condition value is either one answer or a list of accepted answers.
    const hit = (want, got) => got !== undefined && (Array.isArray(want) ? want.includes(got) : want === got);
    const all = (cond, a) => Object.entries(cond).every(([k, v]) => hit(v, a[k]));
    const any = (cond, a) => Object.entries(cond).some(([k, v]) => hit(v, a[k]));
    const roleOf = (id) => ROLES.find((r) => D.slots[r].includes(id)) || null;
    const branch = (spec, a) =>
      typeof spec === "string" ? { method: spec } : spec.find((c) => c.default || all(c.if, a));

    // Routes are listed in priority order: recovery, then light, then the default.
    function route(a) {
      return D.routes.find((r) => r.default || any(r.any, a)).id;
    }

    // Answer 1.4 sets the 90-day limit; the light route always means one task.
    // Without an answer (short version) the plan table's own three rows are the cap.
    function taskLimit(a) {
      if (route(a) === "light") return 1;
      return D.task_limit[a.time] || Math.max(...Object.values(D.task_limit));
    }

    function score(a) {
      const points = {}, because = {}, excluded = {};
      D.rules.forEach((rule) => {
        if (!all(rule.if, a)) return;
        const keys = Object.keys(rule.if);
        Object.entries(rule.add).forEach(([id, n]) => {
          points[id] = (points[id] || 0) + n;
          (because[id] = because[id] || []).push({ keys, points: n });
        });
        rule.exclude.forEach((id) => { (excluded[id] = excluded[id] || []).push(...keys); });
      });
      return { points, because, excluded };
    }

    // Highest points, then stronger evidence (A before D), then the lower number.
    function compare(points) {
      return (x, y) =>
        (points[y] || 0) - (points[x] || 0) ||
        D.evidence[x].localeCompare(D.evidence[y]) ||
        x.localeCompare(y);
    }

    function select(a) {
      if (route(a) === "recovery") return null;
      if (!a.ob) throw new Error("Question 4.1 is required to select methods");
      const s = score(a);
      const leadRule = branch(D.lead[a.ob], a);
      const lead = leadRule.method;
      const methods = ROLES.map((role) => {
        if (roleOf(lead) === role) {
          return { role, id: lead, via: "lead", leadKeys: ["ob", ...Object.keys(leadRule.if || {})], points: s.points[lead] || 0, because: s.because[lead] || [], tied: [] };
        }
        const ranked = D.slots[role].filter((id) => !s.excluded[id]).sort(compare(s.points));
        const top = ranked[0];
        const best = (top && s.points[top]) || 0;
        if (!best) return { role, id: branch(D.defaults[role], a).method, via: "default", points: 0, because: [], tied: [] };
        return {
          role, id: top, via: "score", points: best, because: s.because[top],
          tied: ranked.filter((id) => id !== top && s.points[id] === best),
        };
      });
      const hint = D.hints.find((h) => all(h.if, a));
      return { route: route(a), lead, methods, hint: hint ? hint.method : null, ...s };
    }

    return { ROLES, QUESTIONS, BY_KEY, route, taskLimit, score, select, roleOf, forGuide };
  }
  root.Engine = forGuide(root.GUIDE);
})(globalThis);
