/* GitHub connection for the GitHub version of the app.
 *
 * Lets the app change your watchlist and trades and start an update straight
 * from the iPhone, through GitHub's API, using a fine-grained access token that
 * only works for the sp-analysis repository (Contents + Actions permissions).
 * The token is kept on this device only (encrypted in IndexedDB by app.js).
 *
 * The pure text helpers are tested with Node: node --test "tests/js/*.test.cjs"
 */
(function (root) {
  "use strict";

  const WATCH_FILE = "stock-app/github/watchlist.txt";
  const TRADES_FILE = "stock-app/github/portfolio.csv";
  const IBKR_DIR = "stock-app/github/ibkr";
  const WORKFLOW = "publish-app.yml";
  const HEADER = "date,symbol,side,shares,price,fee,currency";

  /* ------------------------------------------------------------- update times */
  /* The next planned update after `now`. Runs can start up to half an hour early,
   * so a snapshot taken just before a planned time already is that update. */
  const EARLY_MS = 35 * 60000;
  function nextUpdate(now, builtAt, timesUtc) {
    const n = new Date(now), built = Date.parse(builtAt || "") || 0, slots = [];
    for (let day = 0; day < 3; day++) for (const t of timesUtc) {
      const [h, m] = t.split(":").map(Number);
      slots.push(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + day, h, m));
    }
    slots.sort((a, b) => a - b);
    return new Date(slots.find((s) => s > n.getTime() && built < s - EARLY_MS));
  }

  /* ---------------------------------------------------------- text helpers */
  const normSym = (s) => String(s || "").trim().toUpperCase();
  const cleanNum = (x) => {
    const n = Number(x);
    if (!isFinite(n)) throw new Error(`"${x}" is not a number`);
    return String(+n.toFixed(10));
  };

  function watchlistSymbols(text) {
    return String(text || "").split(/\r?\n/).map((l) => normSym(l.split("#")[0])).filter(Boolean);
  }
  function addToWatchlist(text, sym) {
    const s = normSym(sym);
    if (!/^[A-Z0-9^][A-Z0-9.\-^=]{0,19}$/.test(s)) throw new Error(`"${sym}" doesn't look like a ticker`);
    if (watchlistSymbols(text).includes(s)) return text;
    let t = String(text || "");
    if (t && !t.endsWith("\n")) t += "\n";
    return t + s + "\n";
  }
  function removeFromWatchlist(text, sym) {
    const s = normSym(sym);
    return String(text || "").split("\n").filter((l) => normSym(l.split("#")[0]) !== s).join("\n");
  }

  function tradeLine(t) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date || "")) throw new Error("Date must look like 2026-12-14");
    const side = String(t.side || "").toLowerCase();
    if (side !== "buy" && side !== "sell") throw new Error("Choose buy or sell");
    if (!normSym(t.symbol)) throw new Error("Symbol missing");
    if (!(Number(t.shares) > 0)) throw new Error("Shares must be more than 0");
    if (!(Number(t.price) >= 0)) throw new Error("Price can't be negative");
    const ccy = String(t.currency || "").trim();
    return [t.date, normSym(t.symbol), side, cleanNum(t.shares), cleanNum(t.price), cleanNum(t.fee || 0),
      /^[A-Za-z]{3}$/.test(ccy) ? ccy : ""].join(",");
  }
  function appendTrade(text, t) {
    let base = String(text || "");
    if (!base.trim()) base = HEADER + "\n";
    if (!base.endsWith("\n")) base += "\n";
    return base + tradeLine(t) + "\n";
  }
  /* Remove the trade at CSV line `lineNo` (1-based), after checking it is still the
     same trade (the file may have changed since the snapshot was built). */
  function removeTradeLine(text, lineNo, expect) {
    const lines = String(text || "").split("\n");
    const cells = (lines[lineNo - 1] || "").split(",").map((c) => c.trim());
    const same = cells[0] === expect.date && normSym(cells[1]) === normSym(expect.symbol)
      && String(cells[2] || "").toLowerCase() === expect.side
      && Math.abs(parseFloat(cells[3]) - expect.shares) < 1e-9
      && Math.abs(parseFloat(cells[4]) - expect.price) < 1e-9;
    if (!same) throw new Error("Your trades file changed since this snapshot. Wait for the next update, then try again.");
    lines.splice(lineNo - 1, 1);
    return lines.join("\n");
  }

  /* UTF-8 safe base64 (GitHub's contents API uses base64) */
  function b64encode(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(String(b64 || "").replace(/\s/g, ""));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }

  /* ---------------------------------------------------------- API client */
  function friendly(status, path) {
    if (status === 401) return "The GitHub connection has expired or was cancelled. Reconnect it in Settings.";
    if (status === 403) return "The GitHub pass doesn't have permission for this. It needs Contents and Actions set to 'Read and write' for sp-analysis.";
    if (status === 404 && /\/repos\/[^/]+\/[^/]+$/.test(path)) return "The GitHub pass can't see sp-analysis. Under 'Repository access' choose sp-analysis.";
    return `GitHub answered ${status}.`;
  }

  function client(repo, token, branch = "main") {
    async function api(path, opts = {}) {
      const r = await fetch("https://api.github.com" + path, {
        ...opts,
        cache: "no-store",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(opts.body ? { "Content-Type": "application/json" } : {}),
        },
      });
      if (!r.ok) {
        const e = new Error(friendly(r.status, path));
        e.status = r.status;
        throw e;
      }
      return r.status === 204 ? null : r.json();
    }

    async function getFile(path) {
      try {
        const j = await api(`/repos/${repo}/contents/${path}?ref=${branch}`);
        return { text: b64decode(j.content), sha: j.sha };
      } catch (e) {
        if (e.status === 404) return { text: "", sha: null };
        throw e;
      }
    }
    async function putFile(path, text, sha, message) {
      return api(`/repos/${repo}/contents/${path}`, {
        method: "PUT",
        body: JSON.stringify({ message, content: b64encode(text), branch, ...(sha ? { sha } : {}) }),
      });
    }
    /* Read, change, write; retry once if the file changed in between. */
    async function editFile(path, change, message) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const { text, sha } = await getFile(path);
        const next = change(text);
        if (next === text) return { changed: false };
        try {
          await putFile(path, next, sha, message);
          return { changed: true };
        } catch (e) {
          if ((e.status === 409 || e.status === 422) && attempt === 0) continue;
          throw e;
        }
      }
      throw new Error("The file kept changing on GitHub; please try again.");
    }

    return {
      check: async () => {
        const user = await api("/user");
        await api(`/repos/${repo}`);
        await api(`/repos/${repo}/actions/workflows`);
        return { login: user.login };
      },
      addWatch: (sym) => editFile(WATCH_FILE, (t) => addToWatchlist(t, sym), `Watchlist: add ${normSym(sym)} (from the iPhone app)`),
      removeWatch: (sym) => editFile(WATCH_FILE, (t) => removeFromWatchlist(t, sym), `Watchlist: remove ${normSym(sym)} (from the iPhone app)`),
      addTrade: (t) => editFile(TRADES_FILE, (txt) => appendTrade(txt, t),
        `Trade: ${t.side} ${t.shares} ${normSym(t.symbol)} (from the iPhone app)`),
      removeTrade: (lineNo, t) => editFile(TRADES_FILE, (txt) => removeTradeLine(txt, lineNo, t),
        `Trade removed: ${t.side} ${t.shares} ${normSym(t.symbol)} (from the iPhone app)`),
      uploadIbkr: async (csvText, name) => {
        const path = `${IBKR_DIR}/${name}`;
        const { sha } = await getFile(path);
        await putFile(path, csvText, sha, `IBKR statement ${name} (from the iPhone app)`);
      },
      runUpdate: () => api(`/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, {
        method: "POST", body: JSON.stringify({ ref: branch }),
      }),
      latestRun: async () => {
        const j = await api(`/repos/${repo}/actions/workflows/${WORKFLOW}/runs?per_page=1`);
        return (j.workflow_runs || [])[0] || null;
      },
    };
  }

  const GH = { client, nextUpdate, watchlistSymbols, addToWatchlist, removeFromWatchlist, tradeLine, appendTrade,
    removeTradeLine, b64encode, b64decode, HEADER };
  root.GH = GH;
  if (typeof module !== "undefined" && module.exports) module.exports = GH;
})(typeof window !== "undefined" ? window : globalThis);
