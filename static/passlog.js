/* What joined and what left the Pass list since the last day you looked.
   The list itself is worked out fresh at every update; this only remembers, on this device,
   which symbols were on it, so the app can tell you what changed. No page code in here, so it
   can be tested with Node (tests/js/passlog.test.cjs). */
(function (root) {
  "use strict";

  /* rec = { day, ok, base, baseDay }: today's list, and the list of the last earlier day. */
  function update(rec, symbols, day) {
    const ok = [...symbols];
    if (!rec || !Array.isArray(rec.ok)) return { day, ok, base: ok, baseDay: null };
    if (rec.day === day) return { ...rec, ok };
    return { day, ok, base: rec.ok, baseDay: rec.day };
  }

  function changes(rec) {
    const ok = new Set(rec.ok), base = new Set(rec.base);
    return { since: rec.baseDay, joined: rec.ok.filter((s) => !base.has(s)), left: rec.base.filter((s) => !ok.has(s)) };
  }

  const api = { update, changes };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PassLog = api;
})(typeof window !== "undefined" ? window : globalThis);
