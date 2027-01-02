/* Stock Analyst front end: plain JavaScript, hash routes, talks to /api. */
(function () {
  "use strict";
  const C = window.Charts;
  const app = document.getElementById("app");
  const state = { watch: new Set(), reports: {}, status: null };

  /* ================================================================ helpers */
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isNum = (v) => typeof v === "number" && isFinite(v);
  const CCY = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", CNY: "¥", HKD: "HK$", CAD: "C$", AUD: "A$", NZD: "NZ$", SGD: "S$", INR: "₹", KRW: "₩", TWD: "NT$", CHF: "CHF ", SEK: "SEK ", NOK: "NOK ", DKK: "DKK ", BRL: "R$", MXN: "MX$", ZAR: "R", ILS: "₪" };
  const fmtN = (v, d = 2) => (isNum(v) ? v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");
  const fmtPct = (v, d = 1, sign = false) => (isNum(v) ? (sign && v > 0 ? "+" : "") + (v * 100).toFixed(d) + "%" : "–");
  const fmtX = (v, d = 1) => (isNum(v) ? v.toFixed(d) + "x" : "–");
  function compact(v, d = 2) {
    if (!isNum(v)) return "–";
    const a = Math.abs(v);
    if (a >= 1e12) return (v / 1e12).toFixed(d) + "T";
    if (a >= 1e9) return (v / 1e9).toFixed(d) + "B";
    if (a >= 1e6) return (v / 1e6).toFixed(d) + "M";
    if (a >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return v.toFixed(d);
  }
  function money(v, ccy, d = 2) {
    if (!isNum(v)) return "–";
    if (ccy === "GBp" || ccy === "GBX") return fmtN(v, d) + "p";
    if (ccy === "ZAc") return fmtN(v, d) + "c";
    const sym = CCY[ccy] ?? (ccy ? ccy + " " : "");
    return (v < 0 ? "-" : "") + sym + fmtN(Math.abs(v), d);
  }
  function moneyC(v, ccy) {
    if (!isNum(v)) return "–";
    if (ccy === "GBp" || ccy === "GBX") return compact(v) + "p";
    const sym = CCY[ccy] ?? (ccy ? ccy + " " : "");
    return (v < 0 ? "-" : "") + sym + compact(Math.abs(v));
  }
  const pad = (n) => String(n).padStart(2, "0");
  function fmtDate(iso) {
    if (!iso) return "–";
    const [y, m, d] = iso.slice(0, 10).split("-");
    return d ? `${d}/${m}/${y}` : iso;
  }
  function fmtDateTime(iso) {
    if (!iso) return "–";
    const t = new Date(iso);
    if (isNaN(t)) return iso;
    return `${pad(t.getDate())}/${pad(t.getMonth() + 1)}/${t.getFullYear()} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
  }
  const chg = (p) => (isNum(p) ? `<span class="chg ${p >= 0 ? "up" : "down"} num">${fmtPct(p, 2, true)}</span>` : `<span class="chg num">–</span>`);
  const zoneSlug = (label) => String(label || "").toLowerCase().replace(/\s+/g, "-");
  function verdictChip(v, big = false) {
    if (!v) return "";
    return `<span class="chip zone zone-${zoneSlug(v.label)}${big ? " big" : ""}"><i></i>${esc(v.label)}</span>`;
  }
  /* "12% below fair value $50.00", or "10.3 times fair value $66.08" when it is far above. */
  function gapText(vd, fv, ccy) {
    const ratio = 1 - vd.discount, val = money(fv, ccy);
    if (ratio >= 2) return `${ratio.toFixed(1)} times fair value ${val}`;
    return `${fmtPct(Math.abs(vd.discount), 0)} ${vd.discount >= 0 ? "below" : "above"} fair value ${val}`;
  }
  const zoneText = (v) => (v ? `<div class="faint"><i class="zdot zone-${zoneSlug(v.label)}"></i> ${esc(v.label)}</div>` : "");

  /* line icons, drawn on a 24 x 24 grid */
  const ICONS = {
    settings: '<path d="M4 7h7M17 7h3M4 17h3M13 17h7"/><circle cx="14" cy="7" r="2.6"/><circle cx="10" cy="17" r="2.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    back: '<path d="m14.5 5-7 7 7 7"/>', next: '<path d="m9.5 5 7 7-7 7"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7"/>', cross: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>', dash: '<path d="M6 12h12"/>',
    alert: '<path d="M12 4 2.8 20h18.4z"/><path d="M12 10v4.5M12 17.3v.1"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    list: '<path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20M4 6.5h.1M4 12h.1M4 17.5h.1"/>',
    table: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M3.5 10h17M9.5 5v14"/>',
    pie: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5V12l6 6"/>',
  };
  const icon = (name, small) => `<svg class="i${small ? " s" : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

  /* ---------------------------------------------------------- core parameters
     Six parameters, always in this order. The limits and wording come from the server
     (config.py CORE_*), so a changed limit shows everywhere without touching this file. */
  const RULES = [
    { id: "trailing_pe", short: "P/E", why: "Share price divided by the profit of the last 12 months. Lower means you pay less for profit already earned." },
    { id: "forward_pe", short: "Forward P/E", why: "Share price divided by the profit analysts expect next. Shows whether growth will make today's price look fair." },
    { id: "debt_to_equity", short: "Debt/Equity", why: "What the company owes compared with what its shareholders own. Lower is safer." },
    { id: "eps_growth", short: "EPS growth", why: "How much analysts expect earnings per share to grow in the next fiscal year." },
    { id: "peg", short: "PEG", why: "Trailing P/E divided by expected growth. Checks that the growth is worth the price." },
    { id: "market_cap", short: "Market cap", why: "The value of all shares together, in US dollars. Leaves out small, riskier companies." },
  ];
  // scale of each parameter's track (market cap on a log scale: $100M to $5T)
  const SCALE = {
    trailing_pe: { lo: 0, hi: 50 }, forward_pe: { lo: 0, hi: 30 }, debt_to_equity: { lo: 0, hi: 1 },
    eps_growth: { lo: -0.2, hi: 0.5 }, peg: { lo: 0, hi: 3 }, market_cap: { lo: 8, hi: 12.7, log: true },
  };
  function trackPos(id, v) {
    const s = SCALE[id];
    if (!s || !isNum(v)) return null;
    const x = s.log ? Math.log10(Math.max(v, 1)) : v;
    return Math.max(0, Math.min(100, ((x - s.lo) / (s.hi - s.lo)) * 100));
  }
  const ruleCls = (p) => (p === true ? "y" : p === false ? "n" : "na");
  const ruleWord = (p) => (p === true ? "passes" : p === false ? "fails" : "no data");
  const mark = (p) => `<span class="mark ${ruleCls(p)}" role="img" aria-label="${ruleWord(p)}">${icon(p === true ? "check" : p === false ? "cross" : "dash")}</span>`;
  function joinNames(names) {
    if (names.length <= 1) return names.join("");
    return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }
  const nb = (t) => esc(t).replace(/ /g, "&nbsp;");   // keep "< 25" on one line
  const coreMarks = (core) => (core && (core.marks || core.checks)) || [];
  const stockUrl = (sym) => `#/stock/${encodeURIComponent(sym)}`;

  /* ---- economic moat: a castle keep with a wide ring of water, a narrow one, or none */
  const MOATS = {
    Wide: { label: "Wide moat", short: "Wide", cls: "wide", url: "wide", what: "Strong signs of a lasting advantage over rivals, held for at least 6 years." },
    Narrow: { label: "Narrow moat", short: "Narrow", cls: "narrow", url: "narrow", what: "Some signs of an advantage, but smaller, less steady or not yet proven for long enough." },
    None: { label: "No moat", short: "None", cls: "none", url: "none", what: "The figures show no lasting advantage." },
  };
  const NOT_RATED = { label: "Moat not rated", short: "Not rated", cls: "na", what: "Too few years of figures to judge." };
  const moatOf = (rating) => MOATS[rating] || NOT_RATED;
  function moatIcon(rating, size = 18) {
    const k = moatOf(rating).cls;
    const water = { wide: [9.2, 5], narrow: [7.8, 2.1], na: [7.8, 1.7] }[k];
    return `<svg class="moaticon ${k}" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${water
      ? `<circle class="water" cx="12" cy="12" r="${water[0]}" stroke-width="${water[1]}"/>` : ""}${k !== "na"
      ? `<path class="keep"${k === "none" ? ' transform="translate(-7.2 -7.2) scale(1.6)"' : ""} d="M8.4 15.6V8.4h2v1.7h.6V8.4h2v1.7h.6V8.4h2v7.2z"/>` : ""}</svg>`;
  }
  const moatTag = (rating, word = "label") => `<span class="moat ${moatOf(rating).cls}">${moatIcon(rating)}${moatOf(rating)[word]}</span>`;
  /* Lists: funds and stocks that could not be analysed have no moat to show. */
  const moatOfRow = (w) => (w.moat && !isFundType(w.type) ? moatTag(w.moat) : "");
  const moatKey = () => `<ul class="rulelist">${[...Object.keys(MOATS), ""].map((k) => `<li>${moatIcon(k, 32)}<div style="flex:1"><b>${moatOf(k).label}</b><p>${moatOf(k).what}</p></div></li>`).join("")}</ul>`;
  const isFundType = (t) => t === "ETF" || t === "MUTUALFUND";

  /* The result in one line: "Ok, all six pass" or "Not Ok, missing Forward P/E". */
  function resultLine(core) {
    if (!core) return "";
    if (core.status === "ok") return `<span class="v-ok">Ok</span>, all six pass`;
    const parts = [];
    if ((core.missing || []).length) parts.push("missing " + esc(joinNames(core.missing)));
    if ((core.no_data || []).length) parts.push("no data for " + esc(joinNames(core.no_data)));
    return `<span class="${(core.missing || []).length ? "v-not" : "v-na"}">Not Ok</span>, ${parts.join("; ")}`;
  }

  /* The ring: one arc per parameter, clockwise from the top. A thick green arc passes, a thin red
     one fails, a thin grey one has no data. All six green: a tick; otherwise the number that pass. */
  const ARCS = Array.from({ length: 6 }, (_, i) => {
    const at = (deg) => { const t = ((deg - 90) * Math.PI) / 180; return `${(50 + 41 * Math.cos(t)).toFixed(2)},${(50 + 41 * Math.sin(t)).toFixed(2)}`; };
    return `M${at(i * 60 + 5)}A41,41 0 0 1 ${at(i * 60 + 55)}`;
  });
  function ring(core, size = 46) {
    const marks = coreMarks(core);
    const ok = core && core.status === "ok";
    const label = core ? `${core.passed} of ${core.total} core parameters pass` : "Not checked";
    return `<svg class="ring" viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="${esc(label)}">${ARCS.map((d, i) =>
      `<path class="${marks[i] ? ruleCls(marks[i].passed) : "na"}" style="--k:${i}" pathLength="100" d="${d}"/>`).join("")}${ok
      ? `<path class="tick" style="--k:6" pathLength="100" d="m33 51.5 12 12 23-25"/>` : `<text x="50" y="62">${core ? core.passed : "–"}</text>`}</svg>`;
  }
  /* Key: the same ring with only one arc lit. */
  const ringKey = (i, size = 32) => `<svg class="ring" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">${ARCS.map((d, j) => `<path class="${i === j ? "here" : "off"}" d="${d}"/>`).join("")}</svg>`;
  const ringFull = (size) => ring({ status: "ok", passed: 6, total: 6, marks: RULES.map(() => ({ passed: true })) }, size);

  function toast(msg) {
    const t = document.createElement("div");
    t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }
  const spinner = (msg) => `<div class="spinner"></div>${msg ? `<div class="loading">${esc(msg)}</div>` : ""}`;

  /* ================================================================ GitHub version (snapshot) */
  // On GitHub Pages there is no server: data comes from files built by GitHub Actions,
  // encrypted with your passphrase (AES-256-GCM, key from PBKDF2-SHA256).
  const STATIC = window.SA_STATIC || null;
  const fileSafe = (sym) => String(sym).toUpperCase().replace(/[^A-Z0-9.\-]/g, "_");
  const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const memo = new Map();

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("analyst", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idbDo(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const req = fn(db.transaction("kv", mode).objectStore("kv"));
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  const keyGet = () => idbDo("readonly", (s) => s.get("key")).catch(() => null);
  const keySet = (k) => idbDo("readwrite", (s) => s.put(k, "key")).catch(() => null);
  const keyDel = () => idbDo("readwrite", (s) => s.delete("key")).catch(() => null);

  /* GitHub connection: the access token is kept only on this device, encrypted with a
     random key that can't be read back (non-extractable), both in IndexedDB. */
  async function ghStore(token) {
    let k = await idbDo("readonly", (s) => s.get("ghKey")).catch(() => null);
    if (!k) {
      k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      await idbDo("readwrite", (s) => s.put(k, "ghKey"));
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(token));
    await idbDo("readwrite", (s) => s.put({ iv, ct }, "ghToken"));
  }
  async function ghLoad() {
    try {
      const k = await idbDo("readonly", (s) => s.get("ghKey"));
      const t = await idbDo("readonly", (s) => s.get("ghToken"));
      if (!k || !t) return null;
      const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: t.iv }, k, t.ct);
      const login = await idbDo("readonly", (s) => s.get("ghLogin")).catch(() => "");
      return { api: window.GH.client(STATIC.repo, new TextDecoder().decode(pt), STATIC.branch), login };
    } catch (e) { return null; }
  }
  async function ghForget() {
    for (const k of ["ghToken", "ghKey", "ghLogin"]) await idbDo("readwrite", (s) => s.delete(k)).catch(() => null);
    state.gh = null;
  }
  /* Run a GitHub change from the app, then follow the update until the new snapshot is live. */
  async function ghDo(label, fn) {
    try {
      const r = await fn(state.gh.api);
      if (r && r.changed === false) { toast("No change needed"); return false; }
      toast(`${label}. Updating your app… about 2 minutes`);
      watchUpdate();
      return true;
    } catch (e) {
      if (e.status === 401) { await ghForget(); }
      toast(e.message);
      return false;
    }
  }
  async function watchUpdate() {
    if (state.updating) return;
    const since = Date.now() - 90000;
    state.updating = { since: Date.now() };
    const before = (await fetchJSON("data/meta.json").catch(() => ({}))).built_at;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      for (let i = 0; i < 48; i++) {                         // up to ~12 minutes
        await sleep(15000);
        if (state.updating && !state.updating.done) {
          const run = await state.gh.api.latestRun().catch(() => null);
          if (run && new Date(run.created_at).getTime() >= since && run.status === "completed") {
            if (run.conclusion !== "success") { toast("The update failed on GitHub. Open Settings → Update now to try again."); return; }
            state.updating.done = true;                     // build finished; now wait for Pages to serve it
          }
        }
        if (state.updating.done) {
          const meta = await fetchJSON("data/meta.json").catch(() => ({}));
          if (meta.built_at && meta.built_at !== before) {
            memo.clear(); toast("Your app is updated"); route(); return;
          }
        }
      }
      toast("Still updating on GitHub. Pull down to reload in a few minutes.");
    } finally { state.updating = null; }
  }

  async function deriveKey(pass, meta) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64d(meta.salt), iterations: meta.iterations, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);   // not extractable: the key can't be read back
  }
  async function decryptText(key, enc) {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(enc.iv) }, key, b64d(enc.ct));
    return new TextDecoder().decode(pt);
  }
  async function fetchJSON(url) {
    const r = await fetch(url, { cache: "no-store" });
    if (r.status === 404) { const e = new Error("not found"); e.notFound = true; throw e; }
    if (!r.ok) throw new Error(`Could not load data (${r.status})`);
    return r.json();
  }
  async function loadEnc(name) {
    if (memo.has(name)) return memo.get(name);
    const enc = await fetchJSON(`data/${name}.json.enc`);
    let data;
    try { data = JSON.parse(await decryptText(state.key, enc)); }
    catch (e) { await keyDel(); state.key = null; showUnlock("The passphrase has changed. Please enter the new one."); throw new Error("Locked"); }
    memo.set(name, data);
    return data;
  }
  async function loadStock(sym) {
    try { return await loadEnc("stock/" + fileSafe(sym)); }
    catch (e) {
      if (!e.notFound) throw e;
      const err = new Error(`${sym} is not in your watchlist or portfolio yet, so it hasn't been analysed. Add it on GitHub and it will be ready about 2 minutes later.`);
      err.addable = sym;
      throw err;
    }
  }
  function sliceHistory(h, period) {
    const y1 = (h && h["1y"]) || [];
    if (period === "1mo") return y1.slice(-22);
    if (period === "6mo") return y1.slice(-126);
    return (h && h[period]) || y1;
  }
  async function staticSearch(q) {
    const term = q.trim().toUpperCase();
    if (!memo.has("tickers")) memo.set("tickers", await fetchJSON("data/tickers.json").catch(() => []));
    const analysed = new Set((await loadEnc("status")).symbols || []);
    const tick = memo.get("tickers");
    const hits = [];
    const add = (sym, name, exch) => { if (!hits.some((h) => h.symbol === sym)) hits.push({ symbol: sym, name, exchange: exch, type: "EQUITY", analysed: analysed.has(sym) }); };
    for (const s of analysed) if (s.includes(term)) add(s, "In your app", "");
    for (const [t, n, x] of tick) if (t === term) add(t, n, x);
    for (const [t, n, x] of tick) { if (hits.length >= 15) break; if (t.startsWith(term) || (term.length >= 3 && (n || "").toUpperCase().includes(term))) add(t, n, x); }
    if (!hits.length && /^[A-Z0-9^][A-Z0-9.\-^=]{0,14}$/.test(term)) add(term, "Not in the SEC list (foreign listing or ETF?)", "");
    return hits;
  }
  async function staticApi(path, opts) {
    if (((opts && opts.method) || "GET").toUpperCase() !== "GET") throw new Error("In the GitHub version, changes are made on GitHub.");
    const [p, qs] = path.split("?");
    const params = new URLSearchParams(qs || "");
    let m;
    if (p === "/dashboard") return loadEnc("dashboard");
    if (p === "/watchlist") return loadEnc("watchlist");
    if (p === "/pass") return loadEnc("pass");
    if (p === "/news") return loadEnc("news");
    if (p === "/portfolio") return loadEnc("portfolio");
    if (p === "/portfolio/transactions") return loadEnc("transactions");
    if (p === "/status") return loadEnc("status");
    if (p === "/search") return staticSearch(params.get("q") || "");
    if ((m = p.match(/^\/stock\/([^/]+)\/history$/))) {
      const r = await loadStock(decodeURIComponent(m[1]));
      return { points: sliceHistory(r.histories, params.get("period") || "1y") };
    }
    if ((m = p.match(/^\/stock\/([^/]+)$/))) return loadStock(decodeURIComponent(m[1]));
    throw new Error("Not available in the GitHub version.");
  }

  function showUnlock(msg) {
    setTab("");
    paint(true);
    app.innerHTML = `
      <header class="panel draw"><div class="bar">${brand}</div>
        <h1>Unlock your research</h1>
        <p class="say">Your watchlist, portfolio and analysis are encrypted. Only your passphrase opens them.</p></header>
      <div class="card" style="margin-top:16px">
        ${msg ? `<p class="warn small" style="margin-top:0">${esc(msg)}</p>` : ""}
        <form id="unlock"><div class="field" style="margin-top:0"><label for="pp">Passphrase</label><input id="pp" type="password" autocomplete="current-password"></div>
        <button class="btn block" id="go" type="submit">Unlock</button></form>
        <div id="uerr" role="alert"></div>
        <p class="faint" style="margin-bottom:0">It is the one you saved on GitHub as SITE_PASSPHRASE. This device then keeps an unlock key that can't be read back, never the passphrase, until you tap Forget in Settings.</p></div>`;
    app.querySelector("#unlock").onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = app.querySelector("#go"), out = app.querySelector("#uerr");
      btn.disabled = true; btn.textContent = "Unlocking…";
      try {
        const meta = await fetchJSON("data/meta.json");
        const key = await deriveKey(app.querySelector("#pp").value, meta);
        if (await decryptText(key, meta.check) !== "stock-analyst-ok") throw new Error();
        state.key = key; await keySet(key); memo.clear(); route();
      } catch (e) {
        out.innerHTML = '<p class="bad">That passphrase does not open your data. Please try again.</p>';
        btn.disabled = false; btn.textContent = "Unlock";
      }
    };
  }

  function githubSheet(kind, sym = "") {
    const gh = `https://github.com/${STATIC.repo}`;
    const edit = (f) => `${gh}/edit/${STATIC.branch}/stock-app/github/${f}`;
    const today = new Date().toISOString().slice(0, 10);
    const k = {
      watch: { title: sym ? `Add or remove ${sym}` : "Change your watchlist",
        text: "Your watchlist is the file watchlist.txt on GitHub: one ticker per line. Tap the pencil, add or delete the line, then tap Commit changes. The app updates about 2 minutes later.",
        copy: sym, link: edit("watchlist.txt"), btn: "Open watchlist on GitHub" },
      trade: { title: "Add or change trades",
        text: "Your trades are the file portfolio.csv on GitHub: one trade per line as date,symbol,buy/sell,shares,price,fee,currency. Tap the pencil, add the line, then Commit changes. The app updates about 2 minutes later.",
        copy: `${today},${sym || "MSFT"},buy,10,100.00,0,USD`, link: edit("portfolio.csv"), btn: "Open trades on GitHub" },
      import: { title: "Import from Interactive Brokers",
        text: "Upload your IBKR CSV statement (Activity Statement or Flex Query) into the ibkr folder on GitHub, named by date, e.g. 2026-12-14.csv. The newest file is used. The app updates about 2 minutes later.",
        link: `${gh}/upload/${STATIC.branch}/stock-app/github/ibkr`, btn: "Upload statement on GitHub" },
      refresh: { title: "Update the app now",
        text: `The app updates by itself every day around ${clockTimes(STATIC.update_times_utc)}, and about 2 minutes after you change a file. To update right now, open the workflow, tap Run workflow, then the green Run workflow button.`,
        link: `${gh}/actions/workflows/publish-app.yml`, btn: "Open the update on GitHub" },
    }[kind];
    sheet(`<h2>${esc(k.title)}</h2><p class="muted small">${esc(k.text)}</p>
      <p style="font-size:14px"><a href="#/settings" onclick="document.querySelector('.sheet-bg')?.remove()">Tip: connect GitHub in Settings</a> to do this right inside the app.</p>
      ${k.copy ? `<div class="formula" style="white-space:normal;word-break:break-all">${esc(k.copy)}</div><button class="btn secondary block" id="cp">Copy this line</button>` : ""}
      <a class="btn block" style="margin-top:8px" href="${esc(k.link)}" target="_blank" rel="noopener">${esc(k.btn)}</a>
      <p class="faint">Opens GitHub in Safari (sign in to GitHub there once).</p>`, (el) => {
      const cp = el.querySelector("#cp");
      if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(k.copy); toast("Copied"); } catch (e) { toast("Copy not allowed; select the text instead"); } };
    });
  }

  async function api(path, opts = {}) {
    if (STATIC) return staticApi(path, opts);
    const r = await fetch("/api" + path, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...opts });
    if (r.status === 401) { showLogin(); throw new Error("Access key required"); }
    if (!r.ok) {
      let msg = r.statusText;
      try { msg = (await r.json()).detail || msg; } catch (e) { /* not json */ }
      throw new Error(msg);
    }
    return r.json();
  }
  const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });
  const del = (path) => api(path, { method: "DELETE" });

  function sheet(html, onMount) {
    const bg = document.createElement("div");
    bg.className = "sheet-bg";
    bg.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
    bg.addEventListener("click", (e) => { if (e.target === bg) bg.remove(); });
    document.body.appendChild(bg);
    if (onMount) onMount(bg.querySelector(".sheet"), () => bg.remove());
    return bg;
  }

  function showLogin() {
    if (document.querySelector(".login-sheet")) return;
    sheet(`<div class="login-sheet"><h2>Access key</h2><p class="muted">This app is protected. Enter the key set in APP_ACCESS_KEY.</p>
      <div class="field"><input id="k" type="password" autocomplete="current-password"></div>
      <button class="btn block" id="go">Unlock</button></div>`, (el, close) => {
      el.querySelector("#go").onclick = async () => {
        try { await post("/login", { key: el.querySelector("#k").value }); close(); route(); } catch (e) { toast("Wrong key"); }
      };
    });
  }

  async function loadWatch() {
    try {
      const rows = await api("/watchlist");
      state.watch = new Set(rows.map((r) => r.symbol));
      return rows;
    } catch (e) { return null; }
  }
  function starBtn(btn, on) {
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", on);
  }
  async function toggleWatch(sym, btn) {
    if (STATIC) {
      if (!state.gh) return githubSheet("watch", sym);
      const adding = !state.watch.has(sym);
      const ok = await ghDo(adding ? `Added ${sym}` : `Removed ${sym}`,
        (api) => (adding ? api.addWatch(sym) : api.removeWatch(sym)));
      if (ok) {
        if (adding) state.watch.add(sym); else state.watch.delete(sym);
        if (btn) { starBtn(btn, adding); }
      }
      return ok;
    }
    try {
      if (state.watch.has(sym)) { await del("/watchlist/" + encodeURIComponent(sym)); state.watch.delete(sym); toast(`Removed ${sym}`); }
      else { await post("/watchlist", { symbol: sym }); state.watch.add(sym); toast(`Added ${sym} to watchlist`); }
      if (btn) starBtn(btn, state.watch.has(sym));
    } catch (e) { toast(e.message); }
  }

  /* ================================================================ router */
  function setTab(name) {
    document.querySelectorAll(".tabbar a").forEach((a) => {
      a.classList.toggle("active", a.dataset.tab === name);
      if (a.dataset.tab === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
  }
  /* Browser bar colour: the green panel's on screens that open with it, else the page's. */
  function paint(panel) {
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      m.dataset.page ??= m.content;
      m.content = panel ? (m.media.includes("dark") ? "#0f4031" : "#0d3b2e") : m.dataset.page;
    });
  }
  async function route() {
    const h = location.hash.replace(/^#/, "") || "/";
    const parts = h.split("/").filter(Boolean);
    window.scrollTo(0, 0);
    paint(false);
    if (STATIC && !state.key) return showUnlock();
    try {
      if (parts[0] === "stock" && parts[1]) { setTab(""); return await viewStock(decodeURIComponent(parts[1]).toUpperCase()); }
      if (parts[0] === "watchlist") { setTab("watchlist"); return await viewWatchlist(parts[1]); }
      if (parts[0] === "pass") { setTab("pass"); return await viewPass(); }
      if (parts[0] === "portfolio") { setTab("home"); return await viewPortfolio(); }
      if (parts[0] === "news") { setTab("news"); return await viewNews(); }
      if (parts[0] === "search") { setTab("watchlist"); return viewSearch(); }
      if (parts[0] === "settings") { setTab("home"); return await viewSettings(); }
      setTab("home"); return await viewHome();
    } catch (e) {
      if (e.message === "Locked") return;      // unlock screen already shown
      paint(false);
      app.innerHTML = `<div class="empty">${icon("alert")}<h2>This page could not load</h2><p>${esc(e.message)}</p><button class="btn" onclick="location.reload()">Try again</button></div>`;
    }
  }
  window.addEventListener("hashchange", route);
  const go = (path) => { location.hash = path; };

  /* ================================================================ install guide */
  // Shown on an iPhone/iPad until the app is opened from its Home Screen icon.
  function installCard() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || location.search.includes("install=1");
    const installed = window.navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
    let hidden = false;
    try { hidden = localStorage.getItem("hideInstall") === "1"; } catch (e) { /* private mode */ }
    if (!ios || installed || hidden) return "";
    const step = (n, html) => `<li><span class="n">${n}</span><span>${html}</span></li>`;
    return `<div class="card ask" id="installcard">
      <div class="spread"><h2 style="margin:0">Add Analyst to your Home Screen</h2>
        <button class="linkbtn" id="hideinstall">Hide</button></div>
      <ol class="steps">
        ${step(1, "This page must be open in the <b>Safari app</b> (blue compass icon). If you see <b>Done</b> in the top-left corner, you are inside another app: tap the <b>compass</b> icon at the bottom to open in Safari.")}
        ${step(2, "Tap <b>•••</b> at the right end of the address bar, then <b>Share</b>. (Older layout: tap the Share icon, a square with an arrow up.)")}
        ${step(3, "<b>Swipe the sheet up</b> to see all actions, then tap <b>Add to Home Screen</b>. Not there? Scroll to the bottom, tap <b>Edit Actions…</b>, tap the green <b>+</b> next to Add to Home Screen, then <b>Done</b>.")}
        ${step(4, "Keep <b>Open as Web App</b> switched on and tap <b>Add</b>. Then open the new <b>Analyst</b> icon.")}
      </ol>
      <p class="faint" style="margin-bottom:0">Use a normal Safari tab, not Private Browsing.</p></div>`;
  }

  /* US market open/closed, worked out on the phone (correct even when the data is a snapshot). */
  function marketNow() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    const mins = (+parts.hour % 24) * 60 + +parts.minute;
    return { open: !["Sat", "Sun"].includes(parts.weekday) && mins >= 570 && mins < 960, time: `${parts.hour}:${parts.minute}` };
  }
  const nextBuild = (builtAt) => GH.nextUpdate(Date.now(), builtAt, STATIC.update_times_utc);
  /* ["02:00", "14:00"] in UTC -> "09:00 and 21:00" on this device's clock. */
  const clockTimes = (timesUtc) => (timesUtc || []).map((t) => fmtDateTime(`2027-01-01T${t}:00Z`).slice(11)).sort().join(" and ");

  /* ================================================================ dashboard */
  const weekday = (d) => d.toLocaleDateString("en-GB", { weekday: "long" });
  const brand = `<div class="brand">${ringFull(28)}Analyst</div>`;
  /* When the figures were worked out, and when that happens next. */
  function timesLine(checkedAt, st) {
    const next = STATIC ? nextBuild(st?.built_at || checkedAt).toISOString() : st?.daily_refresh?.next_run_utc;
    return `${checkedAt ? `<span>Checked ${fmtDateTime(checkedAt)}</span>` : ""}${next ? `<span>Next check ${fmtDateTime(next)}</span>` : ""}`;
  }
  function headline(pl) {
    if (!pl.total) return "Add your first stock";
    if (!pl.ok_count) return pl.near.length ? "No stock passes all six today" : "No stock passes all six yet";
    return `${pl.ok_count} of your ${pl.total} stocks ${pl.ok_count === 1 ? "passes" : "pass"} all six`;
  }

  async function viewHome() {
    paint(true);
    app.innerHTML = `<header class="panel"><div class="bar">${brand}</div><h1>Good to see you</h1><p class="say">Loading your stocks and the markets.</p></header>${spinner()}`;
    const [d, st] = await Promise.all([api("/dashboard"), api("/status").catch(() => null)]);
    const pl = d.pass;
    setBadge(pl);
    state.watchCount = d.watch_count;
    const mk = marketNow();
    const wall = [...pl.ok, ...pl.near, ...pl.other].slice(0, 10);
    const tiles = d.markets.map((m) => `<div><div class="t">${esc(m.name)}</div>
        <div class="v">${m.symbol === "^TNX" ? (isNum(m.price) ? m.price.toFixed(2) + "%" : "–") : fmtN(m.price, m.price > 1000 ? 0 : 2)}</div>${chg(m.change_pct)}</div>`).join("");
    const t = d.portfolio.totals;
    const port = t.value > 0
      ? `<a class="card" style="display:block;color:inherit" href="#/portfolio"><div class="spread"><h2 style="margin:0">Portfolio</h2><span class="go muted">${icon("next", true)}</span></div>
          <div class="bigfig" style="margin-top:6px">${money(t.value, t.currency)}</div>
          <div class="row small" style="gap:18px;margin-top:4px"><span><span class="muted">Today</span> ${chg(t.day_change_pct)}</span><span><span class="muted">Total</span> ${chg(t.gain_pct)}</span></div></a>`
      : `<a class="item" style="background:var(--card);border-radius:var(--r);margin-top:12px" href="#/portfolio"><span class="etf">${icon("pie")}</span><div class="main"><div class="sym">Portfolio</div><div class="why" style="margin:0">Add trades or import a statement to follow what you own</div></div><span class="go">${icon("next", true)}</span></a>`;
    app.innerHTML = `
      <header class="panel draw">
        <div class="bar">${brand}<a class="iconbtn" href="#/search" aria-label="Find a stock">${icon("search")}</a><a class="iconbtn" href="#/settings" aria-label="Settings">${icon("settings")}</a></div>
        <h1>${headline(pl)}</h1>
        <p class="say">${pl.total ? "Each ring is a stock. Each of its six parts is one of your core parameters." : "Search for a company to see at once whether it passes your six core parameters."}</p>
        ${wall.length ? `<div class="wall">${wall.map((w) => `<a href="${stockUrl(w.symbol)}">${ring(w.core, 54)}<span>${esc(w.symbol)}</span></a>`).join("")}</div>
        <a class="btn block" href="#/pass">${pl.ok_count ? "See the stocks that pass" : "See what is missing"}</a>`
          : `<a class="btn block" style="margin-top:20px" href="#/search">Find a stock</a>`}
        <div class="stand"><span><i class="dot ${mk.open ? "on" : ""}"></i>US market ${mk.open ? "open" : "closed"}</span>${timesLine(pl.checked_at, st)}</div>
      </header>
      ${installCard()}
      <div class="strip" role="group" aria-label="Markets">${tiles}</div>
      ${pl.near.length ? `<section class="section"><div class="head"><h2>One step away</h2><a class="linkbtn" href="#/watchlist/table">Compare all</a></div>
        <div class="list">${pl.near.slice(0, 3).map(rowNear).join("")}</div></section>` : ""}
      ${moatSection(pl)}
      ${d.undervalued.length ? `<section class="section"><div class="head"><h2>Cheapest against fair value</h2></div>
        <p class="faint">Fair value is the lower of two estimates: discounted cash flow and the Graham formula.</p>
        <div class="list">${d.undervalued.map(rowValue).join("")}</div></section>` : ""}
      ${d.movers.length ? `<section class="section"><div class="head"><h2>Biggest moves</h2></div>
        <div class="list">${d.movers.map((w) => rowFigure(w, chg(w.change_pct), money(w.price, w.currency))).join("")}</div></section>` : ""}
      <section class="section">${port}</section>
      <section class="section">${dataCard(st)}</section>
      <p class="faint">Prices from Yahoo Finance, may be delayed 15-20 min. Financials from SEC EDGAR filings where available. Model output for research, not advice.</p>`;
    const hide = app.querySelector("#hideinstall");
    if (hide) hide.onclick = () => {
      try { localStorage.setItem("hideInstall", "1"); } catch (e) { /* ignore */ }
      app.querySelector("#installcard")?.remove();
    };
    bindActions(app);
    const btn = app.querySelector("#refreshall");
    if (btn) btn.onclick = async () => {
      btn.disabled = true; btn.textContent = "Refreshing…";
      try {
        const r = await post("/refresh-all", {});
        toast(r.started ? `Refreshing ${r.count} stocks from SEC and Yahoo…` : r.message);
      } catch (e) { toast(e.message); }
      setTimeout(() => { if ((location.hash || "#/") === "#/") viewHome(); }, 15000);
    };
  }

  /* Your stocks by economic moat; each row opens the watchlist with only those stocks. */
  function moatSection(pl) {
    const all = [...pl.ok, ...pl.near, ...pl.other, ...pl.unchecked].filter((w) => w.moat);
    if (!all.length) return "";
    const rows = Object.entries(MOATS).map(([k, m]) => {
      const mine = all.filter((w) => w.moat === k).map((w) => w.symbol);
      const inner = `${moatIcon(k, 44)}<div class="main"><div class="sym">${m.label}</div><div class="why">${mine.length ? esc(mine.join(", ")) : "None of your stocks"}</div></div>
        <div class="right"><div class="price">${mine.length}</div></div>`;
      return mine.length ? `<a class="item ringed" href="#/watchlist/${m.url}">${inner}<span class="go">${icon("next", true)}</span></a>` : `<div class="item ringed">${inner}</div>`;
    }).join("");
    const rest = all.filter((w) => !MOATS[w.moat]).map((w) => w.symbol);
    return `<section class="section"><div class="head"><h2>Economic moat</h2></div>
      <p class="faint">How well a company is protected from rivals, estimated from up to 10 years of its figures.${rest.length ? ` Not rated, too few years: ${esc(rest.join(", "))}.` : ""}</p>
      <div class="list">${rows}</div></section>`;
  }

  /* ================================================================ pass */
  /* The number on the Pass tab. */
  function setBadge(pl) {
    const b = document.getElementById("passbadge");
    if (!b || !pl) return;
    b.textContent = pl.ok_count;
    b.classList.toggle("hidden", !pl.ok_count);
  }
  const nyDay = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(iso ? new Date(iso) : new Date());
  /* Compare with the list of the last earlier day, remembered on this device only. */
  async function passChanges(pl) {
    const look = async () => {
      const rec = window.PassLog.update(await idbDo("readonly", (s) => s.get("passLog")), pl.ok.map((w) => w.symbol), nyDay(pl.checked_at));
      await idbDo("readwrite", (s) => s.put(rec, "passLog"));
      return window.PassLog.changes(rec);
    };
    // storage can be refused (private mode) or slow: then the page simply opens without this note
    return Promise.race([look().catch(() => null), new Promise((r) => setTimeout(() => r(null), 800))]);
  }
  function movesBox(ch, pl) {
    if (!ch || !ch.since) return "";
    const why = (sym) => {
      const w = [...pl.near, ...pl.other].find((x) => x.symbol === sym);
      if (w) return `now missing ${esc(joinNames(w.core.missing))}`;
      return pl.unchecked.some((x) => x.symbol === sym) ? "could not be checked" : "no longer in your watchlist";
    };
    const link = (sym) => `<a href="${stockUrl(sym)}"><b>${esc(sym)}</b></a>`;
    const lines = [];
    if (ch.joined.length) lines.push(`<p><b class="good">Joined</b> ${joinNames(ch.joined.map(link))}</p>`);
    for (const s of ch.left) lines.push(`<p><b class="bad">Left</b> ${link(s)}, ${why(s)}</p>`);
    return `<div class="moves">${lines.length ? `<p class="faint">Since ${fmtDate(ch.since)}</p>${lines.join("")}` : `<p class="muted">No change since ${fmtDate(ch.since)}.</p>`}</div>`;
  }
  function passCard(w, isNew) {
    const vd = w.verdict;
    return `<a class="passcard" href="${stockUrl(w.symbol)}">
      <div class="top">${ring(w.core, 58)}
        <div class="main"><div class="sym">${esc(w.symbol)}${isNew ? '<span class="chip good">New</span>' : ""}</div><div class="name">${esc(w.name)}</div></div>
        <div style="text-align:right"><div class="price">${money(w.price, w.currency)}</div>${chg(w.change_pct)}</div></div>
      <dl class="six">${coreMarks(w.core).map((c, i) => `<div><dt>${esc(RULES[i].short)}</dt><dd>${esc(c.display)}</dd></div>`).join("")}</dl>
      <div class="foot"><div class="facts">${moatTag(w.moat)}
        <span class="fact">${vd ? `<i class="zdot zone-${zoneSlug(vd.label)}"></i>${esc(vd.label)}: ${gapText(vd, w.fair_value, w.currency)}` : "Fair value not estimated"}</span></div><span class="go">${icon("next", true)}</span></div></a>`;
  }

  async function viewPass() {
    paint(true);
    const top = (h1, say, rest = "") => `<header class="panel draw"><div class="bar"><div class="brand">Pass</div><a class="iconbtn" href="#/search" aria-label="Add a stock">${icon("plus")}</a></div><h1>${h1}</h1><p class="say">${say}</p>${rest}</header>`;
    app.innerHTML = top("Checking your stocks", "Comparing every stock in your watchlist with your six core parameters.") + spinner();
    const [pl, st] = await Promise.all([api("/pass"), api("/status").catch(() => null)]);
    setBadge(pl);
    const ch = pl.total ? await passChanges(pl) : null;
    const isNew = new Set(ch ? ch.joined : []);
    const say = pl.total ? "Worked out again twice a day. A watchlist stock joins when it passes all six core parameters and leaves when it stops." : "Stocks from your watchlist appear here by themselves as soon as they pass all six core parameters.";
    const empty = pl.total
      ? `<div class="empty">${ring((pl.near[0] || pl.other[0] || {}).core, 72)}<h2>Nothing passes right now</h2><p>${pl.near.length ? `${esc(pl.near[0].symbol)} comes closest. ` : ""}This page fills itself as soon as a stock in your watchlist meets all six.</p></div>`
      : `<div class="empty">${ringFull(72)}<h2>Your watchlist is empty</h2><p>Add stocks to your watchlist and the ones that pass show up here.</p><a class="btn" href="#/search">Find a stock</a></div>`;
    app.innerHTML = `
      ${top(headline(pl), say, `<div class="stand">${timesLine(pl.checked_at, st)}</div>`)}
      ${movesBox(ch, pl)}
      ${pl.ok.length ? `<section class="draw" aria-label="Stocks that pass">${pl.ok.map((w) => passCard(w, isNew.has(w.symbol))).join("")}</section>` : empty}
      ${pl.unchecked.length ? `<section class="section"><div class="head"><h2>Could not be checked</h2></div>
        <p class="muted small">Some figures were missing at the last check, so these are neither in nor out. They are tried again at the next one.</p>
        <div class="list">${pl.unchecked.map(rowSummary).join("")}</div></section>` : ""}
      ${pl.near.length ? `<section class="section"><div class="head"><h2>One step away</h2></div>
        <div class="list">${pl.near.map(rowNear).join("")}</div></section>` : ""}
      ${pl.other.length ? `<a class="btn secondary block" style="margin-top:14px" href="#/watchlist/not">See all ${pl.near.length + pl.other.length + pl.unchecked.length} that do not pass</a>` : ""}
      <section class="section"><div class="head"><h2>The six core parameters</h2></div>
        <p class="muted small">All six must pass. A value exactly on the limit does not.</p>
        <div class="card" style="padding-top:4px;padding-bottom:4px">${ruleList(pl.rules)}</div></section>
      <p class="faint">Earnings, debt and growth from SEC filings and Yahoo Finance; every stock page lists its sources. A research screen, not advice.</p>`;
  }

  /* ================================================================ news */
  /* "Today 12:32", "Yesterday 05:37", else the date; filings carry a date only. */
  function newsTime(iso) {
    if (iso.length === 10) return fmtDate(iso);
    const t = new Date(iso), day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const ago = Math.round((day(new Date()) - day(t)) / 864e5);
    return ago === 0 || ago === 1 ? `${ago ? "Yesterday" : "Today"} ${pad(t.getHours())}:${pad(t.getMinutes())}` : fmtDateTime(iso);
  }
  /* One story can be the main news of several stocks: show it once, with all their tickers. */
  function stories(rows) {
    const by = new Map();
    for (const r of rows) {
      if (!r.headline) continue;
      const s = by.get(r.headline.url) || { ...r.headline, major: false, stocks: [] };
      s.major = s.major || r.headline.major;
      s.stocks.push(r);
      by.set(r.headline.url, s);
    }
    return [...by.values()];
  }
  const storyRow = (s) => `<article class="story${s.major ? " major" : ""}">
      <div class="who">${s.stocks.map((r) => `<a href="${stockUrl(r.symbol)}" aria-label="${esc(r.name)}"><b>${esc(r.symbol)}</b>${isNum(r.change_pct) ? chg(r.change_pct) : ""}</a>`).join("")}</div>
      <a class="hl" href="${esc(/^https?:\/\//.test(s.url) ? s.url : "#/news")}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>
      <div class="src">${esc(s.source)}, ${newsTime(s.published)}</div></article>`;
  const tickerLinks = (rows) => `<div class="tickers">${rows.map((r) => `<a href="${stockUrl(r.symbol)}" aria-label="${esc(r.name)}">${esc(r.symbol)}</a>`).join("")}</div>`;

  async function viewNews() {
    const top = `<div class="topbar"><h1>News</h1><a class="iconbtn" href="#/search" aria-label="Find a stock">${icon("search")}</a></div>`;
    app.innerHTML = top + spinner("Loading the headlines");
    const [d, st] = await Promise.all([api("/news"), api("/status").catch(() => null)]);
    if (!d.total) {
      app.innerHTML = `${top}<div class="empty">${ringFull(72)}<h2>Your watchlist is empty</h2><p>Add a stock and its most important headline appears here, twice a day.</p><a class="btn" href="#/search">Find a stock</a></div>`;
      return;
    }
    const all = stories(d.rows), major = all.filter((s) => s.major), rest = all.filter((s) => !s.major);
    const quiet = d.rows.filter((r) => !r.headline && !r.failed), failed = d.rows.filter((r) => r.failed);
    const section = (h2, body, note = "") => `<section class="section"><div class="head"><h2>${h2}</h2></div>${note ? `<p class="muted small">${note}</p>` : ""}${body}</section>`;
    app.innerHTML = `
      ${top}
      <p class="muted" style="margin:0">One headline for each stock in your watchlist: the one most likely to move its price.</p>
      <div class="newstimes">${timesLine(d.checked_at, st)}</div>
      ${major.length ? section("Most important", `<div class="list">${major.map(storyRow).join("")}</div>`) : ""}
      ${rest.length ? section(major.length ? "Smaller news" : "Latest headlines", `<div class="list">${rest.map(storyRow).join("")}</div>`, major.length ? "" : "Nothing that looks big enough to move a price much.") : ""}
      ${quiet.length ? section("No important news", tickerLinks(quiet), `Only opinion pieces or nothing at all in the last ${d.max_age_days} days.`) : ""}
      ${failed.length ? section("Could not be loaded", tickerLinks(failed), "Tried again at the next check.") : ""}
      <p class="faint">Headlines from ${esc(joinNames(d.sources))}. ${d.failed_sources.length ? `${esc(joinNames(d.failed_sources))} could not be reached at this check. ` : ""}The app picks them with fixed rules: what happened, who reports it, how many report it and how new it is. It can miss something, so check before you act on it. Tap a headline to read it at its source; some ask for a subscription.</p>`;
  }

  /* ================================================================ settings */
  async function viewSettings() {
    if (STATIC) {
      const st = await api("/status");
      const newPass = "https://github.com/settings/personal-access-tokens/new";
      const ghCard = state.gh
        ? `<div class="card"><div class="spread"><h2 style="margin:0">GitHub connection</h2><span class="chip good">Connected</span></div>
            <p class="muted small">Signed in as <b>@${esc(state.gh.login || "you")}</b>. Adding stocks and trades, importing IBKR statements and "Update now" happen right here in the app.</p>
            <p class="faint">The pass is stored only on this iPhone, encrypted. To cancel it everywhere: github.com → Settings → Developer settings → Fine-grained tokens.</p>
            <button class="btn secondary block" id="ghoff">Disconnect GitHub on this device</button></div>`
        : `<div class="card"><div class="spread"><h2 style="margin:0">GitHub connection</h2><span class="chip">Not connected</span></div>
            <p class="muted small">Connect once to add stocks and trades and start updates right inside the app, with no GitHub pages. You need a GitHub "pass" (fine-grained access token) that only works for your sp-analysis repository.</p>
            <ol style="font-size:14px;padding-left:20px;margin:8px 0">
              <li>Tap <b>Create the pass on GitHub</b> below (sign in if asked).</li>
              <li><b>Token name:</b> Stock Analyst app. <b>Expiration:</b> 1 year.</li>
              <li><b>Repository access:</b> Only select repositories → <b>sp-analysis</b>.</li>
              <li><b>Permissions</b> → Repository permissions: <b>Contents</b> = Read and write, <b>Actions</b> = Read and write.</li>
              <li>Tap <b>Generate token</b>, then <b>copy</b> it.</li>
              <li>Come back here, paste it below and tap <b>Connect</b>.</li>
            </ol>
            <a class="btn secondary block" href="${newPass}" target="_blank" rel="noopener">Create the pass on GitHub</a>
            <div class="field" style="margin-top:12px"><label for="ghtok">Paste your pass</label>
              <input id="ghtok" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="github_pat_…"></div>
            <button class="btn block" id="ghon">Connect</button><div id="ghout" style="margin-top:8px"></div>
            <p class="faint">Stored only on this iPhone, encrypted; never published. It can only change files in sp-analysis and start its update.</p></div>`;
      app.innerHTML = `
        <div class="topbar"><a class="back" href="#/">${icon("back", true)}Dashboard</a></div>
        <div class="topbar"><h1>Settings</h1></div>
        ${ghCard}
        ${dataCard(st)}
        <div class="card"><h2>Privacy</h2>
          <ul class="bullets">
            <li>${mark(true)}<span>Your data is published encrypted (AES-256). Without your passphrase it can't be read.</span></li>
            <li>${mark(true)}<span>Your passphrase is never stored. This iPhone keeps an unlock key that can't be read back.</span></li>
            <li>${mark(true)}<span>Your SEC e-mail and passphrase are GitHub secrets in your private repository.</span></li>
          </ul>
          <button class="btn secondary block" id="forget">Forget passphrase on this device</button></div>
        <div class="card"><h2>Import from Interactive Brokers</h2>
          <p class="muted small">${state.gh ? "Pick the IBKR CSV statement you saved in Files; the next update reads it." : "Upload your IBKR CSV statement on GitHub; the next update reads it."}</p>
          <button class="btn secondary block" data-act="import">${state.gh ? "Import IBKR statement" : "Upload statement on GitHub"}</button></div>`;
      bindActions(app);
      app.querySelector("#forget").onclick = async () => {
        await keyDel(); await idbDo("readwrite", (s) => s.delete("passLog")).catch(() => null);
        state.key = null; memo.clear(); setBadge({ ok_count: 0 }); toast("Forgotten on this device"); showUnlock();
      };
      app.querySelector("#ghoff")?.addEventListener("click", async () => {
        if (!confirm("Disconnect GitHub on this iPhone? You can connect again any time.")) return;
        await ghForget(); toast("Disconnected"); viewSettings();
      });
      app.querySelector("#ghon")?.addEventListener("click", async (ev) => {
        const btn = ev.currentTarget, out = app.querySelector("#ghout");
        const token = app.querySelector("#ghtok").value.trim();
        if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) { out.innerHTML = '<p class="bad">That doesn\'t look like a GitHub pass. It starts with github_pat_.</p>'; return; }
        btn.disabled = true; btn.textContent = "Checking with GitHub…";
        try {
          const api = window.GH.client(STATIC.repo, token, STATIC.branch);
          const { login } = await api.check();
          await ghStore(token);
          await idbDo("readwrite", (s) => s.put(login, "ghLogin"));
          state.gh = { api, login };
          toast("GitHub connected"); viewSettings();
        } catch (e) {
          const msg = e.status === 401 ? "GitHub didn't accept this pass. Copy it again from GitHub (it is shown only once; if needed, create a new one)." : e.message;
          out.innerHTML = `<p class="bad">${esc(msg)}</p>`;
          btn.disabled = false; btn.textContent = "Connect";
        }
      });
      return;
    }
    app.innerHTML = `<div class="topbar"><a class="back" href="#/">${icon("back", true)}Dashboard</a></div>${spinner()}`;
    const s = await api("/settings");
    const sec = s.sec || {};
    const stateChip = sec.state === "ok" ? '<span class="chip good">Connected</span>'
      : sec.state === "error" ? '<span class="chip bad">Not reachable</span>' : '<span class="chip warn">Off</span>';
    app.innerHTML = `
      <div class="topbar"><a class="back" href="#/">${icon("back", true)}Dashboard</a></div>
      <div class="topbar"><h1>Settings</h1></div>
      <div class="card">
        <div class="spread"><h2 style="margin:0">SEC EDGAR data</h2>${stateChip}</div>
        <p class="muted small">The SEC gives free access to every US company's filings (10-K, 10-Q, 8-K), but asks each app to identify itself with a name and a contact e-mail.</p>
        ${sec.email_masked ? `<div class="kv" style="margin:8px 0 4px"><div>Contact in use</div><div>${esc(sec.email_masked)}</div>
          <div>Saved in</div><div>${sec.source === "app" ? "this app" : ".env file"}</div></div>` : ""}
        <p style="font-size:14px" class="${sec.state === "ok" ? "good" : sec.state === "error" ? "bad" : "muted"}">${esc(sec.message || "")}</p>
        <div class="field"><label for="appname">App name</label>
          <input id="appname" value="${esc(sec.app_name || s.default_app_name)}" autocomplete="off" autocapitalize="off" autocorrect="off"></div>
        <div class="field"><label for="email">Your e-mail</label>
          <input id="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="name@gmail.com"></div>
        <button class="btn block" id="savesec">${sec.email_masked ? "Update and test" : "Save and test"}</button>
        <div id="secout" style="margin-top:8px"></div>
        ${sec.source === "app" ? `<button class="btn secondary block" id="rmsec" style="margin-top:8px">Remove my e-mail</button>` : ""}
        <h3>Privacy</h3>
        <ul class="bullets">
          <li>${mark(true)}<span>Saved only on your PC (stock-app/userdata/settings.json). It is never committed or uploaded to GitHub.</span></li>
          <li>${mark(true)}<span>Sent only to sec.gov, inside each data request, as SEC requires.</span></li>
          <li>${mark(true)}<span>The app shows it masked; the full address is never sent back to the phone.</span></li>
        </ul>
      </div>
      <div class="card"><h2>Daily updates</h2>
        <p class="muted small">With SEC connected, every watchlist and portfolio stock is re-read from SEC filings twice a day, and any stock you open refreshes once its SEC data is a day old. New 10-K, 10-Q and 8-K filings appear after the next refresh, or straight away with "Refresh data now" on a stock page.</p>
      </div>`;
    const out = app.querySelector("#secout");
    app.querySelector("#savesec").onclick = async (e) => {
      const btn = e.currentTarget;
      const email = app.querySelector("#email").value.trim();
      if (!email) { out.innerHTML = '<p class="bad">Please type your e-mail first.</p>'; return; }
      btn.disabled = true; btn.textContent = "Testing with SEC…";
      try {
        const r = await post("/settings/sec", { app_name: app.querySelector("#appname").value.trim(), email });
        toast(r.warning ? "Saved" : "SEC connected");
        await viewSettings();
        if (r.warning) app.querySelector("#secout").innerHTML = `<p class="warn">${esc(r.warning)}</p>`;
        else app.querySelector("#secout").innerHTML = '<p class="good">SEC accepted the request. US stocks now load from SEC filings.</p>';
      } catch (err) {
        out.innerHTML = `<p class="bad">${esc(err.message)}</p>`;
        btn.disabled = false; btn.textContent = "Save and test";
      }
    };
    const rm = app.querySelector("#rmsec");
    if (rm) rm.onclick = async () => {
      if (!confirm("Remove your e-mail? SEC data will switch off (unless it is set in .env).")) return;
      await del("/settings/sec"); toast("Removed"); viewSettings();
    };
  }

  /* Buttons of the GitHub version: inside the app when connected, else the GitHub page. */
  function staticAction(kind) {
    if (!state.gh) return githubSheet(kind);
    if (kind === "watch") return go("/search");
    if (kind === "trade") return tradeSheet();
    if (kind === "import") return importSheet();
    if (kind === "refresh") return ghDo("Update started", (api) => api.runUpdate());
  }
  const bindActions = (root) => root.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => staticAction(b.dataset.act));

  /* SEC connection + daily refresh status, so you can see the data is current. */
  function dataCard(st) {
    if (!st) return "";
    if (STATIC) {
      const issues = [...(st.failed || []), ...(st.warnings || [])];
      return `<div class="card"><div class="spread"><h2 style="margin:0">Data and updates</h2><span class="chip ${st.sec?.state === "ok" ? "good" : "warn"}">${st.sec?.state === "ok" ? "SEC connected" : "SEC off"}</span></div>
        <div class="kv" style="margin-top:10px">
          <div>Version</div><div>GitHub (snapshot)</div>
          <div>Snapshot taken</div><div>${fmtDateTime(st.built_at)}</div>
          <div>Next update</div><div>${fmtDateTime(nextBuild(st.built_at).toISOString())}</div>
          <div>Stocks analysed</div><div>${(st.symbols || []).length}</div>
        </div>
        ${st.sec?.state !== "ok" ? `<p class="warn" style="font-size:13px">SEC data is off on GitHub: add the SEC_USER_AGENT secret in the repository settings.</p>` : ""}
        ${issues.length ? `<p class="bad" style="font-size:13px">${issues.map(esc).join("<br>")}</p>` : ""}
        ${state.updating ? `<p class="chip" style="margin:6px 0">Updating your app, started ${fmtDateTime(new Date(state.updating.since).toISOString()).slice(11)}</p>` : ""}
        <p class="faint">Updates by itself every day around ${clockTimes(STATIC.update_times_utc)}, and about 2 minutes after you change your watchlist or trades.</p>
        ${state.gh
          ? `<div class="grid2"><button class="btn secondary" data-act="watch">Add a stock</button><button class="btn secondary" data-act="trade">Add a trade</button></div>
             <button class="btn secondary block" data-act="refresh" style="margin-top:8px">Update now</button>`
          : `<div class="grid2"><button class="btn secondary" data-act="watch">Edit watchlist</button><button class="btn secondary" data-act="trade">Edit trades</button></div>
             <button class="btn secondary block" data-act="refresh" style="margin-top:8px">Update now on GitHub</button>
             <p class="faint" style="margin-top:8px"><a href="#/settings">Connect GitHub in Settings</a> to make these changes right inside the app.</p>`}</div>`;
    }
    const s = st.sec || {}, dr = st.daily_refresh || {};
    if (s.state === "off") {
      return `<div class="card alert"><h2>SEC data is off</h2>
        <p class="muted small">SEC needs a contact e-mail before it shares filings. Add yours once in Settings: it stays on your PC and goes only to sec.gov. Until then US companies use Yahoo statements (about 4 years).</p>
        <a class="btn block" href="#/settings">Add my e-mail for SEC data</a></div>`;
    }
    if (s.state === "error") {
      return `<div class="card alert red"><h2>SEC EDGAR not reachable</h2><p class="muted small">${esc(s.message)}</p>
        <a class="btn secondary block" href="#/settings">Check SEC settings</a></div>`;
    }
    return `<div class="card"><div class="spread"><h2 style="margin:0">Data and updates</h2><span class="chip good">SEC connected</span></div>
      <div class="kv" style="margin-top:10px">
        <div>Every day at</div><div>${clockTimes(dr.times_utc) || "–"}</div>
        <div>Last refresh</div><div>${dr.last_run_utc ? `${fmtDateTime(dr.last_run_utc)}, ${dr.last_count} stocks` : "not yet"}</div>
        <div>Next refresh</div><div>${dr.next_run_utc ? fmtDateTime(dr.next_run_utc) : "–"}</div>
      </div>
      ${(dr.last_errors || []).length ? `<p class="bad" style="font-size:13px">${dr.last_errors.map(esc).join("<br>")}</p>` : ""}
      <p class="faint">Every watchlist and portfolio stock is re-read from SEC filings and Yahoo prices twice a day. Any stock you open also refreshes once its SEC data is a day old.</p>
      <button class="btn secondary block" id="refreshall" ${dr.running ? "disabled" : ""}>${dr.running ? "Refreshing…" : "Refresh all my stocks now"}</button></div>`;
  }

  /* One stock in a list: its ring, the result in words, price and valuation. */
  function rowSummary(w) {
    if (w.error) return `<a class="item ringed" href="${stockUrl(w.symbol)}">${ring(null)}<div class="main"><div class="sym">${esc(w.symbol)}</div><div class="why">Could not be analysed: ${esc(w.error)}</div></div></a>`;
    return `<a class="item ringed" href="${stockUrl(w.symbol)}">
      ${w.core ? ring(w.core) : `<span class="etf">${isFundType(w.type) ? "ETF" : "–"}</span>`}
      <div class="main"><div class="symline"><span class="sym">${esc(w.symbol)}</span>${moatOfRow(w)}</div><div class="name">${esc(w.name)}</div>
        ${w.core ? `<div class="why">${resultLine(w.core)}</div>` : ""}</div>
      <div class="right"><div class="price">${money(w.price, w.currency)}</div>${chg(w.change_pct)}${zoneText(w.verdict)}</div></a>`;
  }
  /* Short rows for the Dashboard: one figure on the right, nothing else. */
  function rowFigure(w, figure, note, tag = "") {
    return `<a class="item" href="${stockUrl(w.symbol)}"><div class="main"><div class="symline"><span class="sym">${esc(w.symbol)}</span>${tag}</div><div class="name">${esc(w.name)}</div></div>
      <div class="right"><div class="price">${figure}</div><div class="faint">${note}</div></div></a>`;
  }
  const rowValue = (w) => {
    const d = w.verdict.discount;
    return rowFigure(w, `${fmtPct(Math.abs(d), 0)} ${d >= 0 ? "below" : "above"}`, `${money(w.price, w.currency)}, fair value ${money(w.fair_value, w.currency)}`, moatOfRow(w));
  };
  /* A stock that misses one parameter: what it has and what it needs. */
  function rowNear(w) {
    const miss = coreMarks(w.core).filter((c) => c.passed !== true);
    return `<a class="item ringed" href="${stockUrl(w.symbol)}">${ring(w.core)}
      <div class="main"><div class="symline"><span class="sym">${esc(w.symbol)}</span>${moatOfRow(w)}</div>
        <div class="why">${miss.map((c) => (c.passed === false ? `${esc(c.name)} is <b class="bad">${esc(c.display)}</b>, needs ${nb(c.rule)}` : `No data for ${esc(c.name)}`)).join("<br>")}</div></div>
      <span class="go">${icon("next", true)}</span></a>`;
  }

  /* The six parameters with their limits, in ring order. */
  function ruleList(rules) {
    return `<ul class="rulelist">${(rules || []).map((r, i) => `<li>${ringKey(i)}<div style="flex:1"><div class="row" style="align-items:baseline"><b>${esc(r.name)}</b><span class="lim">${nb(r.rule)}</span></div>
      <p>${(RULES.find((x) => x.id === r.id) || {}).why || ""}</p></div></li>`).join("")}</ul>`;
  }

  /* Every stock against every parameter, sortable. */
  function screenTable(rows, sort) {
    const eq = rows.filter((w) => w.core);
    if (!eq.length) return `<p class="muted">No stocks to compare yet.</p>`;
    const marks0 = coreMarks(eq[0].core);
    const val = (w, k) => {
      if (k === "symbol") return w.symbol;
      if (k === "passed") return w.core.passed;
      if (k === "moat") return { None: 0, Narrow: 1, Wide: 2 }[w.moat] ?? null;
      const c = coreMarks(w.core).find((x) => x.id === k);
      return c && isNum(c.value) ? c.value : null;
    };
    const sorted = [...eq].sort((a, b) => {
      const x = val(a, sort.k), y = val(b, sort.k);
      if (x === y) return a.symbol.localeCompare(b.symbol);
      if (x === null) return 1;
      if (y === null) return -1;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * sort.dir;
    });
    const th = (k, label, lim) => `<th class="${sort.k === k ? "sorted" : ""}" aria-sort="${sort.k === k ? (sort.dir > 0 ? "ascending" : "descending") : "none"}">
      <button data-sort="${k}">${esc(label)}${sort.k === k ? (sort.dir > 0 ? " ▲" : " ▼") : ""}${lim ? `<span class="lim">${esc(lim)}</span>` : ""}</button></th>`;
    const others = rows.length - eq.length;
    return `<div class="screenwrap"><table class="screen">
      <thead><tr>${th("symbol", "Stock")}${th("passed", "Result")}${th("moat", "Moat")}${RULES.map((r) => th(r.id, r.short, (marks0.find((c) => c.id === r.id) || {}).rule)).join("")}</tr></thead>
      <tbody>${sorted.map((w) => `<tr><td><a href="${stockUrl(w.symbol)}">${ring(w.core, 28)}${esc(w.symbol)}</a></td>
        <td><span class="${w.core.status === "ok" ? "v-ok" : "v-not"}">${esc(w.core.label)}</span></td>
        <td>${moatTag(w.moat, "short")}</td>
        ${RULES.map((r) => { const c = coreMarks(w.core).find((x) => x.id === r.id) || {};
          return `<td class="${ruleCls(c.passed)}">${esc(c.display || "–")}<span class="sr"> ${ruleWord(c.passed)}</span></td>`; }).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="faint">Green passes, red fails, grey has no data. Tap a heading to sort.${others ? ` ${others} ${others > 1 ? "rows are" : "row is"} left out: funds have no core parameters.` : ""}</p>`;
  }

  /* ================================================================ watchlist */
  function prefGet(k, fallback) { try { return localStorage.getItem(k) || fallback; } catch (e) { return fallback; } }
  function prefSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }

  async function viewWatchlist(arg) {
    if (arg === "table" || arg === "list") { prefSet("wView", arg); prefSet("wFilter", "all"); }
    if (["all", "ok", "not"].includes(arg)) prefSet("wFilter", arg);
    app.innerHTML = `<div class="topbar"><h1>Watchlist</h1></div>${spinner("Analysing your stocks. The first time takes a few seconds per stock.")}`;
    const rows = await loadWatch();
    if (rows === null) throw new Error("Could not load the watchlist.");
    let editing = false;
    const wanted = Object.keys(MOATS).find((k) => MOATS[k].url === arg);      // opened from the Dashboard's moat list
    let view = prefGet("wView", "list"), filter = wanted ? "all" : prefGet("wFilter", "all"), moat = wanted || "any";
    let sort = { k: "passed", dir: -1 };
    const render = () => {
      const okRows = rows.filter((w) => w.core && w.core.status === "ok");
      const notRows = rows.filter((w) => !(w.core && w.core.status === "ok") && !isFundType(w.type));
      const byResult = filter === "ok" ? okRows : filter === "not" ? notRows : rows;
      const shown = moat === "any" ? byResult : byResult.filter((w) => w.moat === moat);
      const moatBtn = (v, label, n) => `<button data-m="${v}" class="${moat === v ? "on" : ""}" aria-pressed="${moat === v}">${label}${n != null ? `<span class="n">${n}</span>` : ""}</button>`;
      const segBtn = (grp, v, label, n) => `<button data-${grp}="${v}" class="${(grp === "f" ? filter : view) === v ? "on" : ""}" aria-pressed="${(grp === "f" ? filter : view) === v}"${n == null ? ` aria-label="${v === "list" ? "Show as a list" : "Compare in a table"}"` : ""}>${label}${n != null ? `<span class="n">${n}</span>` : ""}</button>`;
      const controls = rows.length && !editing ? `
        <div class="row" style="gap:10px">
          <div class="seg" style="flex:1" role="group" aria-label="Filter">${segBtn("f", "all", "All", rows.length)}${segBtn("f", "ok", "Ok", okRows.length)}${segBtn("f", "not", "Not Ok", notRows.length)}</div>
          <div class="seg icons" role="group" aria-label="View">${segBtn("v", "list", icon("list"))}${segBtn("v", "table", icon("table"))}</div>
        </div>
        <div class="seg" style="margin-top:8px" role="group" aria-label="Economic moat">${moatBtn("any", "Any moat")}${Object.keys(MOATS).map((k) => moatBtn(k, MOATS[k].short, rows.filter((w) => w.moat === k).length)).join("")}</div>` : "";
      let bodyHtml;
      if (!rows.length) {
        bodyHtml = `<div class="empty">${ringFull(72)}<h2>Start your watchlist</h2><p>Add a company or ETF. You see at once whether it passes your six core parameters.</p><a class="btn" href="#/search">Find a stock</a></div>`;
      } else if (editing) {
        bodyHtml = `<div class="list">${rows.map((w) => `<div class="item"><div class="main"><div class="sym">${esc(w.symbol)}</div><div class="name">${esc(w.name || "")}</div></div>
          <button class="del" data-del="${esc(w.symbol)}">Remove</button></div>`).join("")}</div>`;
      } else if (!shown.length && moat !== "any") {
        bodyHtml = `<div class="empty">${moatIcon(moat, 64)}<h2>No stock matches</h2><p>None of your ${filter === "ok" ? "stocks that pass" : filter === "not" ? "stocks that do not pass" : "stocks"} has ${moat === "None" ? "the rating No moat" : `a ${moat.toLowerCase()} moat`}.</p><button class="btn secondary" data-m="any">Show any moat</button></div>`;
      } else if (!shown.length) {
        bodyHtml = `<div class="empty"><h2>${filter === "ok" ? "Nothing passes right now" : "Every stock passes"}</h2><p>${filter === "ok" ? "No stock in your watchlist meets all six core parameters." : "All your stocks meet the six core parameters."}</p><button class="btn secondary" data-f="all">Show all stocks</button></div>`;
      } else if (view === "table") {
        bodyHtml = screenTable(shown, sort);
      } else {
        const rules = coreMarks((rows.find((w) => w.core) || {}).core);
        bodyHtml = `<div class="list">${shown.map(rowSummary).join("")}</div>
          ${rules.length ? `<details class="more"><summary>${icon("next", true)}How to read the rings and moats</summary><div class="card" style="padding-top:4px;padding-bottom:4px">${ruleList(rules)}</div><div class="card" style="padding-top:4px;padding-bottom:4px">${moatKey()}</div></details>` : ""}`;
      }
      app.innerHTML = `
        <div class="topbar"><h1>Watchlist</h1>
          ${rows.length ? `<button class="btn small secondary" id="edit">${editing ? "Done" : "Edit"}</button>` : ""}
          <a class="iconbtn" href="#/search" aria-label="Add a stock">${icon("plus")}</a></div>
        ${controls}
        ${bodyHtml}`;
      const e = app.querySelector("#edit");
      if (e) e.onclick = () => { if (STATIC && !state.gh) return githubSheet("watch"); editing = !editing; render(); };
      app.querySelectorAll("[data-f]").forEach((b) => b.onclick = () => { filter = b.dataset.f; prefSet("wFilter", filter); render(); });
      app.querySelectorAll("[data-m]").forEach((b) => b.onclick = () => { moat = b.dataset.m; render(); });
      app.querySelectorAll("[data-v]").forEach((b) => b.onclick = () => { view = b.dataset.v; prefSet("wView", view); render(); });
      app.querySelectorAll("[data-sort]").forEach((b) => b.onclick = () => {
        const k = b.dataset.sort;
        const first = k === "symbol" ? 1 : k === "passed" || k === "moat" ? -1
          : ((coreMarks((rows.find((w) => w.core) || {}).core).find((c) => c.id === k) || {}).rule || "").startsWith(">") ? -1 : 1;
        sort = sort.k === k ? { k, dir: -sort.dir } : { k, dir: first };
        render();
      });
      app.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
        const s = b.dataset.del;
        if (STATIC) { if (!(await toggleWatch(s))) return; }
        else await del("/watchlist/" + encodeURIComponent(s));
        state.watch.delete(s);
        rows.splice(rows.findIndex((r) => r.symbol === s), 1);
        render();
      });
    };
    render();
  }

  /* ================================================================ search */
  function viewSearch() {
    app.innerHTML = `
      <div class="topbar"><a class="back" href="#/watchlist">${icon("back", true)}Watchlist</a></div>
      <div class="topbar"><h1>Find a stock</h1></div>
      <div class="searchbox">
        ${icon("search")}
        <input id="q" type="search" aria-label="Company, ticker or CIK" placeholder="Company, ticker or CIK" autocomplete="off" autocorrect="off" autocapitalize="characters" enterkeyhint="search">
      </div>
      <div id="res"><p class="faint" style="margin-top:14px">${STATIC
        ? "GitHub version: stocks in your watchlist or portfolio open straight away. For any other ticker, tap the star to add it; it is analysed about 2 minutes later. "
        : ""}US stocks and ETFs, plus foreign listings with Yahoo suffixes: .L London, .AS Amsterdam, .PA Paris, .DE Xetra, .HK Hong Kong, .T Tokyo, .TO Toronto, .AX Sydney.</p></div>`;
    const q = app.querySelector("#q"), res = app.querySelector("#res");
    loadWatch();
    let timer = null, seq = 0;
    q.focus();
    q.addEventListener("input", () => {
      clearTimeout(timer);
      const term = q.value.trim();
      if (!term) { res.innerHTML = ""; return; }
      timer = setTimeout(async () => {
        const my = ++seq;
        res.innerHTML = spinner();
        try {
          const hits = await api("/search?q=" + encodeURIComponent(term));
          if (my !== seq) return;
          res.innerHTML = hits.length ? `<div class="list">${hits.map((h) => `
            <div class="item">
              <a class="main" href="${stockUrl(h.symbol)}">
                <div class="row" style="gap:6px"><span class="sym">${esc(h.symbol)}</span>${STATIC
                  ? (h.analysed ? '<span class="chip good">Analysed</span>' : '<span class="chip">Not analysed yet</span>')
                  : `<span class="chip">${esc(h.type === "EQUITY" ? "Stock" : h.type)}</span>`}</div>
                <div class="name">${[h.name, h.exchange, h.cik ? "CIK " + h.cik : ""].filter(Boolean).map(esc).join(", ")}</div></a>
              <button class="iconbtn ${state.watch.has(h.symbol) ? "on" : ""}" data-w="${esc(h.symbol)}" aria-pressed="${state.watch.has(h.symbol)}" aria-label="Keep ${esc(h.symbol)} in watchlist">${icon("star")}</button>
            </div>`).join("")}</div>` : `<div class="empty">${icon("search")}<h2>No match for “${esc(term)}”</h2><p>Check the spelling, or type the exact ticker with its exchange ending, such as ASML.AS.</p></div>`;
          res.querySelectorAll("[data-w]").forEach((b) => b.onclick = () => toggleWatch(b.dataset.w, b));
        } catch (e) { res.innerHTML = `<div class="empty">${icon("alert")}<h2>Search did not work</h2><p>${esc(e.message)}</p></div>`; }
      }, 300);
    });
  }

  /* ================================================================ portfolio */
  async function viewPortfolio() {
    app.innerHTML = `<div class="topbar"><a class="back" href="#/">${icon("back", true)}Dashboard</a></div><div class="topbar"><h1>Portfolio</h1></div>${spinner("Valuing your holdings")}`;
    const [p, txs] = await Promise.all([api("/portfolio"), api("/portfolio/transactions")]);
    const t = p.totals;
    const valued = p.holdings.filter((h) => h.value_base > 0).sort((a, b) => b.value_base - a.value_base);
    const cut = valued.length > 8 ? 7 : 8;                 // 8 colours at most: the rest is one grey "Other"
    const segs = valued.slice(0, cut).map((h, i) => ({ label: h.symbol, value: h.value_base, color: `var(--s${i + 1})` }));
    const rest = valued.slice(cut).reduce((a, h) => a + h.value_base, 0);
    if (rest > 0) segs.push({ label: "Other", value: rest, color: "var(--nodata)" });
    app.innerHTML = `
      <div class="topbar"><a class="back" href="#/">${icon("back", true)}Dashboard</a><div class="gap"></div></div>
      <div class="topbar"><h1>Portfolio</h1><button class="btn small secondary" id="imp">Import IBKR</button><button class="iconbtn" id="add" aria-label="Add trade">${icon("plus")}</button></div>
      ${p.holdings.length ? `
      <div class="card">
        <div class="spread"><span class="muted">Total value</span><span class="faint">${esc(t.currency)}</span></div>
        <div class="bigfig">${money(t.value, t.currency)}</div>
        <div class="grid3" style="margin-top:10px">
          <div><div class="faint">Today</div><div class="num ${t.day_change >= 0 ? "good" : "bad"}" style="font-weight:650">${fmtPct(t.day_change_pct, 2, true)}</div></div>
          <div><div class="faint">Unrealised</div><div class="num ${t.gain >= 0 ? "good" : "bad"}" style="font-weight:650">${moneyC(t.gain, t.currency)}</div></div>
          <div><div class="faint">Return</div><div class="num ${t.gain >= 0 ? "good" : "bad"}" style="font-weight:650">${fmtPct(t.gain_pct, 1, true)}</div></div>
        </div>
        ${Math.abs(t.realised) > 0.005 ? `<div class="faint" style="margin-top:6px">Realised from sales: ${money(t.realised, t.currency)}</div>` : ""}
      </div>
      <div class="card"><h2>Allocation</h2>
        <div class="row" style="gap:16px;align-items:center">${C.donut(segs, 140, p.holdings.length + " holdings")}
        <div style="flex:1;font-size:13px">${segs.map((s) => `<div class="spread"><span><i style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${s.color};margin-right:6px"></i>${esc(s.label)}</span><span class="num">${fmtPct(s.value / t.value, 1)}</span></div>`).join("")}</div></div>
        <h3>By sector / category</h3>
        ${p.sectors.map((s) => `<div class="hrow"><div class="spread"><span>${esc(s.sector)}</span><span class="num">${fmtPct(s.weight, 1)}</span></div><div class="hbar"><div style="width:${(s.weight || 0) * 100}%"></div></div></div>`).join("")}
      </div>
      <div class="section head"><h2>Holdings</h2></div>
      <div class="list">${p.holdings.map((h) => `
        <a class="item" href="${stockUrl(h.symbol)}">
          <div class="main"><div class="sym">${esc(h.symbol)}</div>
            <div class="name">${fmtN(h.shares, h.shares % 1 ? 3 : 0)} shares at ${money(h.avg_cost, h.currency)}, ${fmtPct(h.weight, 1)}</div></div>
          <div class="right"><div class="price num">${money(h.value, h.currency)}</div>
            <div class="num ${h.gain >= 0 ? "good" : "bad"}" style="font-size:13px;font-weight:600">${money(h.gain, h.currency)} (${fmtPct(h.gain_pct, 1, true)})</div></div></a>`).join("")}</div>`
      : `<div class="empty">${icon("pie")}<h2>No holdings yet</h2><p>Add a trade with the plus button, or import a CSV statement you downloaded from Interactive Brokers.</p></div>`}
      <div class="section head"><h2>Transactions</h2></div>
      ${txs.length ? `<div class="list">${txs.slice(0, 100).map((x) => `
        <div class="item"><div class="main"><div class="row" style="gap:6px"><span class="sym" style="font-size:15px">${esc(x.symbol)}</span>
          <span class="chip ${x.side === "buy" ? "good" : "bad"}">${x.side}</span>${x.source === "ibkr" ? '<span class="chip">IBKR</span>' : ""}</div>
          <div class="name">${fmtDate(x.date)}, ${fmtN(x.shares, x.shares % 1 ? 3 : 0)} at ${money(x.price, x.currency || "")}${x.fee ? ", fee " + fmtN(x.fee) : ""}</div></div>
          <button class="del" data-tx="${esc(x.id)}">Delete</button></div>`).join("")}</div>` : `<p class="faint">None yet.</p>`}
      ${p.notes.map((n) => `<p class="faint">${esc(n)}</p>`).join("")}`;
    app.querySelector("#add").onclick = () => tradeSheet();
    app.querySelector("#imp").onclick = () => importSheet();
    app.querySelectorAll("[data-tx]").forEach((b) => b.onclick = async () => {
      if (STATIC) {
        if (!state.gh) return githubSheet("trade");
        const tx = txs.find((x) => x.id === b.dataset.tx);
        if (!tx) return;
        if (tx.source === "ibkr") return toast("This trade comes from your IBKR statement. Import a newer statement to change it.");
        if (!confirm(`Delete ${tx.side} ${tx.shares} ${tx.symbol} of ${fmtDate(tx.date)}?`)) return;
        return ghDo("Trade deleted", (api) => api.removeTrade(parseInt(String(tx.id).replace("csv", ""), 10), tx));
      }
      if (!confirm("Delete this transaction?")) return;
      await del("/portfolio/transactions/" + b.dataset.tx); viewPortfolio();
    });
  }

  async function staticQuote(sym) {
    try {
      const r = await loadStock(sym);
      return { name: r.name, currency: r.currency, price: r.quote?.price };
    } catch (e) { throw new Error(`${sym} isn't analysed yet: type the price yourself.`); }
  }
  function tradeSheet(sym = "") {
    if (STATIC && !state.gh) return githubSheet("trade", sym);
    const today = new Date().toISOString().slice(0, 10);
    sheet(`<h2>Add trade</h2>
      <div class="seg" id="side"><button class="on" data-v="buy">Buy</button><button data-v="sell">Sell</button></div>
      <div class="field"><label>Symbol (Yahoo format, e.g. AAPL, BRK-B, ASML.AS)</label><input id="s" value="${esc(sym)}" autocapitalize="characters" autocorrect="off"></div>
      <div id="qinfo" class="faint"></div>
      <div class="grid2"><div class="field"><label>Shares</label><input id="n" type="number" inputmode="decimal" step="any" min="0"></div>
      <div class="field"><label>Price per share</label><input id="p" type="number" inputmode="decimal" step="any" min="0"></div></div>
      <div class="grid2"><div class="field"><label>Date</label><input id="d" type="date" value="${today}"></div>
      <div class="field"><label>Fee (optional)</label><input id="f" type="number" inputmode="decimal" step="any" min="0" value="0"></div></div>
      <button class="btn block" id="save">Save trade</button>`, (el, close) => {
      let side = "buy", ccy = null;
      el.querySelectorAll("#side button").forEach((b) => b.onclick = () => {
        side = b.dataset.v; el.querySelectorAll("#side button").forEach((x) => x.classList.toggle("on", x === b));
      });
      const s = el.querySelector("#s");
      const lookup = async () => {
        const v = s.value.trim().toUpperCase();
        if (!v) return;
        try {
          const q = STATIC ? await staticQuote(v) : await api("/quote/" + encodeURIComponent(v));
          ccy = q.currency;
          el.querySelector("#qinfo").textContent = `${q.name || v}, ${money(q.price, q.currency)}, prices in ${q.currency}`;
          if (!el.querySelector("#p").value && isNum(q.price)) el.querySelector("#p").value = q.price.toFixed(2);
        } catch (e) { el.querySelector("#qinfo").textContent = e.message; ccy = null; }
      };
      s.addEventListener("change", lookup);
      if (sym) lookup();
      el.querySelector("#save").onclick = async () => {
        if (STATIC) {
          const btn = el.querySelector("#save");
          btn.disabled = true; btn.textContent = "Saving to GitHub…";
          const ok = await ghDo("Trade saved", (api) => api.addTrade({
            date: el.querySelector("#d").value, symbol: s.value.trim().toUpperCase(), side,
            shares: el.querySelector("#n").value, price: el.querySelector("#p").value,
            fee: el.querySelector("#f").value || 0, currency: ccy || "",
          }));
          if (ok) close(); else { btn.disabled = false; btn.textContent = "Save trade"; }
          return;
        }
        try {
          await post("/portfolio/transactions", {
            symbol: s.value.trim().toUpperCase(), side, shares: +el.querySelector("#n").value,
            price: +el.querySelector("#p").value, date: el.querySelector("#d").value, fee: +el.querySelector("#f").value || 0, currency: ccy,
          });
          close(); toast("Trade saved"); if (location.hash.startsWith("#/portfolio")) viewPortfolio(); else go("/portfolio");
        } catch (e) { toast(e.message); }
      };
    });
  }

  function importSheet() {
    if (STATIC && !state.gh) return githubSheet("import");
    sheet(`<h2>Import from Interactive Brokers</h2>
      <p class="muted small">The app never logs in to IBKR. Download a statement yourself and pick the file here:</p>
      <ol class="muted" style="font-size:14px;padding-left:20px">
        <li>IBKR Portal → Performance &amp; Reports → Statements.</li>
        <li>Activity Statement, period of your choice, format <b>CSV</b>. (A Flex Query CSV with Open Positions or Trades also works.)</li>
        <li>Save it to Files on your iPhone, then choose it below.</li></ol>
      <div class="field"><input id="file" type="file" accept=".csv,text/csv,text/plain"></div>
      <p class="faint">Stocks and ETFs are imported. Earlier IBKR imports are replaced; trades you typed in are kept.</p>
      <div id="out"></div>`, (el) => {
      el.querySelector("#file").onchange = async (ev) => {
        const f = ev.target.files[0];
        if (!f) return;
        const out = el.querySelector("#out");
        out.innerHTML = spinner();
        try {
          const text = await f.text();
          if (STATIC) {
            if (!/Open Positions|Trades,|Symbol/i.test(text.slice(0, 20000))) throw new Error("This doesn't look like an IBKR CSV statement.");
            const name = new Date().toISOString().slice(0, 10) + ".csv";
            const ok = await ghDo("Statement uploaded", (api) => api.uploadIbkr(text, name));
            out.innerHTML = ok
              ? `<div class="moves"><b class="good">Uploaded as ${esc(name)}</b><div class="faint">The next update reads it, about 2 minutes from now. Any problems with the file show on the Dashboard's Data card.</div></div>`
              : "";
            return;
          }
          const r = await post("/portfolio/import", { csv: text });
          out.innerHTML = `<div class="moves"><b class="good">Imported ${r.imported} ${r.kind.includes("trades") ? "trades" : "positions"}</b>
            <div class="faint">${esc(r.kind)}</div><div style="font-size:13px;margin-top:6px">${r.symbols.map(esc).join(", ")}</div>
            ${r.skipped.length ? `<div class="faint" style="margin-top:6px">Skipped: ${r.skipped.map(esc).join(", ")}</div>` : ""}</div>
            <button class="btn block" onclick="location.hash='#/portfolio';document.querySelector('.sheet-bg').remove();window.dispatchEvent(new HashChangeEvent('hashchange'))">View portfolio</button>`;
        } catch (e) { out.innerHTML = `<p class="bad">${esc(e.message)}</p>`; }
      };
    });
  }

  /* ================================================================ stock page */
  async function viewStock(sym) {
    app.innerHTML = `<div class="topbar"><a class="back" href="javascript:history.back()">${icon("back", true)}Back</a></div>${spinner(`Reading filings and prices for ${sym}`)}`;
    const watchP = loadWatch();
    let r;
    try { r = await api("/stock/" + encodeURIComponent(sym)); }
    catch (e) {
      if (e.message === "Locked") return;
      app.innerHTML = `<div class="topbar"><a class="back" href="javascript:history.back()">${icon("back", true)}Back</a></div><div class="empty">${icon("search")}<h2>${esc(sym)} is not ready</h2><p>${esc(e.message)}</p>
        ${e.addable ? `<button class="btn" id="addgh">Add ${esc(e.addable)} ${state.gh ? "to my watchlist" : "on GitHub"}</button>` : ""}</div>`;
      app.querySelector("#addgh")?.addEventListener("click", async (ev) => {
        const b = ev.currentTarget;                 // keep it: currentTarget is cleared after an await
        if (!state.gh) return githubSheet("watch", e.addable);
        b.disabled = true;
        if (await toggleWatch(e.addable)) b.textContent = "Added: analysing, ready in about 2 minutes";
        else b.disabled = false;
      });
      return;
    }
    await watchP;
    state.reports[sym] = r;
    const q = r.quote || {};
    const ccy = r.currency;
    const isFund = r.type === "ETF" || r.type === "MUTUALFUND";
    const sections = isFund
      ? [["overview", "Overview"], ["holdings", "Holdings"], ["dividend", "Dividend"], ["sources", "Sources"]]
      : [["core", "Core"], ["overview", "Overview"], ["moat", "Moat"], ["valuation", "Valuation"], ["future", "Future"], ["past", "Past"], ["health", "Health"], ["dividend", "Dividend"], ["financials", "Financials"], ["filings", "SEC filings"], ["about", "About"], ["sources", "Sources"]];
    const subParts = [
      isNum(q.change) ? `${money(q.change, ccy)} today` : "",
      q.as_of ? `last price ${fmtDate(q.as_of)}` : "",
      `${isFund ? "assets" : "market cap"} ${ccy === "GBp" && !isFund ? moneyC(r.market_cap / 100, "GBP") : moneyC(r.market_cap, ccy === "GBp" ? "GBP" : ccy)}`,
    ].filter(Boolean);
    app.innerHTML = `
      <div class="topbar"><a class="back" href="javascript:history.back()">${icon("back", true)}Back</a><div class="gap"></div>
        <button class="iconbtn" id="addtx" aria-label="Add trade">${icon("plus")}</button>
        <button class="iconbtn ${state.watch.has(sym) ? "on" : ""}" id="star" aria-pressed="${state.watch.has(sym)}" aria-label="Keep in watchlist">${icon("star")}</button></div>
      <div class="hero draw">
        <div class="who"><div><h1 class="tick">${esc(r.symbol)}</h1>
            <div class="co">${esc(r.name)}${r.exchange ? `, ${esc(r.exchange)}` : ""}</div></div>
          ${isFund ? `<span class="chip">${esc(r.type)}</span>` : r.core ? `<a href="#" id="tocore" class="score">${ring(r.core, 68)}<span class="${r.core.status === "ok" ? "v-ok" : "v-not"}">${esc(r.core.label)}</span></a>` : ""}
        </div>
        <div class="pricerow"><span class="price">${money(q.price, ccy)}</span>${chg(q.change_pct)}</div>
        <div class="sub">${esc(subParts.join(", ").replace(/^./, (c) => c.toUpperCase()))}</div>
        ${isFund ? "" : `<a href="#" id="tomoat" class="tomoat">${moatTag((r.moat || {}).rating)}${icon("next", true)}</a>`}
      </div>
      <nav class="sectnav" id="sectnav">${sections.map(([id, l], i) => `<a href="#" data-sec="${id}" class="${i ? "" : "on"}">${l}</a>`).join("")}</nav>
      <div id="body"></div>`;
    app.querySelector("#star").onclick = (e) => toggleWatch(sym, e.currentTarget);
    app.querySelector("#addtx").onclick = () => tradeSheet(sym);
    for (const sec of ["core", "moat"]) app.querySelector("#to" + sec)?.addEventListener("click", (e) => {
      e.preventDefault();
      document.getElementById("s-" + sec)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    const body = app.querySelector("#body");
    body.innerHTML = isFund ? fundBody(r) : stockBody(r);
    // section nav: jump + highlight on scroll
    const nav = app.querySelector("#sectnav");
    nav.querySelectorAll("a").forEach((a) => a.onclick = (e) => {
      e.preventDefault();
      document.getElementById("s-" + a.dataset.sec)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    const obs = new IntersectionObserver((ents) => {
      ents.forEach((en) => {
        if (!en.isIntersecting) return;
        const id = en.target.id.slice(2);
        nav.querySelectorAll("a").forEach((a) => {
          const on = a.dataset.sec === id; a.classList.toggle("on", on);
          if (on) a.scrollIntoView({ inline: "center", block: "nearest" });
        });
      });
    }, { rootMargin: "-30% 0px -65% 0px" });
    body.querySelectorAll("section.sec").forEach((s) => obs.observe(s));
    // price chart
    const chartEl = body.querySelector("#pchart");
    const loadChart = async (period) => {
      chartEl.innerHTML = spinner();
      try {
        const h = await api(`/stock/${encodeURIComponent(sym)}/history?period=${period}`);
        C.line(chartEl, h.points, { height: 190, fmt: (v) => money(v, ccy), fmtDate });
      } catch (e) { chartEl.innerHTML = `<div class="faint">${esc(e.message)}</div>`; }
    };
    body.querySelectorAll("#periods button").forEach((b) => b.onclick = () => {
      body.querySelectorAll("#periods button").forEach((x) => x.classList.toggle("on", x === b)); loadChart(b.dataset.p);
    });
    loadChart("1y");
    wireStock(body, r);
  }

  function checksList(card) {
    if (!card) return "";
    return `<div class="spread" style="margin-top:8px"><span class="faint">${card.passed} of ${card.ran} checks passed${card.ran < card.checks.length ? ` (${card.checks.length - card.ran} n/a)` : ""}</span><span class="chip">${card.score ?? "–"}/6</span></div>
      <ul class="checks">${card.checks.map((c) => `<li>${mark(c.passed)}<div><div class="lbl">${esc(c.label)}</div><div class="det">${esc(c.detail)}</div></div></li>`).join("")}</ul>`;
  }
  const priceCard = () => `<div class="card"><div class="seg" id="periods">${["1mo", "6mo", "1y", "5y", "10y"].map((p) => `<button data-p="${p}" class="${p === "1y" ? "on" : ""}">${p.replace("mo", "M").replace("y", "Y")}</button>`).join("")}</div>
      <div id="pchart" style="margin-top:8px;min-height:190px"></div><div class="faint">Adjusted for splits and dividends. Touch the chart to read values.</div></div>`;

  function sourcesCard(r) {
    return `<section class="sec" id="s-sources"><div class="card"><h2>Data sources</h2>
      ${(r.sources || []).map((s) => `<div style="margin:8px 0;font-size:14px"><b>${esc(s.what)}</b><div class="muted">${esc(s.source)}${s.fetched_at ? `, fetched ${fmtDateTime(s.fetched_at)} (your time)` : ""}</div></div>`).join("")}
      <div class="notes">${(r.notes || []).map((n) => `<p>${esc(n)}</p>`).join("")}
      <p>Report built ${fmtDateTime(r.generated_at)}. ${esc(r.disclaimer || "")}</p></div>
      <button class="btn secondary block" id="refresh" style="margin-top:8px">Refresh data now</button></div></section>`;
  }

  function stockBody(r) {
    const m = r.metrics || {}, v = r.valuation || {}, ccy = r.currency, sc = r.scorecard || {};
    const scores = Object.fromEntries(Object.entries(sc).map(([k, x]) => [k, x.score]));
    const vd = v.verdict;
    const years = (r.history || []).slice(-10);
    const cats = years.map((y) => "'" + String(y.fy).slice(-2));
    const fv = v.fair_value;
    const ov = v.other_views || {};
    const est = r.estimates || {};
    const dv = r.dividend || {};
    const mo = r.moat || {};
    const fl = r.filings || {};

    const [m1, m2] = v.methods || [{}, {}];
    const fvCard = fairValueCard(r);
    const inp = m1.inputs || {};
    const gi = m2.inputs || {};
    const disc = v.discount || {};
    const dcfRows = (inp.rows || []).map((x) => `<tr><td>Year ${x.year}</td><td>${fmtPct(x.growth, 1)}</td><td>${moneyC(x.cash_flow, ccy)}</td><td>${fmtN(x.discount_factor, 3)}</td><td>${moneyC(x.present_value, ccy)}</td></tr>`).join("");
    const sens = m1.sensitivity;
    const sensT = sens ? `<h3>Sensitivity: fair value per share</h3><div class="tablewrap"><table class="fin sens"><thead><tr><th>Discount \\ growth</th>${sens.growth_rates.map((g) => `<th>${fmtPct(g, 1)}</th>`).join("")}</tr></thead>
      <tbody>${sens.values.map((row, i) => `<tr><td>${fmtPct(sens.discount_rates[i], 1)}</td>${row.map((x, j) => `<td class="${i === (sens.base_row ?? 1) && j === (sens.base_col ?? 1) ? "mid" : ""}">${money(x, ccy)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : "";

    const estRow = (kind, per, label, isMoney) => {
      const e = ((est[kind] || {})[per]) || {};
      return `<tr><td>${label}</td><td>${isMoney ? moneyC(e.avg, ccy) : money(e.avg, ccy)}</td><td>${isMoney ? moneyC(e.low, ccy) : money(e.low, ccy)} – ${isMoney ? moneyC(e.high, ccy) : money(e.high, ccy)}</td><td>${fmtPct(e.growth, 1, true)}</td><td>${e.analysts ?? "–"}</td></tr>`;
    };

    const finRows = (label, key, fmt) => years.every((y) => y[key] == null) ? ""
      : `<tr><td>${label}</td>${years.map((y) => `<td>${fmt(y[key])}</td>`).join("")}</tr>`;
    const mC = (x) => moneyC(x, ccy);
    const qs = r.quarters || [];

    return `
    ${coreCard(r)}
    <section class="sec" id="s-overview">
      ${priceCard()}
      ${fvCard}
      <div class="card"><h2>Scorecard</h2>
        <div style="text-align:center">${C.radar(scores, 190)}</div>
        <div class="scoreline" style="margin-top:6px">${["value", "future", "past", "health", "dividend"].map((k) => `<div><b>${scores[k] ?? "–"}</b>${k[0].toUpperCase() + k.slice(1)}</div>`).join("")}</div>
        <p class="faint" style="margin-bottom:0">Each part is scored out of 6, from the checks further down this page.</p>
      </div>
      ${(r.rewards || []).length ? `<div class="card"><h2>Rewards</h2><ul class="bullets">${r.rewards.map((x) => `<li>${mark(true)}<span>${esc(x)}</span></li>`).join("")}</ul></div>` : ""}
      ${(r.risks || []).length ? `<div class="card"><h2>Risks</h2><ul class="bullets">${r.risks.map((x) => `<li><span class="mark n">${icon("alert")}</span><span>${esc(x)}</span></li>`).join("")}</ul></div>` : ""}
      <div class="tiles">
        <div class="tile"><div class="t">Return on equity</div><div class="v num">${fmtPct(m.roe, 1)}</div><div class="faint">ROIC ${fmtPct(m.roic, 1)}</div></div>
        <div class="tile"><div class="t">EV / EBITDA</div><div class="v num">${fmtX(m.ev_ebitda)}</div><div class="faint">S&amp;P 500 P/E ${fmtX(m.market_pe)}</div></div>
        <div class="tile"><div class="t">Dividend yield</div><div class="v num">${fmtPct(m.dividend_yield, 2)}</div><div class="faint">Payout ${fmtPct(m.payout_ratio, 0)}</div></div>
        <div class="tile"><div class="t">Net debt / equity</div><div class="v num">${fmtPct(m.net_debt_to_equity, 0)}</div><div class="faint">Debt / equity ${fmtPct(m.debt_to_equity, 0)}</div></div>
      </div>
    </section>

    <section class="sec" id="s-moat"><div class="card"><h2>Economic moat</h2>
      <div class="verdictline">${moatIcon(mo.rating, 76)}<div class="say"><div class="word">${moatOf(mo.rating).label}</div>
        <p>${mo.years ? `${esc(mo.return_measure.replace(/^./, (x) => x.toUpperCase()))} beat the cost of capital in ${mo.years_above_cost} of ${mo.years} years.` : moatOf(mo.rating).what}</p></div></div>
      <div class="levels" aria-hidden="true">${Object.keys(MOATS).reverse().map((k) => `<span class="${k === mo.rating ? "on" : ""}">${moatIcon(k, 22)}${MOATS[k].short}</span>`).join("")}</div>
      <p class="muted small">A moat is a lasting edge, such as a strong brand, customers who rarely switch, lower costs or patents. It keeps rivals away, so the company can earn more than its capital costs for many years.</p>
      <h3>What the figures show</h3>
      <ul class="checks">${(mo.evidence || []).map((e) => `<li>${mark(e.ok)}<div class="det" style="color:var(--text)">${esc(e.text)}</div></li>`).join("")}</ul>
      <h3>Return on capital vs cost of capital</h3>
      ${C.lines(cats, [{ name: "ROIC", color: "var(--s1)", values: years.map((y) => y.roic) }, { name: "ROE", color: "var(--s2)", values: years.map((y) => y.roe) }, { name: "Cost of capital", color: "var(--text-2)", dash: true, values: years.map(() => disc.cost_of_equity) }], { fmt: (x) => (x * 100).toFixed(0) + "%", zero: true })}
      <p class="faint">The app's own estimate from the company's figures, not a rating by Morningstar or another research firm. It cannot see a brand or a patent, only their effect on profits, so judge the business yourself too. The moat does not change the Pass result.</p>
    </div></section>

    <section class="sec" id="s-valuation"><div class="card"><h2>Valuation in detail</h2>
      <p class="muted small">Fair value ${isNum(fv) ? `<b style="color:var(--text)">${money(fv, ccy)}</b> (${esc(v.basis || "")})` : "could not be estimated"}.</p>

      <h3>${esc(m1.name || "Discounted cash flow")}</h3>
      <div class="method-val">${isNum(m1.fair_value) ? money(m1.fair_value, ccy) : "n/a"} <span class="faint">per share</span></div>
      ${m1.not_meaningful ? `<p class="warn small">${esc(m1.not_meaningful)}</p>` : ""}
      <p class="muted small">${esc(m1.explain || "")}</p>
      <div class="kv">
        ${inp.fcf_margin != null ? `<div>Normal free-cash-flow margin</div><div>${fmtPct(inp.fcf_margin, 1)}</div>` : ""}
        ${inp.base_fcf != null ? `<div>Starting free cash flow</div><div>${mC(inp.base_fcf)}</div>` : ""}
        ${inp.growth_1_5 != null ? `<div>Growth, years 1-5 (median of the views below)</div><div>${fmtPct(inp.growth_1_5, 1)}</div>` : ""}
        ${Object.entries(inp.growth_sources || {}).map(([k, g]) => `<div class="faint">${{
          analyst_revenue_2y: "Analysts: revenue growth, this + next year",
          analyst_eps_2y: "Analysts: EPS growth over 2 years, per year",
          revenue_cagr_5y: "Company: revenue growth, last 5 years" }[k] || esc(k)}</div><div class="faint">${fmtPct(g, 1)}</div>`).join("")}
        ${inp.dps_ttm != null ? `<div>Dividend per share (12m)</div><div>${money(inp.dps_ttm, ccy)}</div>` : ""}
        ${inp.roe != null ? `<div>Stable return on equity</div><div>${fmtPct(inp.roe, 1)}</div><div>Book value</div><div>${mC(inp.book_value)}</div>` : ""}
        <div>Terminal growth (after year 10)</div><div>${fmtPct(v.terminal_growth, 1)}</div>
        <div>Risk-free rate</div><div>${fmtPct(disc.risk_free, 2)}</div>
        <div>Beta (used / raw)</div><div>${fmtN(disc.beta)} / ${fmtN(disc.beta_raw)}</div>
        <div>Equity risk premium</div><div>${fmtPct(disc.erp, 1)}</div>
        <div><b>Discount rate</b></div><div>${fmtPct(disc.cost_of_equity, 2)}</div>
        ${inp.pv_cash_flows != null ? `<div>PV of 10-year cash flows</div><div>${mC(inp.pv_cash_flows)}</div><div>PV of terminal value</div><div>${mC(inp.pv_terminal)}</div><div>Equity value</div><div>${mC(inp.equity_value)}</div><div>÷ shares</div><div>${compact(m.shares)}</div>` : ""}
      </div>
      ${dcfRows ? `<details class="more"><summary>${icon("next", true)}10-year cash flow table</summary><div class="tablewrap"><table class="fin"><thead><tr><th>Year</th><th>Growth</th><th>Cash flow</th><th>Discount</th><th>Present value</th></tr></thead><tbody>${dcfRows}</tbody></table></div></details>` : ""}
      ${sensT}

      <h3>${esc(m2.name || "Benjamin Graham formula")}</h3>
      <div class="method-val">${isNum(m2.fair_value) ? money(m2.fair_value, ccy) : "n/a"} <span class="faint">per share</span></div>
      ${m2.not_meaningful ? `<p class="warn small">${esc(m2.not_meaningful)}</p>` : ""}
      <p class="muted small">${esc(m2.explain || "")}</p>
      ${isNum(m2.fair_value) ? `
      <div class="formula">${money(gi.eps, ccy)} × (8.5 + 2 × ${fmtN(gi.growth * 100, 1)}) × 4.4 ÷ ${fmtN(gi.aaa_yield * 100, 2)} = <b>${money(m2.fair_value, ccy)}</b></div>
      <div class="kv">
        <div>${esc(gi.earnings_measure || "Earnings per share (12 months)")}</div><div>${money(gi.eps, ccy)}</div>
        ${Object.entries(gi.eps_views || {}).map(([k, x]) => `<div class="faint">${{
          last_fiscal_year: "EPS last fiscal year", last_12_months: "EPS last 12 months",
          next_year_consensus: "EPS next year (analysts)" }[k] || esc(k)}</div><div class="faint">${money(x, ccy)}</div>`).join("")}
        <div>Growth g, average of next 10 years</div><div>${fmtPct(gi.growth, 1)}</div>
        <div>Fair P/E = 8.5 + 2g</div><div>${fmtX(gi.fair_pe)}</div>
        <div>AAA bond yield today (Y)</div><div>${fmtPct(gi.aaa_yield, 2)}</div>
        <div>Interest-rate adjustment 4.4 ÷ Y</div><div>${fmtN(gi.rate_adjustment, 2)}</div>
        <div><b>P/E after rate adjustment</b></div><div>${fmtX(gi.fair_pe_after_rates)}</div>
      </div>` : ""}

      <h3>Other views of value</h3>
      <div class="kv">
        <div>Analyst target (mean of ${ov.analyst_target?.analysts ?? "–"})</div><div>${money(ov.analyst_target?.mean, ccy)}</div>
        <div>Analyst range</div><div>${money(ov.analyst_target?.low, ccy)} – ${money(ov.analyst_target?.high, ccy)}</div>
        <div>Graham number (strict ceiling, no growth)</div><div>${money(ov.graham_number, ccy)}</div>
        <div>Forward EPS × S&amp;P 500 P/E</div><div>${money(ov.market_multiple, ccy)}</div>
      </div>
      <h3>Multiples</h3>
      <div class="kv">
        <div>P/E (trailing)</div><div>${fmtX(m.pe)}</div><div>P/E 5-yr median</div><div>${fmtX(m.pe_hist_median)}</div>
        <div>S&amp;P 500 P/E</div><div>${fmtX(m.market_pe)}</div><div>PEG</div><div>${fmtN(m.peg)}</div>
        <div>Price / book</div><div>${fmtX(m.pb)}</div><div>Price / sales</div><div>${fmtX(m.ps)}</div>
        <div>EV / EBITDA</div><div>${fmtX(m.ev_ebitda)}</div><div>Free cash flow yield</div><div>${fmtPct(m.fcf_yield, 1)}</div>
        <div>Earnings yield</div><div>${fmtPct(m.earnings_yield, 1)}</div><div>Enterprise value</div><div>${mC(m.enterprise_value)}</div>
      </div>
      ${years.some((y) => y.pe) ? `<h3>P/E at each year end</h3>${C.lines(cats, [{ name: "P/E", color: "var(--s1)", values: years.map((y) => y.pe) }], { fmt: (x) => x.toFixed(0) + "x" })}` : ""}
      <h3>Value checks</h3>${checksList(sc.value)}
    </div></section>

    <section class="sec" id="s-future"><div class="card"><h2>Future growth</h2>
      <div class="tablewrap"><table class="fin"><thead><tr><th>Consensus</th><th>Average</th><th>Range</th><th>Growth</th><th>#</th></tr></thead><tbody>
        ${estRow("eps", "0y", "EPS this FY", false)}${estRow("eps", "+1y", "EPS next FY", false)}
        ${estRow("revenue", "0y", "Revenue this FY", true)}${estRow("revenue", "+1y", "Revenue next FY", true)}</tbody></table></div>
      <p class="faint">Analyst consensus from Yahoo Finance. Growth is vs the prior fiscal year.</p>
      <h3>Future checks</h3>${checksList(sc.future)}
    </div></section>

    <section class="sec" id="s-past"><div class="card"><h2>Past performance</h2>
      <h3>Revenue, net income and free cash flow</h3>
      ${C.bars(cats, [{ name: "Revenue", color: "var(--s1)", values: years.map((y) => y.revenue) }, { name: "Net income", color: "var(--s2)", values: years.map((y) => y.net_income) }, { name: "Free cash flow", color: "var(--s3)", values: years.map((y) => y.fcf) }], { fmt: (x) => compact(x, 0) })}
      <h3>Margins</h3>
      ${C.lines(cats, [{ name: "Gross", color: "var(--s1)", values: years.map((y) => y.gross_margin) }, { name: "Operating", color: "var(--s2)", values: years.map((y) => y.operating_margin) }, { name: "Net", color: "var(--s3)", values: years.map((y) => y.net_margin) }], { fmt: (x) => (x * 100).toFixed(0) + "%", zero: true })}
      <h3>Earnings per share</h3>
      ${C.bars(cats, [{ name: "EPS", color: "var(--s1)", values: years.map((y) => y.eps) }], { fmt: (x) => x.toFixed(x < 10 ? 1 : 0), height: 140 })}
      <div class="kv" style="margin-top:10px">
        <div>EPS growth, last FY</div><div>${fmtPct(m.eps_growth_1y, 1, true)}</div>
        <div>EPS growth a year, ${m.eps_cagr_years ?? 5} yrs</div><div>${fmtPct(m.eps_cagr_5y, 1, true)}</div>
        <div>Revenue growth a year, ${m.revenue_cagr_years ?? 5} yrs</div><div>${fmtPct(m.revenue_cagr_5y, 1, true)}</div>
        <div>Return on equity</div><div>${fmtPct(m.roe, 1)}</div><div>Return on invested capital</div><div>${fmtPct(m.roic, 1)}</div>
        <div>Return on assets</div><div>${fmtPct(m.roa, 1)}</div>
      </div>
      <h3>Past checks</h3>${checksList(sc.past)}
    </div></section>

    <section class="sec" id="s-health"><div class="card"><h2>Financial health</h2>
      <h3>Debt, cash and equity</h3>
      ${C.bars(cats, [{ name: "Debt", color: "var(--s2)", values: years.map((y) => y.debt), keepColor: true }, { name: "Cash", color: "var(--s3)", values: years.map((y) => y.cash) }, { name: "Equity", color: "var(--s1)", values: years.map((y) => y.equity) }], { fmt: (x) => compact(x, 0) })}
      <div class="kv" style="margin-top:10px">
        <div>Total debt</div><div>${mC(m.debt)}</div><div>Cash &amp; short-term investments</div><div>${mC(m.cash)}</div>
        <div>Net debt</div><div>${mC(m.net_debt)}</div><div>Debt / equity</div><div>${fmtPct(m.debt_to_equity, 0)}</div>
        <div>Current ratio</div><div>${fmtX(m.current_ratio, 2)}</div><div>Interest cover (EBIT)</div><div>${m.interest_coverage == null ? "–" : fmtX(m.interest_coverage)}</div>
        <div>Operating cash flow / debt</div><div>${fmtPct(m.ocf_to_debt, 0)}</div><div>Equity / assets</div><div>${fmtPct(m.equity_to_assets, 1)}</div>
      </div>
      <p class="faint">Balance sheet as of ${fmtDate(r.ttm?.balance_sheet_date)}. Debt excludes lease liabilities.</p>
      <h3>Health checks</h3>${checksList(sc.health)}
    </div></section>

    <section class="sec" id="s-dividend"><div class="card"><h2>Dividend</h2>
      <div class="tiles" style="margin:0 0 8px">
        <div class="tile"><div class="t">Yield</div><div class="v num">${fmtPct(dv.yield, 2)}</div></div>
        <div class="tile"><div class="t">Per share (12m)</div><div class="v num">${money(dv.ttm_dps, ccy)}</div></div>
        <div class="tile"><div class="t">Earnings payout</div><div class="v num">${fmtPct(dv.payout_ratio, 0)}</div></div>
        <div class="tile"><div class="t">Cash payout</div><div class="v num">${fmtPct(dv.cash_payout_ratio, 0)}</div></div>
      </div>
      ${(dv.per_year || []).length ? `<h3>Dividend per share by year</h3>${C.bars(dv.per_year.map((x) => "'" + String(x.year).slice(-2)), [{ name: "DPS", color: "var(--s1)", values: dv.per_year.map((x) => x.dps) }], { fmt: (x) => x.toFixed(2), height: 140 })}
        <div class="kv" style="margin-top:8px"><div>5-year dividend growth a year</div><div>${fmtPct(dv.cagr_5y, 1, true)}</div><div>Years paid (last 10)</div><div>${dv.years_paid_last_10 ?? "–"}</div></div>` : `<p class="muted">No dividends paid.</p>`}
      <h3>Dividend checks</h3>${checksList(sc.dividend)}
    </div></section>

    <section class="sec" id="s-financials"><div class="card"><h2>Financial statements</h2>
      <div class="faint">Fiscal years, ${esc(ccy)}${r.fiscal_year_end ? `, year ends ${esc(r.fiscal_year_end.slice(2))}/${esc(r.fiscal_year_end.slice(0, 2))}` : ""}. Source: ${esc((r.sources || []).find((s) => s.what === "Financial statements")?.source || "")}</div>
      <h3>Income statement</h3>
      <div class="tablewrap"><table class="fin"><thead><tr><th></th>${years.map((y) => `<th>FY${y.fy}</th>`).join("")}</tr></thead><tbody>
        ${finRows("Revenue", "revenue", mC)}${finRows("Gross profit", "gross_profit", mC)}${finRows("Operating income", "operating_income", mC)}
        ${finRows("Net income", "net_income", mC)}${finRows("EPS (diluted)", "eps", (x) => money(x, ccy))}${finRows("Net margin", "net_margin", (x) => fmtPct(x, 1))}</tbody></table></div>
      <h3>Balance sheet</h3>
      <div class="tablewrap"><table class="fin"><thead><tr><th></th>${years.map((y) => `<th>FY${y.fy}</th>`).join("")}</tr></thead><tbody>
        ${finRows("Total assets", "total_assets", mC)}${finRows("Total liabilities", "total_liabilities", mC)}${finRows("Equity", "equity", mC)}
        ${finRows("Cash", "cash", mC)}${finRows("Debt", "debt", mC)}${finRows("Shares (listing basis)", "shares", (x) => compact(x))}</tbody></table></div>
      <h3>Cash flow</h3>
      <div class="tablewrap"><table class="fin"><thead><tr><th></th>${years.map((y) => `<th>FY${y.fy}</th>`).join("")}</tr></thead><tbody>
        ${finRows("Operating cash flow", "cfo", mC)}${finRows("Capital spending", "capex", mC)}${finRows("Free cash flow", "fcf", mC)}
        ${finRows("Stock-based pay", "sbc", mC)}${finRows("Dividends paid", "dividends_paid", mC)}${finRows("Buybacks", "buybacks", mC)}</tbody></table></div>
      ${qs.length ? `<h3>Last ${qs.length} quarters</h3><div class="tablewrap"><table class="fin"><thead><tr><th></th>${qs.map((x) => `<th>${fmtDate(x.end).slice(3)}</th>`).join("")}</tr></thead><tbody>
        <tr><td>Revenue</td>${qs.map((x) => `<td>${mC(x.revenue)}</td>`).join("")}</tr>
        <tr><td>Operating income</td>${qs.map((x) => `<td>${mC(x.operating_income)}</td>`).join("")}</tr>
        <tr><td>Net income</td>${qs.map((x) => `<td>${mC(x.net_income)}</td>`).join("")}</tr>
        <tr><td>EPS</td>${qs.map((x) => `<td>${money(x.eps, ccy)}</td>`).join("")}</tr>
        <tr><td>Operating cash flow</td>${qs.map((x) => `<td>${mC(x.cfo)}</td>`).join("")}</tr>
        <tr><td>Free cash flow</td>${qs.map((x) => `<td>${mC(x.fcf)}</td>`).join("")}</tr></tbody></table></div>` : ""}
    </div></section>

    <section class="sec" id="s-filings"><div class="card"><h2>SEC filings</h2>
      ${r.sec ? `<div class="faint">CIK ${r.sec.cik}. <a href="${esc(r.sec.sec_page)}" target="_blank" rel="noopener">All filings on SEC.gov</a></div>
        ${(fl.flagged || []).length ? `<h3>Worth a closer look (last 12 months)</h3><ul class="bullets">${fl.flagged.map((f) => `<li><span class="mark n">${icon("alert")}</span><span><a href="${esc(f.url)}" target="_blank" rel="noopener">8-K ${fmtDate(f.filed)}</a>: ${f.items.filter((i) => i.flag).map((i) => esc(i.label)).join(", ")}</span></li>`).join("")}</ul>` : ""}
        <h3>Annual reports</h3>${filingList(fl.annual)}
        <h3>Quarterly reports</h3>${filingList(fl.quarterly)}
        <h3>Current reports (8-K), ${fl.eight_k_last_12m ?? 0} in the last 12 months</h3>${filingList(fl.current)}
        ${STATIC ? "" : `<h3>As-filed XBRL data (Company Concept API)</h3>
        <div class="row" style="gap:8px"><select id="ctag" class="pick" aria-label="XBRL figure" style="flex:1;min-width:0">
          ${CONCEPTS.map(([t, l]) => `<option value="${t}">${l}</option>`).join("")}<option value="__custom">Other tag…</option></select>
          <button class="btn small" id="cgo">Show</button></div>
        <div id="cout" style="margin-top:8px"></div>`}`
      : r.sec_status === "not_configured"
        ? `<p class="warn">SEC data is switched off. Add your contact e-mail in <a href="#/settings">Settings</a> to load this company's 10-K, 10-Q and 8-K filings. Financials below come from Yahoo Finance until then.</p>`
        : r.sec_status === "error"
          ? `<p class="warn">SEC EDGAR could not be reached just now; financials come from Yahoo Finance. Try “Refresh data now” later.</p>`
          : `<p class="muted">${esc(r.symbol)} does not file with the SEC (listed outside the US), so there are no EDGAR filings. Financials come from Yahoo Finance.</p>`}
    </div></section>

    <section class="sec" id="s-about"><div class="card"><h2>About</h2>
      <div class="kv">
        <div>Sector</div><div>${esc(r.profile?.sector || "–")}</div><div>Industry</div><div>${esc(r.profile?.industry || "–")}</div>
        ${r.sec ? `<div>SEC industry (SIC)</div><div>${esc(r.sec.sic_description || "–")}</div><div>Incorporated</div><div>${esc(r.sec.state || "–")}</div><div>Head office</div><div>${esc(r.sec.city || "–")}</div>` : ""}
        <div>Country</div><div>${esc(r.profile?.country || "–")}</div><div>Employees</div><div>${r.profile?.employees ? fmtN(r.profile.employees, 0) : "–"}</div>
        <div>52-week range</div><div>${money(r.week52?.low, ccy)} – ${money(r.week52?.high, ccy)}</div>
      </div>
      ${r.profile?.summary ? `<p class="summary-text" id="summ">${esc(r.profile.summary)}</p><button class="linkbtn" id="more">Read more</button>` : ""}
      ${r.profile?.website ? `<a class="tap-row" style="color:var(--accent)" href="${esc(r.profile.website)}" target="_blank" rel="noopener">${esc(r.profile.website.replace(/^https?:\/\//, ""))}</a>` : ""}
    </div></section>
    ${sourcesCard(r)}`;
  }

  /* The six core parameters in full: each one, the stock's value, where it sits against the limit. */
  function coreCard(r) {
    const c = r.core;
    if (!c) return `<section class="sec" id="s-core"><div class="card"><h2>Core parameters</h2>
      <p class="muted">There isn't enough financial data to check the six core parameters for this stock.</p></div></section>`;
    const failed = c.checks.filter((x) => x.passed === false);
    const nodata = c.checks.filter((x) => x.passed !== true && x.passed !== false);
    const parts = [];
    if (failed.length) parts.push("Missing " + joinNames(failed.map((x) => `<b>${esc(x.name)}</b> (${esc(x.display)}, needs ${nb(x.rule)})`)) + ".");
    if (nodata.length) parts.push("No data for " + joinNames(nodata.map((x) => `<b>${esc(x.name)}</b>`)) + ".");
    const rows = c.checks.map((x) => {
      const cls = x.passed === true ? "pass" : x.passed === false ? "fail" : "na";
      const lim = trackPos(x.id, x.limit), dot = trackPos(x.id, x.value);
      const zone = lim === null ? "" : x.direction === "below"
        ? `<i class="zone lo" style="left:0;width:${lim}%"></i>` : `<i class="zone hi" style="left:${lim}%;right:0"></i>`;
      return `<li class="rule ${cls}">
        <div class="rule-top"><span class="rule-name">${esc(x.name)} <span class="rule-need">needs ${nb(x.rule)}</span></span>
          <span class="rule-val">${esc(x.display)}</span>${mark(x.passed)}</div>
        ${lim !== null ? `<div class="track" aria-hidden="true">${zone}<i class="limit" style="left:${lim}%"></i>${dot !== null ? `<i class="pt" style="left:clamp(7px, ${dot}%, calc(100% - 7px))"></i>` : ""}</div>` : ""}
        <div class="rule-det">${esc(x.detail)}</div></li>`;
    }).join("");
    const src = (c.sources || []).map((s) => `<li>${esc(s.what)}: ${esc(s.source)}${s.fetched_at ? `, fetched ${fmtDateTime(s.fetched_at)}` : ""}</li>`).join("");
    return `<section class="sec" id="s-core"><div class="card draw">
      <div class="verdictline">${ring(c, 92)}<div class="say"><div class="word ${c.status === "ok" ? "v-ok" : "v-not"}">${esc(c.label)}</div>
        <p>${c.status === "ok" ? "Passes all six core parameters, so it is on your Pass list while it stays in your watchlist." : parts.join(" ")}</p></div></div>
      <ul class="rules">${rows}</ul>
      <p class="faint" style="margin:10px 0 0">On each scale the green side passes and the line marks the limit. A value exactly on the limit does not pass. A research screen, not advice.</p>
      ${src ? `<ul class="faint src">${src}</ul>` : ""}
    </div></section>`;
  }

  /* The simple valuation picture: gauge, plain sentence, zones in prices, the two methods. */
  function fairValueCard(r) {
    const v = r.valuation || {}, ccy = r.currency, price = r.metrics?.price;
    const vd = v.verdict, fv = v.fair_value;
    const [m1, m2] = v.methods || [{}, {}];
    const ratio = vd ? 1 - vd.discount : null;
    const plain = vd
      ? `At <b>${money(price, ccy)}</b> the share costs ${ratio >= 2 ? `<b>${ratio.toFixed(1)} times</b>` : `<b>${fmtPct(Math.abs(vd.discount), 0)} ${vd.discount >= 0 ? "less" : "more"}</b> than`} its fair value of <b>${money(fv, ccy)}</b>. ${esc(vd.explain)}`
      : "Neither method can value this company right now (for example, it is losing money and burning cash), so there is no cheap or expensive verdict.";
    const zonesRows = vd ? vd.zones.map((z) => {
      const here = z.label === vd.label;
      const range = z.from == null ? `below ${money(z.to, ccy)}` : z.to == null ? `above ${money(z.from, ccy)}` : `${money(z.from, ccy)} – ${money(z.to, ccy)}`;
      return `<div class="zrow ${here ? "here" : ""}"><i class="zdot zone-${zoneSlug(z.label)}"></i><span class="zl">${esc(z.label)}${here ? ", now" : ""}</span><span class="zr">${range}</span></div>`;
    }).join("") : "";
    // each method and today's price as bars on one scale; the lower method is the fair value
    const both = [m1, m2].filter((m) => isNum(m.fair_value) && m.fair_value > 0);
    const top = Math.max(...both.map((m) => m.fair_value), isNum(price) ? price : 0, 1);
    const bar = (x) => (isNum(x) && x > 0 ? `<div class="bar" style="width:${(x / top) * 100}%"></div>` : "");
    const method = (m) => {
      const used = v.used != null && m.key === v.used;
      return `<div class="method${used ? " used" : ""}"><div class="spread"><span class="nm">${esc(m.short || m.name || "")}${used ? `<span class="used-tag">${both.length === 2 ? "Lower, so it is the fair value" : "Fair value"}</span>` : ""}</span>
        <span class="val">${isNum(m.fair_value) ? money(m.fair_value, ccy) : "n/a"}</span></div>${bar(m.fair_value)}
        <p class="faint">${esc(m.not_meaningful || m.simple || "")}</p></div>`;
    };
    const spread = both.length === 2 ? Math.max(m1.fair_value, m2.fair_value) / Math.min(m1.fair_value, m2.fair_value) : 1;
    return `<div class="card">
      <h2>Is it cheap or expensive?</h2>
      <div class="fv">${C.gauge(ratio, { active: vd?.label })}
        <div>${vd ? verdictChip(vd, true) : '<span class="chip">Not estimated</span>'}</div>
        <p class="plain">${plain}</p></div>
      ${zonesRows ? `<div class="zones">${zonesRows}</div>` : ""}
      <h3 style="margin-bottom:0">Two ways to value it</h3>
      ${method(m1)}${method(m2)}
      ${isNum(price) ? `<div class="method price"><div class="spread"><span class="nm">Price today</span><span class="val">${money(price, ccy)}</span></div>${bar(price)}</div>` : ""}
      ${spread >= 3 ? `<p class="warn small">The two methods are far apart here (${spread.toFixed(spread >= 10 ? 0 : 1)} times), so treat this fair value as a rough, cautious guide.</p>` : ""}
      <p class="faint">Fair value is the lower of the two, the cautious choice. Model estimates for research, not advice. “Valuation” above shows every input and formula.</p>
    </div>`;
  }

  const CONCEPTS = [
    ["Revenues", "Revenue (Revenues)"], ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenue (from customers)"],
    ["NetIncomeLoss", "Net income"], ["EarningsPerShareDiluted", "EPS, diluted"], ["Assets", "Total assets"],
    ["Liabilities", "Total liabilities"], ["StockholdersEquity", "Shareholders' equity"],
    ["NetCashProvidedByUsedInOperatingActivities", "Operating cash flow"], ["PaymentsToAcquirePropertyPlantAndEquipment", "Capital spending"],
    ["LongTermDebt", "Long-term debt"], ["CashAndCashEquivalentsAtCarryingValue", "Cash"], ["PaymentsOfDividends", "Dividends paid"],
    ["PaymentsForRepurchaseOfCommonStock", "Share buybacks"], ["ResearchAndDevelopmentExpense", "R&D expense"],
  ];
  function filingList(rows) {
    if (!rows || !rows.length) return `<p class="faint">None found.</p>`;
    return `<div>${rows.map((f) => `<a href="${esc(f.url)}" target="_blank" rel="noopener" class="tap-row">
      <div class="spread"><span><b>${esc(f.form)}</b>${f.period ? ` <span class="faint">period ${fmtDate(f.period)}</span>` : ""}</span><span class="faint">filed ${fmtDate(f.filed)}</span></div>
      ${f.items && f.items.length ? `<div style="font-size:13px" class="${f.items.some((i) => i.flag) ? "warn" : "muted"}">${f.items.filter((i) => i.code !== "9.01").map((i) => esc(i.label)).join(", ")}</div>` : ""}</a>`).join("")}</div>`;
  }

  function wireStock(body, r) {
    const btn = body.querySelector("#more");
    if (btn) btn.onclick = () => { body.querySelector("#summ").classList.toggle("open"); btn.textContent = btn.textContent === "Read more" ? "Show less" : "Read more"; };
    const ref = body.querySelector("#refresh");
    if (ref) ref.onclick = async () => {
      if (STATIC) return staticAction("refresh");
      ref.textContent = "Refreshing…";
      try { await api(`/stock/${encodeURIComponent(r.symbol)}?refresh=true`); route(); } catch (e) { toast(e.message); ref.textContent = "Refresh data now"; }
    };
    const go = body.querySelector("#cgo");
    if (go) go.onclick = async () => {
      let tag = body.querySelector("#ctag").value;
      if (tag === "__custom") { tag = (prompt("XBRL tag (us-gaap), e.g. InventoryNet") || "").trim(); if (!tag) return; }
      const out = body.querySelector("#cout");
      out.innerHTML = spinner();
      try {
        const c = await api(`/sec/${encodeURIComponent(r.symbol)}/concept/${encodeURIComponent(tag)}`);
        out.innerHTML = `<div style="font-size:14px;font-weight:650">${esc(c.label || tag)}</div><div class="faint">${esc(c.description || "").slice(0, 220)}</div>
          ${c.units.map((u) => `<div class="tablewrap" style="margin-top:6px"><table class="fin"><thead><tr><th>Period end</th><th>Value (${esc(u.unit)})</th><th>Form</th><th>Filed</th><th>Period</th></tr></thead><tbody>
          ${u.values.slice(0, 40).map((x) => `<tr><td>${fmtDate(x.end)}</td><td>${Math.abs(x.value) >= 1e5 ? compact(x.value) : fmtN(x.value)}</td><td>${esc(x.form)}</td><td>${fmtDate(x.filed)}</td><td>${esc(x.fp || "")} ${esc(x.fy || "")}</td></tr>`).join("")}</tbody></table></div>`).join("")}
          <p class="faint">Exactly as filed with the SEC (restated figures appear more than once). Fetched ${fmtDateTime(c.fetched_at)}.</p>`;
      } catch (e) { out.innerHTML = `<p class="bad">${esc(e.message)}</p>`; }
    };
  }

  function fundBody(r) {
    const f = r.fund || {}, ccy = r.currency, dv = r.dividend || {};
    const ret = f.returns || {};
    const sect = Object.entries(f.sectors || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    return `
    <section class="sec" id="s-overview">${priceCard()}
      <div class="tiles">
        <div class="tile"><div class="t">Expense ratio</div><div class="v num">${fmtPct(f.expense_ratio, 2)}</div></div>
        <div class="tile"><div class="t">Yield (12m)</div><div class="v num">${fmtPct(f.yield, 2)}</div></div>
        <div class="tile"><div class="t">Assets</div><div class="v num">${moneyC(f.assets, ccy === "GBp" ? "GBP" : ccy)}</div></div>
        <div class="tile"><div class="t">P/E of holdings</div><div class="v num">${fmtX(f.trailing_pe)}</div></div>
      </div>
      <div class="card"><h2>Total return a year</h2><div class="grid4">
        ${["1y", "3y", "5y", "10y"].map((k) => `<div><div class="faint">${k.toUpperCase()}</div><div class="num ${ret[k] >= 0 ? "good" : "bad"}" style="font-weight:700">${fmtPct(ret[k], 1)}</div></div>`).join("")}</div>
        <p class="faint">Dividends reinvested, from adjusted prices.</p>
        <div class="kv"><div>Category</div><div>${esc(f.category || "–")}</div><div>Fund family</div><div>${esc(f.family || "–")}</div></div>
        ${r.profile?.summary ? `<p class="summary-text open">${esc(r.profile.summary)}</p>` : ""}</div>
    </section>
    <section class="sec" id="s-holdings"><div class="card"><h2>Top holdings</h2>
      ${(f.top_holdings || []).length ? f.top_holdings.map((h) => `<a href="#/stock/${encodeURIComponent(h.symbol)}" class="tap-row" style="padding:6px 0">
        <div class="spread" style="font-size:14px"><span><b>${esc(h.symbol)}</b> <span class="muted">${esc(h.name || "")}</span></span><span class="num">${fmtPct(h.weight, 2)}</span></div>
        <div class="hbar"><div style="width:${Math.min(100, (h.weight || 0) * 100 * 4)}%"></div></div></a>`).join("") : `<p class="muted">Not available.</p>`}
      ${sect.length ? `<h3>Sectors</h3>${sect.map(([k, v]) => `<div class="hrow"><div class="spread"><span>${esc(k.replace(/_/g, " ").replace("realestate", "real estate").replace(/^./, (c) => c.toUpperCase()))}</span><span class="num">${fmtPct(v, 1)}</span></div><div class="hbar"><div style="width:${v * 100}%"></div></div></div>`).join("")}` : ""}
    </div></section>
    <section class="sec" id="s-dividend"><div class="card"><h2>Distributions</h2>
      ${(dv.per_year || []).length ? C.bars(dv.per_year.map((x) => "'" + String(x.year).slice(-2)), [{ name: "Per share", color: "var(--s1)", values: dv.per_year.map((x) => x.dps) }], { fmt: (x) => x.toFixed(2), height: 140 }) : `<p class="muted">No distributions.</p>`}
      <div class="kv" style="margin-top:8px"><div>Paid in last 12 months</div><div>${money(dv.ttm_dps, ccy)}</div></div>
    </div></section>
    ${sourcesCard(r)}`;
  }

  /* ================================================================ start */
  if (STATIC) {
    // GitHub version: reuse the unlock key this device saved, if any
    Promise.all([keyGet(), ghLoad()]).then(([k, gh]) => { state.key = k || null; state.gh = gh; route(); });
  } else {
    api("/status").then((s) => { state.status = s; }).catch(() => {});
    route();
  }
})();
