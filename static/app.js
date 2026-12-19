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
    return `<span class="chip zone zone-${zoneSlug(v.label)}${big ? " big" : ""}">${esc(v.label)}</span>`;
  }
  function toast(msg) {
    const t = document.createElement("div");
    t.className = "toast"; t.textContent = msg;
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
    app.innerHTML = `
      <div class="topbar"><h1>Analyst</h1></div>
      <div class="card"><h2>Enter your passphrase</h2>
        <p class="muted" style="font-size:14px">Your watchlist, portfolio and analysis are encrypted. Enter the passphrase you saved on GitHub (SITE_PASSPHRASE). This iPhone then keeps an unreadable unlock key, not the passphrase, until you tap Forget in Settings.</p>
        ${msg ? `<p class="warn" style="font-size:14px">${esc(msg)}</p>` : ""}
        <form id="unlock"><div class="field"><input id="pp" type="password" autocomplete="current-password" placeholder="Passphrase"></div>
        <button class="btn block" id="go" type="submit">Unlock</button></form>
        <div id="uerr" style="margin-top:8px"></div></div>`;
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
        text: `The app updates by itself: ${STATIC.schedule || "every morning"}, and about 2 minutes after you change a file. To update right now, open the workflow, tap Run workflow, then the green Run workflow button.`,
        link: `${gh}/actions/workflows/publish-app.yml`, btn: "Open the update on GitHub" },
    }[kind];
    sheet(`<h2>${esc(k.title)}</h2><p class="muted" style="font-size:14px">${esc(k.text)}</p>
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
  async function toggleWatch(sym, btn) {
    if (STATIC) {
      if (!state.gh) return githubSheet("watch", sym);
      const adding = !state.watch.has(sym);
      const ok = await ghDo(adding ? `Added ${sym}` : `Removed ${sym}`,
        (api) => (adding ? api.addWatch(sym) : api.removeWatch(sym)));
      if (ok) {
        if (adding) state.watch.add(sym); else state.watch.delete(sym);
        if (btn) { btn.classList.toggle("on", adding); btn.textContent = adding ? "★" : "☆"; }
      }
      return ok;
    }
    try {
      if (state.watch.has(sym)) { await del("/watchlist/" + encodeURIComponent(sym)); state.watch.delete(sym); toast(`Removed ${sym}`); }
      else { await post("/watchlist", { symbol: sym }); state.watch.add(sym); toast(`Added ${sym} to watchlist`); }
      if (btn) { btn.classList.toggle("on", state.watch.has(sym)); btn.textContent = state.watch.has(sym) ? "★" : "☆"; }
    } catch (e) { toast(e.message); }
  }

  /* ================================================================ router */
  function setTab(name) {
    document.querySelectorAll(".tabbar a").forEach((a) => a.classList.toggle("active", a.dataset.tab === name));
  }
  async function route() {
    const h = location.hash.replace(/^#/, "") || "/";
    const parts = h.split("/").filter(Boolean);
    window.scrollTo(0, 0);
    if (STATIC && !state.key) return showUnlock();
    try {
      if (parts[0] === "stock" && parts[1]) { setTab(""); return await viewStock(decodeURIComponent(parts[1]).toUpperCase()); }
      if (parts[0] === "watchlist") { setTab("watchlist"); return await viewWatchlist(); }
      if (parts[0] === "portfolio") { setTab("portfolio"); return await viewPortfolio(); }
      if (parts[0] === "search") { setTab("search"); return viewSearch(); }
      if (parts[0] === "settings") { setTab(""); return await viewSettings(); }
      setTab("home"); return await viewHome();
    } catch (e) {
      if (e.message === "Locked") return;      // unlock screen already shown
      app.innerHTML = `<div class="empty"><div class="big">⚠️</div>${esc(e.message)}<br><br><button class="btn secondary" onclick="location.reload()">Try again</button></div>`;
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
    const step = (n, html) => `<li style="display:flex;gap:10px;margin:10px 0"><span class="mnum" style="flex:none">${n}</span><span>${html}</span></li>`;
    return `<div class="card" id="installcard" style="border:1px solid var(--accent)">
      <div class="spread"><h2 style="margin:0">Add Analyst to your Home Screen</h2>
        <button class="linkbtn" id="hideinstall" aria-label="Hide">Hide</button></div>
      <ol style="list-style:none;padding:0;margin:8px 0 0;font-size:14px">
        ${step(1, "This page must be open in the <b>Safari app</b> (blue compass icon). If you see <b>Done</b> in the top-left corner, you are inside another app: tap the <b>compass</b> icon at the bottom to open in Safari.")}
        ${step(2, "Tap <b>•••</b> at the right end of the address bar, then <b>Share</b>. (Older layout: tap the Share icon, a square with an arrow up.)")}
        ${step(3, "<b>Swipe the sheet up</b> to see all actions, then tap <b>Add to Home Screen</b>. Not there? Scroll to the bottom, tap <b>Edit Actions…</b>, tap the green <b>+</b> next to Add to Home Screen, then <b>Done</b>.")}
        ${step(4, "Keep <b>Open as Web App</b> switched on and tap <b>Add</b>. Then open the new <b>Analyst</b> icon.")}
      </ol>
      <p class="faint">Use a normal Safari tab, not Private Browsing.</p></div>`;
  }

  /* US market open/closed, worked out on the phone (correct even when the data is a snapshot). */
  function marketNow() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    const mins = (+parts.hour % 24) * 60 + +parts.minute;
    return { open: !["Sat", "Sun"].includes(parts.weekday) && mins >= 570 && mins < 960, time: `${parts.hour}:${parts.minute}` };
  }
  function nextBuild() {
    const n = new Date(), h = STATIC?.cron_utc_hour ?? 11;
    let t = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), h, 0));
    if (t <= n) t = new Date(t.getTime() + 86400000);
    return t;
  }

  /* ================================================================ dashboard */
  async function viewHome() {
    app.innerHTML = `<div class="topbar"><h1>Dashboard</h1></div>${spinner("Loading markets…")}`;
    const [d, st] = await Promise.all([api("/dashboard"), api("/status").catch(() => null)]);
    state.watchCount = d.watch_count;
    const mk = marketNow();
    const now = new Date();
    const tiles = d.markets.map((m) => {
      const isYield = m.symbol === "^TNX";
      const v = isYield ? (isNum(m.price) ? m.price.toFixed(2) + "%" : "–") : fmtN(m.price, m.price > 1000 ? 0 : 2);
      return `<div class="tile"><div class="t">${esc(m.name)}</div><div class="v num">${v}</div>
        <div class="num ${m.change_pct >= 0 ? "good" : "bad"}" style="font-size:13px;font-weight:650">${fmtPct(m.change_pct, 2, true)}</div></div>`;
    }).join("");
    const t = d.portfolio.totals;
    const port = t.value > 0
      ? `<a class="card" style="display:block;color:inherit" href="#/portfolio"><div class="spread"><h2 style="margin:0">Portfolio</h2><span class="faint">${esc(t.currency)}</span></div>
          <div style="font-size:30px;font-weight:750" class="num">${money(t.value, t.currency)}</div>
          <div class="row" style="gap:14px;font-size:14px"><span class="${t.day_change >= 0 ? "good" : "bad"} num">Today ${money(t.day_change, t.currency)} (${fmtPct(t.day_change_pct, 2, true)})</span>
          <span class="${t.gain >= 0 ? "good" : "bad"} num">Total ${fmtPct(t.gain_pct, 1, true)}</span></div></a>`
      : `<a class="card" style="display:block;color:inherit" href="#/portfolio"><h2>Portfolio</h2><div class="muted">No holdings yet. Add trades or import an Interactive Brokers statement →</div></a>`;
    const under = d.undervalued.length
      ? `<div class="list">${d.undervalued.map(rowSummary).join("")}</div>`
      : `<div class="card muted">Add stocks to your watchlist to see which look cheapest against their estimated fair value.</div>`;
    const movers = d.movers.length ? `<h2 style="font-size:20px;margin:22px 0 4px">Biggest moves today</h2><div class="list">${d.movers.map(rowSummary).join("")}</div>` : "";
    app.innerHTML = `
      <div class="topbar"><h1>Dashboard</h1><span class="chip ${mk.open ? "good" : ""}">${mk.open ? "US market open" : "US market closed"}</span>
        <a class="iconbtn" href="#/settings" aria-label="Settings">⚙</a></div>
      <div class="faint">New York ${esc(mk.time)} ET · your time ${pad(now.getHours())}:${pad(now.getMinutes())} · ${fmtDate(now.toISOString())}</div>
      ${STATIC && st ? `<div class="chip accent" style="margin-top:8px">Snapshot of ${fmtDateTime(st.built_at)} · next ${fmtDateTime(nextBuild().toISOString())}</div>` : ""}
      ${installCard()}
      <div class="tiles">${tiles}</div>
      ${port}
      <h2 style="font-size:20px;margin:22px 0 4px">Watchlist: cheapest vs fair value</h2>
      <div class="faint">Fair value = average of a discounted cash flow and the Graham formula. Model output, not advice.</div>
      ${under}
      ${movers}
      ${dataCard(st)}
      <p class="faint">Prices from Yahoo Finance, may be delayed 15-20 min. Financials from SEC EDGAR filings where available.</p>`;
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
      setTimeout(viewHome, 15000);
    };
  }

  /* ================================================================ settings */
  async function viewSettings() {
    if (STATIC) {
      const st = await api("/status");
      const newPass = "https://github.com/settings/personal-access-tokens/new";
      const ghCard = state.gh
        ? `<div class="card"><div class="spread"><h2 style="margin:0">GitHub connection</h2><span class="chip good">Connected</span></div>
            <p class="muted" style="font-size:14px">Signed in as <b>@${esc(state.gh.login || "you")}</b>. Adding stocks and trades, importing IBKR statements and "Update now" happen right here in the app.</p>
            <p class="faint">The pass is stored only on this iPhone, encrypted. To cancel it everywhere: github.com → Settings → Developer settings → Fine-grained tokens.</p>
            <button class="btn secondary block" id="ghoff">Disconnect GitHub on this device</button></div>`
        : `<div class="card"><div class="spread"><h2 style="margin:0">GitHub connection</h2><span class="chip">Not connected</span></div>
            <p class="muted" style="font-size:14px">Connect once to add stocks and trades and start updates right inside the app, with no GitHub pages. You need a GitHub "pass" (fine-grained access token) that only works for your sp-analysis repository.</p>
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
        <div class="topbar"><a class="back" href="#/">‹ Dashboard</a></div>
        <div class="topbar"><h1>Settings</h1></div>
        ${ghCard}
        ${dataCard(st)}
        <div class="card"><h2>Privacy</h2>
          <ul class="bullets rew" style="font-size:14px">
            <li>Your data is published encrypted (AES-256). Without your passphrase it can't be read.</li>
            <li>Your passphrase is never stored. This iPhone keeps an unlock key that can't be read back.</li>
            <li>Your SEC e-mail and passphrase are GitHub secrets in your private repository.</li>
          </ul>
          <button class="btn secondary block" id="forget">Forget passphrase on this device</button></div>
        <div class="card"><h2>Import from Interactive Brokers</h2>
          <p class="muted" style="font-size:14px">${state.gh ? "Pick the IBKR CSV statement you saved in Files; the next update reads it." : "Upload your IBKR CSV statement on GitHub; the next update reads it."}</p>
          <button class="btn secondary block" data-act="import">${state.gh ? "Import IBKR statement" : "Upload statement on GitHub"}</button></div>`;
      bindActions(app);
      app.querySelector("#forget").onclick = async () => {
        await keyDel(); state.key = null; memo.clear(); toast("Forgotten on this device"); showUnlock();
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
    app.innerHTML = `<div class="topbar"><a class="back" href="#/">‹ Dashboard</a></div>${spinner()}`;
    const s = await api("/settings");
    const sec = s.sec || {};
    const stateChip = sec.state === "ok" ? '<span class="chip good">Connected</span>'
      : sec.state === "error" ? '<span class="chip bad">Not reachable</span>' : '<span class="chip warn">Off</span>';
    app.innerHTML = `
      <div class="topbar"><a class="back" href="#/">‹ Dashboard</a></div>
      <div class="topbar"><h1>Settings</h1></div>
      <div class="card">
        <div class="spread"><h2 style="margin:0">SEC EDGAR data</h2>${stateChip}</div>
        <p class="muted" style="font-size:14px">The SEC gives free access to every US company's filings (10-K, 10-Q, 8-K), but asks each app to identify itself with a name and a contact e-mail.</p>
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
        <ul class="bullets rew" style="font-size:14px">
          <li>Saved only on your PC (stock-app/userdata/settings.json). It is never committed or uploaded to GitHub.</li>
          <li>Sent only to sec.gov, inside each data request, as SEC requires.</li>
          <li>The app shows it masked; the full address is never sent back to the phone.</li>
        </ul>
      </div>
      <div class="card"><h2>Daily updates</h2>
        <p class="muted" style="font-size:14px">With SEC connected, every watchlist and portfolio stock is re-read from SEC filings each day at 06:00 New York time, and any stock you open refreshes once its SEC data is a day old. New 10-K, 10-Q and 8-K filings appear after the next refresh, or straight away with "Refresh data now" on a stock page.</p>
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
      return `<div class="card"><div class="spread"><h2 style="margin:0">Data</h2><span class="chip ${st.sec?.state === "ok" ? "good" : "warn"}">${st.sec?.state === "ok" ? "SEC connected" : "SEC off"}</span></div>
        <div class="kv" style="margin-top:10px">
          <div>Version</div><div>GitHub (snapshot)</div>
          <div>Snapshot taken</div><div>${fmtDateTime(st.built_at)}</div>
          <div>Next update</div><div>${fmtDateTime(nextBuild().toISOString())}</div>
          <div>Stocks analysed</div><div>${(st.symbols || []).length}</div>
        </div>
        ${st.sec?.state !== "ok" ? `<p class="warn" style="font-size:13px">SEC data is off on GitHub: add the SEC_USER_AGENT secret in the repository settings.</p>` : ""}
        ${issues.length ? `<p class="bad" style="font-size:13px">${issues.map(esc).join("<br>")}</p>` : ""}
        ${state.updating ? `<p class="chip accent" style="margin:6px 0">⏳ Updating your app… started ${fmtDateTime(new Date(state.updating.since).toISOString()).slice(11)}</p>` : ""}
        <p class="faint">Updates by itself every morning (06:00 New York) and about 2 minutes after you change your watchlist or trades.</p>
        ${state.gh
          ? `<div class="grid2"><button class="btn secondary" data-act="watch">Add a stock</button><button class="btn secondary" data-act="trade">Add a trade</button></div>
             <button class="btn secondary block" data-act="refresh" style="margin-top:8px">Update now</button>`
          : `<div class="grid2"><button class="btn secondary" data-act="watch">Edit watchlist</button><button class="btn secondary" data-act="trade">Edit trades</button></div>
             <button class="btn secondary block" data-act="refresh" style="margin-top:8px">Update now on GitHub</button>
             <p class="faint" style="margin-top:8px"><a href="#/settings">Connect GitHub in Settings</a> to make these changes right inside the app.</p>`}</div>`;
    }
    const s = st.sec || {}, dr = st.daily_refresh || {};
    if (s.state === "off") {
      return `<div class="card" style="border:1px solid var(--warn)"><h2 class="warn">SEC data is off</h2>
        <p class="muted" style="font-size:14px">SEC needs a contact e-mail before it shares filings. Add yours once in Settings: it stays on your PC and goes only to sec.gov. Until then US companies use Yahoo statements (about 4 years).</p>
        <a class="btn block" href="#/settings">Add my e-mail for SEC data</a></div>`;
    }
    if (s.state === "error") {
      return `<div class="card" style="border:1px solid var(--bad)"><h2 class="bad">SEC EDGAR not reachable</h2><p class="muted" style="font-size:14px">${esc(s.message)}</p>
        <a class="btn secondary block" href="#/settings">Check SEC settings</a></div>`;
    }
    return `<div class="card"><div class="spread"><h2 style="margin:0">Data</h2><span class="chip good">SEC connected</span></div>
      <div class="kv" style="margin-top:10px">
        <div>Daily refresh</div><div>${dr.next_run_utc ? fmtDateTime(dr.next_run_utc).slice(11) : "–"} your time (${esc(dr.time_et || "")} New York)</div>
        <div>Last refresh</div><div>${dr.last_run_utc ? `${fmtDateTime(dr.last_run_utc)} · ${dr.last_count} stocks` : "not yet (runs daily)"}</div>
        <div>Next refresh</div><div>${dr.next_run_utc ? fmtDateTime(dr.next_run_utc) : "–"}</div>
      </div>
      ${(dr.last_errors || []).length ? `<p class="bad" style="font-size:13px">${dr.last_errors.map(esc).join("<br>")}</p>` : ""}
      <p class="faint">Every watchlist and portfolio stock is re-read from SEC filings and Yahoo prices each day. Any stock you open also refreshes once its SEC data is a day old.</p>
      <button class="btn secondary block" id="refreshall" ${dr.running ? "disabled" : ""}>${dr.running ? "Refreshing…" : "Refresh all my stocks now"}</button></div>`;
  }

  function miniRadar(scores) {
    if (!scores || Object.values(scores).every((v) => v == null)) return `<div style="width:38px"></div>`;
    return `<div style="flex:none">${C.radar(scores, 38, { labels: false })}</div>`;
  }
  function rowSummary(w) {
    if (w.error) return `<a class="item" href="#/stock/${encodeURIComponent(w.symbol)}"><div class="main"><div class="sym">${esc(w.symbol)}</div><div class="name bad">${esc(w.error)}</div></div></a>`;
    return `<a class="item" href="#/stock/${encodeURIComponent(w.symbol)}" style="color:inherit">
      ${miniRadar(w.scores)}
      <div class="main"><div class="row" style="gap:6px"><span class="sym">${esc(w.symbol)}</span>${w.type === "ETF" ? '<span class="chip accent">ETF</span>' : ""}</div>
        <div class="name">${esc(w.name)}</div></div>
      <div class="right"><div class="price num">${money(w.price, w.currency)}</div>
        <div class="row" style="gap:4px;justify-content:flex-end;margin-top:3px">${verdictChip(w.verdict)}${chg(w.change_pct)}</div></div></a>`;
  }

  /* ================================================================ watchlist */
  async function viewWatchlist() {
    app.innerHTML = `<div class="topbar"><h1>Watchlist</h1></div>${spinner("Analysing your stocks… (first load can take a few seconds per stock)")}`;
    const rows = await loadWatch();
    if (rows === null) throw new Error("Could not load the watchlist.");
    let editing = false;
    const render = () => {
      app.innerHTML = `
        <div class="topbar"><h1>Watchlist</h1>
          ${rows.length ? `<button class="btn small secondary" id="edit">${editing ? "Done" : "Edit"}</button>` : ""}
          <a class="iconbtn" href="#/search" aria-label="Add">＋</a></div>
        ${rows.length ? `<div class="list">${rows.map((w) => editing
          ? `<div class="item"><div class="main"><div class="sym">${esc(w.symbol)}</div><div class="name">${esc(w.name || "")}</div></div>
              <button class="del" data-del="${esc(w.symbol)}">Remove</button></div>`
          : rowSummary(w)).join("")}</div>
          <p class="faint">Shape = five-part score (value, future, past, health, dividend). Badge = Cheap / Reasonable / Quite expensive / Expensive against fair value (average of two methods).</p>`
        : `<div class="empty"><div class="big">☆</div>Your watchlist is empty.<br>Search by company name, ticker or CIK to add stocks and ETFs.<br><br><a class="btn" href="#/search">Find a stock</a></div>`}`;
      const e = app.querySelector("#edit");
      if (e) e.onclick = () => { if (STATIC && !state.gh) return githubSheet("watch"); editing = !editing; render(); };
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
      <div class="topbar"><h1>Search</h1></div>
      <div class="searchbox" style="position:relative">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
        <input id="q" type="search" placeholder="Company, ticker or CIK" autocomplete="off" autocorrect="off" autocapitalize="characters" enterkeyhint="search">
      </div>
      <div id="res"><p class="faint" style="margin-top:14px">${STATIC
        ? "GitHub version: stocks in your watchlist or portfolio open straight away. For any other ticker, tap ☆ to add it on GitHub; it is analysed about 2 minutes later. "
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
              <a class="main" href="#/stock/${encodeURIComponent(h.symbol)}" style="color:inherit">
                <div class="row" style="gap:6px"><span class="sym">${esc(h.symbol)}</span>${STATIC
                  ? (h.analysed ? '<span class="chip good">Analysed</span>' : '<span class="chip">Not analysed yet</span>')
                  : `<span class="chip ${h.type === "ETF" ? "accent" : ""}">${esc(h.type === "EQUITY" ? "Stock" : h.type)}</span>`}</div>
                <div class="name">${esc(h.name)} · ${esc(h.exchange)}${h.cik ? " · CIK " + h.cik : ""}</div></a>
              <button class="iconbtn ${state.watch.has(h.symbol) ? "on" : ""}" data-w="${esc(h.symbol)}" aria-label="Watch">${state.watch.has(h.symbol) ? "★" : "☆"}</button>
            </div>`).join("")}</div>` : `<div class="empty">No matches for “${esc(term)}”.</div>`;
          res.querySelectorAll("[data-w]").forEach((b) => b.onclick = () => toggleWatch(b.dataset.w, b));
        } catch (e) { res.innerHTML = `<div class="empty bad">${esc(e.message)}</div>`; }
      }, 300);
    });
  }

  /* ================================================================ portfolio */
  async function viewPortfolio() {
    app.innerHTML = `<div class="topbar"><h1>Portfolio</h1></div>${spinner("Valuing holdings…")}`;
    const [p, txs] = await Promise.all([api("/portfolio"), api("/portfolio/transactions")]);
    const t = p.totals;
    const segs = p.holdings.filter((h) => h.value_base > 0).map((h, i) => ({ label: h.symbol, value: h.value_base, color: C.PALETTE[i % C.PALETTE.length] }));
    app.innerHTML = `
      <div class="topbar"><h1>Portfolio</h1><button class="btn small secondary" id="imp">Import IBKR</button><button class="iconbtn" id="add" aria-label="Add trade">＋</button></div>
      ${p.holdings.length ? `
      <div class="card">
        <div class="spread"><span class="muted">Total value</span><span class="faint">${esc(t.currency)}</span></div>
        <div style="font-size:32px;font-weight:750" class="num">${money(t.value, t.currency)}</div>
        <div class="grid3" style="margin-top:10px">
          <div><div class="faint">Today</div><div class="num ${t.day_change >= 0 ? "good" : "bad"}" style="font-weight:650">${fmtPct(t.day_change_pct, 2, true)}</div></div>
          <div><div class="faint">Unrealised</div><div class="num ${t.gain >= 0 ? "good" : "bad"}" style="font-weight:650">${moneyC(t.gain, t.currency)}</div></div>
          <div><div class="faint">Return</div><div class="num ${t.gain >= 0 ? "good" : "bad"}" style="font-weight:650">${fmtPct(t.gain_pct, 1, true)}</div></div>
        </div>
        ${Math.abs(t.realised) > 0.005 ? `<div class="faint" style="margin-top:6px">Realised from sales: ${money(t.realised, t.currency)}</div>` : ""}
      </div>
      <div class="card"><h2>Allocation</h2>
        <div class="row" style="gap:16px;align-items:center">${C.donut(segs, 140, p.holdings.length + " holdings")}
        <div style="flex:1;font-size:13px">${segs.slice(0, 8).map((s) => `<div class="spread"><span><i style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${s.color};margin-right:6px"></i>${esc(s.label)}</span><span class="num">${fmtPct(s.value / t.value, 1)}</span></div>`).join("")}</div></div>
        <h3>By sector / category</h3>
        ${p.sectors.map((s) => `<div style="margin:6px 0"><div class="spread" style="font-size:13px"><span>${esc(s.sector)}</span><span class="num">${fmtPct(s.weight, 1)}</span></div><div class="hbar"><div style="width:${(s.weight || 0) * 100}%"></div></div></div>`).join("")}
      </div>
      <h2 style="font-size:20px;margin:22px 0 4px">Holdings</h2>
      <div class="list">${p.holdings.map((h) => `
        <a class="item" href="#/stock/${encodeURIComponent(h.symbol)}" style="color:inherit">
          <div class="main"><div class="sym">${esc(h.symbol)}</div>
            <div class="name">${fmtN(h.shares, h.shares % 1 ? 3 : 0)} sh · avg ${money(h.avg_cost, h.currency)} · ${fmtPct(h.weight, 1)}</div></div>
          <div class="right"><div class="price num">${money(h.value, h.currency)}</div>
            <div class="num ${h.gain >= 0 ? "good" : "bad"}" style="font-size:13px;font-weight:600">${money(h.gain, h.currency)} (${fmtPct(h.gain_pct, 1, true)})</div></div></a>`).join("")}</div>`
      : `<div class="empty"><div class="big">◔</div>No holdings yet.<br>Add a trade with ＋, or import a CSV statement downloaded from Interactive Brokers.</div>`}
      <h2 style="font-size:20px;margin:22px 0 4px">Transactions</h2>
      ${txs.length ? `<div class="list">${txs.slice(0, 100).map((x) => `
        <div class="item"><div class="main"><div class="row" style="gap:6px"><span class="sym" style="font-size:15px">${esc(x.symbol)}</span>
          <span class="chip ${x.side === "buy" ? "good" : "bad"}">${x.side}</span>${x.source === "ibkr" ? '<span class="chip">IBKR</span>' : ""}</div>
          <div class="name">${fmtDate(x.date)} · ${fmtN(x.shares, x.shares % 1 ? 3 : 0)} @ ${money(x.price, x.currency || "")}${x.fee ? " · fee " + fmtN(x.fee) : ""}</div></div>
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
          el.querySelector("#qinfo").textContent = `${q.name || v} · ${money(q.price, q.currency)} · prices in ${q.currency}`;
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
      <p class="muted" style="font-size:14px">The app never logs in to IBKR. Download a statement yourself and pick the file here:</p>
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
              ? `<div class="card" style="background:var(--bg-elev2)"><b class="good">Uploaded as ${esc(name)}</b><div class="faint">The next update reads it, about 2 minutes from now. Any problems with the file show on the Dashboard's Data card.</div></div>`
              : "";
            return;
          }
          const r = await post("/portfolio/import", { csv: text });
          out.innerHTML = `<div class="card" style="background:var(--bg-elev2)"><b class="good">Imported ${r.imported} ${r.kind.includes("trades") ? "trades" : "positions"}</b>
            <div class="faint">${esc(r.kind)}</div><div style="font-size:13px;margin-top:6px">${r.symbols.map(esc).join(", ")}</div>
            ${r.skipped.length ? `<div class="faint" style="margin-top:6px">Skipped: ${r.skipped.map(esc).join(", ")}</div>` : ""}</div>
            <button class="btn block" onclick="location.hash='#/portfolio';document.querySelector('.sheet-bg').remove();window.dispatchEvent(new HashChangeEvent('hashchange'))">View portfolio</button>`;
        } catch (e) { out.innerHTML = `<p class="bad">${esc(e.message)}</p>`; }
      };
    });
  }

  /* ================================================================ stock page */
  async function viewStock(sym) {
    app.innerHTML = `<div class="topbar"><a class="back" href="javascript:history.back()">‹ Back</a></div>${spinner(`Analysing ${sym}… reading filings and prices`)}`;
    const watchP = loadWatch();
    let r;
    try { r = await api("/stock/" + encodeURIComponent(sym)); }
    catch (e) {
      if (e.message === "Locked") return;
      app.innerHTML = `<div class="topbar"><a class="back" href="javascript:history.back()">‹ Back</a></div><div class="empty"><div class="big">🔍</div>${esc(e.message)}
        ${e.addable ? `<br><br><button class="btn" id="addgh">Add ${esc(e.addable)} ${state.gh ? "to my watchlist" : "on GitHub"}</button>` : ""}</div>`;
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
      : [["overview", "Overview"], ["valuation", "Valuation"], ["future", "Future"], ["past", "Past"], ["health", "Health"], ["dividend", "Dividend"], ["moat", "Moat"], ["financials", "Financials"], ["filings", "SEC filings"], ["about", "About"], ["sources", "Sources"]];
    app.innerHTML = `
      <div class="topbar"><a class="back" href="javascript:history.back()">‹ Back</a><div style="flex:1"></div>
        <button class="iconbtn" id="addtx" aria-label="Add trade">＋</button>
        <button class="iconbtn ${state.watch.has(sym) ? "on" : ""}" id="star" aria-label="Watchlist">${state.watch.has(sym) ? "★" : "☆"}</button></div>
      <div class="hero">
        <div class="row" style="gap:8px"><span style="font-size:22px;font-weight:750">${esc(r.symbol)}</span><span class="chip ${isFund ? "accent" : ""}">${esc(isFund ? r.type : "Stock")}</span></div>
        <div class="muted" style="font-size:14px">${esc(r.name)} · ${esc(r.exchange || "")}</div>
        <div class="row" style="gap:10px;margin-top:6px"><span class="price num">${money(q.price, ccy)}</span>${chg(q.change_pct)}</div>
        <div class="sub">${isNum(q.change) ? money(q.change, ccy) + " today · " : ""}${q.as_of ? "close/last " + fmtDate(q.as_of) : ""} · ${isFund ? "Assets" : "Mkt cap"} ${ccy === "GBp" && !isFund ? moneyC(r.market_cap / 100, "GBP") : moneyC(r.market_cap, ccy === "GBp" ? "GBP" : ccy)}</div>
      </div>
      <nav class="sectnav" id="sectnav">${sections.map(([id, l], i) => `<a href="#" data-sec="${id}" class="${i ? "" : "on"}">${l}</a>`).join("")}</nav>
      <div id="body"></div>`;
    app.querySelector("#star").onclick = (e) => toggleWatch(sym, e.currentTarget);
    app.querySelector("#addtx").onclick = () => tradeSheet(sym);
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

  const markCls = (p) => (p === true ? "y" : p === false ? "n" : "na");
  const markTxt = (p) => (p === true ? "✓" : p === false ? "✕" : "–");
  function checksList(card) {
    if (!card) return "";
    return `<div class="spread" style="margin-top:8px"><span class="faint">${card.passed} of ${card.ran} checks passed${card.ran < card.checks.length ? ` (${card.checks.length - card.ran} n/a)` : ""}</span><span class="chip">${card.score ?? "–"}/6</span></div>
      <ul class="checks">${card.checks.map((c) => `<li><span class="mark ${markCls(c.passed)}">${markTxt(c.passed)}</span><div><div class="lbl">${esc(c.label)}</div><div class="det">${esc(c.detail)}</div></div></li>`).join("")}</ul>`;
  }
  const priceCard = () => `<div class="card"><div class="seg" id="periods">${["1mo", "6mo", "1y", "5y", "10y"].map((p) => `<button data-p="${p}" class="${p === "1y" ? "on" : ""}">${p.replace("mo", "M").replace("y", "Y")}</button>`).join("")}</div>
      <div id="pchart" style="margin-top:8px;min-height:190px"></div><div class="faint">Adjusted for splits and dividends. Touch the chart to read values.</div></div>`;

  function sourcesCard(r) {
    return `<section class="sec" id="s-sources"><div class="card"><h2>Data sources</h2>
      ${(r.sources || []).map((s) => `<div style="margin:8px 0;font-size:14px"><b>${esc(s.what)}</b><div class="muted">${esc(s.source)}${s.fetched_at ? ` · fetched ${fmtDateTime(s.fetched_at)} (your time)` : ""}</div></div>`).join("")}
      <div class="notes">${(r.notes || []).map((n) => `<p>• ${esc(n)}</p>`).join("")}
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
    <section class="sec" id="s-overview">
      ${priceCard()}
      <div class="card">
        <div class="row" style="gap:12px;align-items:center">
          <div style="flex:none;margin-left:-14px">${C.radar(scores, 160)}</div>
          <div style="flex:1;min-width:0">
            <div class="faint">Fair value</div>
            <div style="font-size:24px;font-weight:750" class="num">${isNum(fv) ? money(fv, ccy) : "n/a"}</div>
            <div style="margin:4px 0">${vd ? verdictChip(vd) : `<span class="chip">Not estimated</span>`}</div>
            <div class="faint">${esc(v.basis || "")}</div>
          </div>
        </div>
        <div class="scoreline" style="margin-top:10px">${["value", "future", "past", "health", "dividend"].map((k) => `<div><b>${scores[k] ?? "–"}</b>${k[0].toUpperCase() + k.slice(1)}</div>`).join("")}</div>
      </div>
      ${fvCard}
      ${(r.rewards || []).length ? `<div class="card"><h2>Rewards</h2><ul class="bullets rew">${r.rewards.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
      ${(r.risks || []).length ? `<div class="card"><h2>Risks</h2><ul class="bullets risk">${r.risks.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
      <div class="tiles">
        <div class="tile"><div class="t">P/E</div><div class="v num">${fmtX(m.pe)}</div><div class="faint">Market ${fmtX(m.market_pe)}</div></div>
        <div class="tile"><div class="t">Forward P/E</div><div class="v num">${fmtX(m.forward_pe)}</div><div class="faint">PEG ${fmtN(m.peg)}</div></div>
        <div class="tile"><div class="t">Dividend yield</div><div class="v num">${fmtPct(m.dividend_yield, 2)}</div><div class="faint">Payout ${fmtPct(m.payout_ratio, 0)}</div></div>
        <div class="tile"><div class="t">Net debt / equity</div><div class="v num">${fmtPct(m.net_debt_to_equity, 0)}</div><div class="faint">Moat: ${esc(mo.rating || "–")}</div></div>
      </div>
    </section>

    <section class="sec" id="s-valuation"><div class="card"><h2>Valuation in detail</h2>
      <p class="muted" style="font-size:14px">Fair value ${isNum(fv) ? `<b style="color:var(--text)">${money(fv, ccy)}</b>` : "n/a"} = ${esc((v.basis || "").toLowerCase())}${v.range && isNum(fv) ? ` (range ${money(v.range[0], ccy)} – ${money(v.range[1], ccy)})` : ""}.</p>

      <h3><span class="mnum">1</span> ${esc(m1.name || "Discounted cash flow")}</h3>
      <div class="method-val">${isNum(m1.fair_value) ? money(m1.fair_value, ccy) : "n/a"} <span class="faint">per share</span></div>
      ${m1.not_meaningful ? `<p class="warn" style="font-size:14px">${esc(m1.not_meaningful)}</p>` : ""}
      <p class="muted" style="font-size:14px">${esc(m1.explain || "")}</p>
      <div class="kv">
        ${inp.fcf_margin != null ? `<div>Normal free-cash-flow margin</div><div>${fmtPct(inp.fcf_margin, 1)}</div>` : ""}
        ${inp.base_fcf != null ? `<div>Starting free cash flow</div><div>${mC(inp.base_fcf)}</div>` : ""}
        ${inp.growth_1_5 != null ? `<div>Growth, years 1-5 (median of the views below)</div><div>${fmtPct(inp.growth_1_5, 1)}</div>` : ""}
        ${Object.entries(inp.growth_sources || {}).map(([k, g]) => `<div class="faint">· ${{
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
      ${dcfRows ? `<details class="more"><summary>Show 10-year cash flow table ›</summary><div class="tablewrap"><table class="fin"><thead><tr><th>Year</th><th>Growth</th><th>Cash flow</th><th>Discount</th><th>Present value</th></tr></thead><tbody>${dcfRows}</tbody></table></div></details>` : ""}
      ${sensT}

      <h3><span class="mnum">2</span> ${esc(m2.name || "Benjamin Graham formula")}</h3>
      <div class="method-val">${isNum(m2.fair_value) ? money(m2.fair_value, ccy) : "n/a"} <span class="faint">per share</span></div>
      ${m2.not_meaningful ? `<p class="warn" style="font-size:14px">${esc(m2.not_meaningful)}</p>` : ""}
      <p class="muted" style="font-size:14px">${esc(m2.explain || "")}</p>
      ${isNum(m2.fair_value) ? `
      <div class="formula">${money(gi.eps, ccy)} × (8.5 + 2 × ${fmtN(gi.growth * 100, 1)}) × 4.4 ÷ ${fmtN(gi.aaa_yield * 100, 2)} = <b>${money(m2.fair_value, ccy)}</b></div>
      <div class="kv">
        <div>${esc(gi.earnings_measure || "Earnings per share (12 months)")}</div><div>${money(gi.eps, ccy)}</div>
        ${Object.entries(gi.eps_views || {}).map(([k, x]) => `<div class="faint">· ${{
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
      ${years.some((y) => y.pe) ? `<h3>P/E at each year end</h3>${C.lines(cats, [{ name: "P/E", color: "#4f8cff", values: years.map((y) => y.pe) }], { fmt: (x) => x.toFixed(0) + "x" })}` : ""}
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
      ${C.bars(cats, [{ name: "Revenue", color: "#4f8cff", values: years.map((y) => y.revenue) }, { name: "Net income", color: "#2fbf71", values: years.map((y) => y.net_income) }, { name: "Free cash flow", color: "#f5b942", values: years.map((y) => y.fcf) }], { fmt: (x) => compact(x, 0) })}
      <h3>Margins</h3>
      ${C.lines(cats, [{ name: "Gross", color: "#4f8cff", values: years.map((y) => y.gross_margin) }, { name: "Operating", color: "#f5b942", values: years.map((y) => y.operating_margin) }, { name: "Net", color: "#2fbf71", values: years.map((y) => y.net_margin) }], { fmt: (x) => (x * 100).toFixed(0) + "%", zero: true })}
      <h3>Earnings per share</h3>
      ${C.bars(cats, [{ name: "EPS", color: "#b07cff", values: years.map((y) => y.eps) }], { fmt: (x) => x.toFixed(x < 10 ? 1 : 0), height: 140 })}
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
      ${C.bars(cats, [{ name: "Debt", color: "#ff7a59", values: years.map((y) => y.debt), keepColor: true }, { name: "Cash", color: "#2fbf71", values: years.map((y) => y.cash) }, { name: "Equity", color: "#4f8cff", values: years.map((y) => y.equity) }], { fmt: (x) => compact(x, 0) })}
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
        <div class="tile" style="background:var(--bg-elev2)"><div class="t">Yield</div><div class="v num">${fmtPct(dv.yield, 2)}</div></div>
        <div class="tile" style="background:var(--bg-elev2)"><div class="t">Per share (12m)</div><div class="v num">${money(dv.ttm_dps, ccy)}</div></div>
        <div class="tile" style="background:var(--bg-elev2)"><div class="t">Earnings payout</div><div class="v num">${fmtPct(dv.payout_ratio, 0)}</div></div>
        <div class="tile" style="background:var(--bg-elev2)"><div class="t">Cash payout</div><div class="v num">${fmtPct(dv.cash_payout_ratio, 0)}</div></div>
      </div>
      ${(dv.per_year || []).length ? `<h3>Dividend per share by year</h3>${C.bars(dv.per_year.map((x) => "'" + String(x.year).slice(-2)), [{ name: "DPS", color: "#2fbf71", values: dv.per_year.map((x) => x.dps) }], { fmt: (x) => x.toFixed(2), height: 140 })}
        <div class="kv" style="margin-top:8px"><div>5-year dividend growth a year</div><div>${fmtPct(dv.cagr_5y, 1, true)}</div><div>Years paid (last 10)</div><div>${dv.years_paid_last_10 ?? "–"}</div></div>` : `<p class="muted">No dividends paid.</p>`}
      <h3>Dividend checks</h3>${checksList(sc.dividend)}
    </div></section>

    <section class="sec" id="s-moat"><div class="card"><h2>Economic moat</h2>
      <div class="row" style="gap:10px"><span class="chip ${mo.rating === "Wide" ? "good" : mo.rating === "Narrow" ? "warn" : ""}" style="font-size:15px;padding:6px 12px">${esc(mo.rating || "–")} moat</span>
        ${mo.score != null ? `<span class="faint">score ${mo.score} / ${mo.max_score}</span>` : ""}</div>
      <p class="muted" style="font-size:14px">A moat is a lasting edge (brand, network effects, switching costs, cost advantage, patents) that lets a company earn more than its cost of capital for many years. This is a numbers-based estimate from the filings; judge the business yourself too.</p>
      <ul class="checks">${(mo.evidence || []).map((e) => `<li><span class="mark ${markCls(e.ok)}">${markTxt(e.ok)}</span><div class="det" style="color:var(--text)">${esc(e.text)}</div></li>`).join("")}</ul>
      <h3>Return on capital vs cost of capital</h3>
      ${C.lines(cats, [{ name: "ROIC", color: "#4f8cff", values: years.map((y) => y.roic) }, { name: "ROE", color: "#2fbf71", values: years.map((y) => y.roe) }, { name: "Cost of capital", color: "#ff5c5c", dash: true, values: years.map(() => disc.cost_of_equity) }], { fmt: (x) => (x * 100).toFixed(0) + "%", zero: true })}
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
      ${r.sec ? `<div class="faint">CIK ${r.sec.cik} · <a href="${esc(r.sec.sec_page)}" target="_blank" rel="noopener">All filings on SEC.gov ›</a></div>
        ${(fl.flagged || []).length ? `<h3>Worth a closer look (last 12 months)</h3><ul class="bullets risk">${fl.flagged.map((f) => `<li><a href="${esc(f.url)}" target="_blank" rel="noopener">8-K ${fmtDate(f.filed)}</a>: ${f.items.filter((i) => i.flag).map((i) => esc(i.label)).join(", ")}</li>`).join("")}</ul>` : ""}
        <h3>Annual reports</h3>${filingList(fl.annual)}
        <h3>Quarterly reports</h3>${filingList(fl.quarterly)}
        <h3>Current reports (8-K) · ${fl.eight_k_last_12m ?? 0} in last 12 months</h3>${filingList(fl.current)}
        ${STATIC ? "" : `<h3>As-filed XBRL data (Company Concept API)</h3>
        <div class="row" style="gap:8px"><select id="ctag" style="flex:1;min-width:0;min-height:44px;margin:0;padding:0 10px;border-radius:12px;background:var(--bg-elev2);border:1px solid var(--line)">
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
      ${r.profile?.website ? `<a class="tap-row" style="color:var(--accent-2)" href="${esc(r.profile.website)}" target="_blank" rel="noopener">${esc(r.profile.website.replace(/^https?:\/\//, ""))} ›</a>` : ""}
    </div></section>
    ${sourcesCard(r)}`;
  }

  /* The simple valuation picture: gauge, plain sentence, zones in prices, the two methods. */
  function fairValueCard(r) {
    const v = r.valuation || {}, ccy = r.currency, price = r.metrics?.price;
    const vd = v.verdict, fv = v.fair_value;
    const [m1, m2] = v.methods || [{}, {}];
    const ratio = vd ? 1 - vd.discount : null;
    const zoneColor = Object.fromEntries(C.ZONES.map((z) => [z.label, z.color]));
    const plain = vd
      ? `At <b>${money(price, ccy)}</b> the share costs <b>${fmtPct(Math.abs(vd.discount), 0)} ${vd.discount >= 0 ? "less" : "more"}</b> than its fair value of <b>${money(fv, ccy)}</b>. ${esc(vd.explain)}`
      : "Neither method can value this company right now (for example, it is losing money and burning cash), so there is no cheap/expensive verdict.";
    const zonesRows = vd ? vd.zones.map((z) => {
      const here = z.label === vd.label;
      const range = z.from == null ? `below ${money(z.to, ccy)}` : z.to == null ? `above ${money(z.from, ccy)}` : `${money(z.from, ccy)} – ${money(z.to, ccy)}`;
      return `<div class="zrow ${here ? "here" : ""}"><i style="background:${zoneColor[z.label]}"></i><span class="zl">${esc(z.label)}</span><span class="zr num">${range}</span>${here ? '<span class="zhere">◀ now</span>' : ""}</div>`;
    }).join("") : "";
    const methodCard = (mm, n) => `<div class="mcard">
        <div class="row" style="gap:6px"><span class="mnum">${n}</span><b style="font-size:14px">${esc(mm.short || "")}</b></div>
        <div class="method-val">${isNum(mm.fair_value) ? money(mm.fair_value, ccy) : "n/a"}</div>
        <div class="faint" style="font-size:12px;line-height:1.35">${esc(mm.not_meaningful || mm.simple || "")}</div></div>`;
    // simple bars: each method, the average and the price on one scale
    const rows = [
      { label: "① " + (m1.short || "Discounted cash flow").split(" (")[0], value: m1.fair_value, color: "#4f8cff" },
      { label: "② Graham formula", value: m2.fair_value, color: "#b07cff" },
      { label: "Fair value (average)", value: fv, color: "#9aa7bb", bold: true },
      { label: "Price today", value: price, color: vd ? zoneColor[vd.label] : "#9aa7bb", bold: true },
    ].filter((x) => isNum(x.value) && x.value > 0);
    const top = Math.max(...rows.map((x) => x.value), 1);
    const line = rows.length >= 2 ? `<div class="vbars">${rows.map((x) => `
      <div class="vb"><div class="spread" style="font-size:13px"><span style="${x.bold ? "font-weight:700" : ""}">${x.label}</span><span class="num" style="font-weight:700">${money(x.value, ccy)}</span></div>
      <div class="vbt"><div style="width:${(x.value / top) * 100}%;background:${x.color}"></div></div></div>`).join("")}</div>` : "";
    return `<div class="card">
      <h2>Is it cheap or expensive?</h2>
      <div style="text-align:center">${C.gauge(ratio, { active: vd?.label })}</div>
      <div style="text-align:center;margin:2px 0 8px">${vd ? verdictChip(vd, true) : '<span class="chip">Not estimated</span>'}</div>
      <p style="font-size:15px;line-height:1.5;margin:6px 0 12px">${plain}</p>
      ${zonesRows ? `<div class="zones">${zonesRows}</div>` : ""}
      <h3>Two ways to value it</h3>
      <div class="grid2">${methodCard(m1, 1)}${methodCard(m2, 2)}</div>
      ${line ? `<div style="margin-top:12px">${line}</div>` : ""}
      <p class="faint" style="margin-top:8px">Model estimates for research, not advice. Tap “Valuation” above for every input and the formulas.</p>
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
    return `<div>${rows.map((f) => `<a href="${esc(f.url)}" target="_blank" rel="noopener" class="tap-row" style="border-top:1px solid var(--line)">
      <div class="spread"><span><b>${esc(f.form)}</b>${f.period ? ` <span class="faint">period ${fmtDate(f.period)}</span>` : ""}</span><span class="faint">filed ${fmtDate(f.filed)} ›</span></div>
      ${f.items && f.items.length ? `<div style="font-size:13px" class="${f.items.some((i) => i.flag) ? "warn" : "muted"}">${f.items.filter((i) => i.code !== "9.01").map((i) => esc(i.label)).join(" · ")}</div>` : ""}</a>`).join("")}</div>`;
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
      <div class="card"><h2>Total return (a year)</h2><div class="grid2" style="grid-template-columns:repeat(4,1fr);text-align:center">
        ${["1y", "3y", "5y", "10y"].map((k) => `<div><div class="faint">${k.toUpperCase()}</div><div class="num ${ret[k] >= 0 ? "good" : "bad"}" style="font-weight:700">${fmtPct(ret[k], 1)}</div></div>`).join("")}</div>
        <p class="faint">Dividends reinvested, from adjusted prices.</p>
        <div class="kv"><div>Category</div><div>${esc(f.category || "–")}</div><div>Fund family</div><div>${esc(f.family || "–")}</div></div>
        ${r.profile?.summary ? `<p class="summary-text">${esc(r.profile.summary)}</p>` : ""}</div>
    </section>
    <section class="sec" id="s-holdings"><div class="card"><h2>Top holdings</h2>
      ${(f.top_holdings || []).length ? f.top_holdings.map((h) => `<a href="#/stock/${encodeURIComponent(h.symbol)}" class="tap-row" style="padding:6px 0">
        <div class="spread" style="font-size:14px"><span><b>${esc(h.symbol)}</b> <span class="muted">${esc(h.name || "")}</span></span><span class="num">${fmtPct(h.weight, 2)}</span></div>
        <div class="hbar"><div style="width:${Math.min(100, (h.weight || 0) * 100 * 4)}%"></div></div></a>`).join("") : `<p class="muted">Not available.</p>`}
      ${sect.length ? `<h3>Sectors</h3>${sect.map(([k, v]) => `<div style="margin:6px 0"><div class="spread" style="font-size:13px"><span>${esc(k.replace(/_/g, " "))}</span><span class="num">${fmtPct(v, 1)}</span></div><div class="hbar"><div style="width:${v * 100}%"></div></div></div>`).join("")}` : ""}
    </div></section>
    <section class="sec" id="s-dividend"><div class="card"><h2>Distributions</h2>
      ${(dv.per_year || []).length ? C.bars(dv.per_year.map((x) => "'" + String(x.year).slice(-2)), [{ name: "Per share", color: "#2fbf71", values: dv.per_year.map((x) => x.dps) }], { fmt: (x) => x.toFixed(2), height: 140 }) : `<p class="muted">No distributions.</p>`}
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
