/* Small SVG charts, no library. Each returns an SVG string or draws into an element. */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const PALETTE = ["#4f8cff", "#2fbf71", "#f5b942", "#ff7a59", "#b07cff", "#33c6d6", "#ff5c9a", "#9aa7bb", "#7bd389", "#ffb4a2"];

  function niceTicks(min, max, n = 4) {
    if (min === max) { min -= 1; max += 1; }
    const span = max - min, step0 = span / n;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || step0;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    const out = [];
    for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
    return out;
  }

  /* ---------- radar: the five-part scorecard ---------- */
  function radar(scores, size = 220, opts = {}) {
    const keys = ["value", "future", "past", "health", "dividend"];
    const names = { value: "Value", future: "Future", past: "Past", health: "Health", dividend: "Dividend" };
    const labels = opts.labels !== false;
    const pad = labels ? 34 : 3;
    const c = size / 2, r = c - pad;
    const total = keys.reduce((s, k) => s + (scores[k] ?? 0), 0);
    const hue = Math.round((total / 30) * 135);
    const fill = `hsla(${hue}, 78%, 52%, .55)`, stroke = `hsl(${hue}, 80%, 55%)`;
    const pt = (i, v) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      return [c + Math.cos(a) * r * v, c + Math.sin(a) * r * v];
    };
    const mx = labels ? 26 : 0;   // side room so "Dividend" / "Future" labels are not cut off
    let s = `<svg viewBox="${-mx} 0 ${size + 2 * mx} ${size}" width="${size + 2 * mx}" height="${size}" role="img" aria-label="Scorecard">`;
    for (let ring = 1; ring <= 3; ring++) {
      const pts = keys.map((_, i) => pt(i, ring / 3).join(",")).join(" ");
      s += `<polygon points="${pts}" fill="none" stroke="${css("--line")}" stroke-width="1"/>`;
    }
    keys.forEach((_, i) => { const [x, y] = pt(i, 1); s += `<line x1="${c}" y1="${c}" x2="${x}" y2="${y}" stroke="${css("--line")}" stroke-width="1"/>`; });
    const shape = keys.map((k, i) => pt(i, Math.max(0.06, (scores[k] ?? 0) / 6)).join(",")).join(" ");
    s += `<polygon points="${shape}" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>`;
    if (labels) {
      keys.forEach((k, i) => {
        const [x, y] = pt(i, 1.2);
        const anchor = Math.abs(x - c) < 4 ? "middle" : x > c ? "start" : "end";
        s += `<text x="${x}" y="${y + 4}" text-anchor="${anchor}" style="font-size:11px;font-weight:600;fill:${css("--text-2")}">${names[k]}</text>`;
      });
    }
    return s + "</svg>";
  }

  /* ---------- price line with touch scrubbing ---------- */
  function line(el, points, opts = {}) {
    if (!points || points.length < 2) { el.innerHTML = '<div class="loading">No price history</div>'; return; }
    const W = el.clientWidth || 360, H = opts.height || 190, padT = 26, padB = 20;
    const vals = points.map((p) => p[1]);
    const min = Math.min(...vals), max = Math.max(...vals);
    const up = vals[vals.length - 1] >= vals[0];
    const color = up ? css("--good") : css("--bad");
    const x = (i) => (i / (points.length - 1)) * W;
    const y = (v) => padT + (1 - (v - min) / (max - min || 1)) * (H - padT - padB);
    const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
    const gid = "g" + Math.random().toString(36).slice(2, 8);
    el.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
      <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${d}L${W},${H - padB}L0,${H - padB}Z" fill="url(#${gid})"/>
      <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
      <text x="2" y="${H - 5}">${opts.fmtDate(points[0][0])}</text>
      <text x="${W - 2}" y="${H - 5}" text-anchor="end">${opts.fmtDate(points[points.length - 1][0])}</text>
      <g class="scrub" style="display:none"><line y1="${padT - 6}" y2="${H - padB}" stroke="${css("--text-3")}" stroke-dasharray="3,3"/>
      <circle r="4" fill="${color}"/><text class="lbl" y="12" style="font-size:12px;font-weight:700;fill:${css("--text")}"></text></g></svg>`;
    const svg = el.querySelector("svg"), g = svg.querySelector(".scrub");
    const lineEl = g.querySelector("line"), dot = g.querySelector("circle"), lbl = g.querySelector(".lbl");
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) * (W / r.width);
      const i = Math.max(0, Math.min(points.length - 1, Math.round((px / W) * (points.length - 1))));
      const xx = x(i), yy = y(points[i][1]);
      g.style.display = "";
      lineEl.setAttribute("x1", xx); lineEl.setAttribute("x2", xx);
      dot.setAttribute("cx", xx); dot.setAttribute("cy", yy);
      const chg = points[i][1] / points[0][1] - 1;
      lbl.textContent = `${opts.fmtDate(points[i][0])}  ${opts.fmt(points[i][1])}  (${chg >= 0 ? "+" : ""}${(chg * 100).toFixed(1)}%)`;
      const anchor = xx > W * 0.6 ? "end" : xx < W * 0.4 ? "start" : "middle";
      lbl.setAttribute("text-anchor", anchor); lbl.setAttribute("x", Math.max(2, Math.min(W - 2, xx)));
    };
    const end = () => { g.style.display = "none"; };
    svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move);
    svg.addEventListener("pointerleave", end); svg.addEventListener("pointerup", end);
    svg.addEventListener("touchmove", move, { passive: true }); svg.addEventListener("touchend", end);
  }

  /* ---------- grouped bars (handles negatives) ---------- */
  function bars(cats, series, opts = {}) {
    const W = opts.width || 360, H = opts.height || 180, padL = 40, padB = 20, padT = 8;
    const all = series.flatMap((s) => s.values).filter((v) => v != null && isFinite(v));
    if (!all.length) return '<div class="faint">No data</div>';
    const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
    const lo = ticks[0], hi = ticks[ticks.length - 1];
    const y = (v) => padT + (1 - (v - lo) / (hi - lo || 1)) * (H - padT - padB);
    const gw = (W - padL) / cats.length, bw = Math.min(18, (gw * 0.75) / series.length);
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" width="100%" height="${H}">`;
    ticks.forEach((t) => {
      s += `<line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="${css("--line")}" stroke-width="${t === 0 ? 1.2 : 0.6}"/>`;
      s += `<text x="${padL - 4}" y="${y(t) + 3}" text-anchor="end">${opts.fmt ? opts.fmt(t) : t}</text>`;
    });
    cats.forEach((c, i) => {
      const gx = padL + i * gw + (gw - bw * series.length) / 2;
      series.forEach((ser, j) => {
        const v = ser.values[i];
        if (v == null || !isFinite(v)) return;
        const y0 = y(0), y1 = y(v);
        s += `<rect x="${gx + j * bw}" y="${Math.min(y0, y1)}" width="${bw - 2}" height="${Math.max(1, Math.abs(y1 - y0))}" rx="2" fill="${v < 0 && !ser.keepColor ? css("--bad") : ser.color}"/>`;
      });
      if (cats.length <= 12 || i % 2 === 0) s += `<text x="${padL + i * gw + gw / 2}" y="${H - 5}" text-anchor="middle">${c}</text>`;
    });
    return s + "</svg>" + legend(series);
  }

  /* ---------- multi-line (ratios over time) ---------- */
  function lines(cats, series, opts = {}) {
    const W = opts.width || 360, H = opts.height || 170, padL = 40, padB = 20, padT = 8;
    const all = series.flatMap((s) => s.values).filter((v) => v != null && isFinite(v));
    if (!all.length) return '<div class="faint">No data</div>';
    const ticks = niceTicks(Math.min(opts.zero ? 0 : Infinity, ...all), Math.max(...all));
    const lo = ticks[0], hi = ticks[ticks.length - 1];
    const x = (i) => padL + 8 + (i / Math.max(1, cats.length - 1)) * (W - padL - 16);
    const y = (v) => padT + (1 - (v - lo) / (hi - lo || 1)) * (H - padT - padB);
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" width="100%" height="${H}">`;
    ticks.forEach((t) => {
      s += `<line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="${css("--line")}" stroke-width=".6"/>`;
      s += `<text x="${padL - 4}" y="${y(t) + 3}" text-anchor="end">${opts.fmt ? opts.fmt(t) : t}</text>`;
    });
    series.forEach((ser) => {
      let d = "", pen = false;
      ser.values.forEach((v, i) => {
        if (v == null || !isFinite(v)) { pen = false; return; }
        d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true;
      });
      s += `<path d="${d}" fill="none" stroke="${ser.color}" stroke-width="2" ${ser.dash ? 'stroke-dasharray="5,4"' : ""} stroke-linejoin="round"/>`;
      if (!ser.dash) ser.values.forEach((v, i) => { if (v != null && isFinite(v)) s += `<circle cx="${x(i)}" cy="${y(v)}" r="2.6" fill="${ser.color}"/>`; });
    });
    cats.forEach((c, i) => { if (cats.length <= 12 || i % 2 === 0) s += `<text x="${x(i)}" y="${H - 5}" text-anchor="middle">${c}</text>`; });
    return s + "</svg>" + legend(series);
  }

  function legend(series) {
    if (series.length < 2) return "";
    return `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${s.name}</span>`).join("")}</div>`;
  }

  /* ---------- donut ---------- */
  function donut(segs, size = 150, center = "") {
    const tot = segs.reduce((a, b) => a + (b.value > 0 ? b.value : 0), 0) || 1;
    const r = size / 2 - 12, c = size / 2, w = 22;
    let a0 = -Math.PI / 2, s = `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">`;
    segs.forEach((seg, i) => {
      if (!(seg.value > 0)) return;
      const a1 = a0 + (seg.value / tot) * Math.PI * 2 - 0.0001;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a) => [c + Math.cos(a) * r, c + Math.sin(a) * r];
      const [x0, y0] = p(a0), [x1, y1] = p(a1);
      s += `<path d="M${x0},${y0} A${r},${r} 0 ${large} 1 ${x1},${y1}" fill="none" stroke="${seg.color || PALETTE[i % PALETTE.length]}" stroke-width="${w}"/>`;
      a0 = a1;
    });
    if (center) s += `<text x="${c}" y="${c + 5}" text-anchor="middle" style="font-size:14px;font-weight:700;fill:${css("--text")}">${center}</text>`;
    return s + "</svg>";
  }

  /* ---------- valuation gauge: Cheap | Reasonable | Quite expensive | Expensive ---------- */
  const ZONES = [
    { label: "Cheap", lines: ["Cheap"], color: "#2fbf71" },
    { label: "Reasonable", lines: ["Reasonable"], color: "#9bcf3e" },
    { label: "Quite expensive", lines: ["Quite expensive"], color: "#f5b942" },
    { label: "Expensive", lines: ["Expensive"], color: "#ff5c5c" },
  ];
  // price / fair value: 0.5 .. 1.7, zone edges at 0.8, 1.1, 1.4 (equal quarter-circles)
  const G_MIN = 0.5, G_MAX = 1.7;
  function gauge(ratio, opts = {}) {
    const X0 = -48, W = 396, H = 212, cx = 150, cy = 140, r = 100, sw = 26;   // side room for labels
    const ang = (x) => Math.PI - ((Math.max(G_MIN, Math.min(G_MAX, x)) - G_MIN) / (G_MAX - G_MIN)) * Math.PI;
    const p = (a, rr = r) => [cx + rr * Math.cos(a), cy - rr * Math.sin(a)];
    let s = `<svg viewBox="${X0} 0 ${W} ${H}" width="100%" style="max-width:380px" role="img" aria-label="Valuation gauge">`;
    ZONES.forEach((z, i) => {
      const a0 = Math.PI - (i * Math.PI) / 4 - 0.012, a1 = Math.PI - ((i + 1) * Math.PI) / 4 + 0.012;
      const [x0, y0] = p(a0), [x1, y1] = p(a1);
      const on = opts.active === z.label;
      s += `<path d="M${x0},${y0} A${r},${r} 0 0 1 ${x1},${y1}" fill="none" stroke="${z.color}" stroke-width="${on ? sw + 6 : sw}" stroke-opacity="${!opts.active || on ? 1 : 0.35}"/>`;
      const am = Math.PI - ((i + 0.5) * Math.PI) / 4;
      const [lx, ly] = p(am, r + sw / 2 + 16);
      const anchor = lx < cx - 20 ? "end" : lx > cx + 20 ? "start" : "middle";
      s += `<text x="${lx}" y="${ly - (z.lines.length - 1) * 6}" text-anchor="${anchor}" style="font-size:13px;font-weight:${on ? 800 : 600};fill:${on ? css("--text") : css("--text-2")}">`
        + z.lines.map((t, k) => `<tspan x="${lx}" dy="${k ? 12 : 0}">${t}</tspan>`).join("") + `</text>`;
    });
    if (ratio != null && isFinite(ratio)) {
      const a = ang(ratio), [nx, ny] = p(a, r - sw / 2 - 6);
      s += `<line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="${css("--text")}" stroke-width="4" stroke-linecap="round"/>`;
      s += `<circle cx="${cx}" cy="${cy}" r="9" fill="${css("--text")}"/><circle cx="${cx}" cy="${cy}" r="4" fill="${css("--bg-elev")}"/>`;
      const pct = Math.round((ratio - 1) * 100);
      s += `<text x="${cx}" y="${cy + 40}" text-anchor="middle" style="font-size:26px;font-weight:800;fill:${css("--text")}">${pct > 0 ? "+" : ""}${pct}%</text>`;
      s += `<text x="${cx}" y="${cy + 58}" text-anchor="middle" style="font-size:12px;fill:${css("--text-2")}">price ${pct >= 0 ? "above" : "below"} fair value</text>`;
    }
    return s + "</svg>";
  }

  window.Charts = { radar, line, bars, lines, donut, gauge, ZONES, PALETTE, css };
})();
