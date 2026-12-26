/* Clean-clock simulator for the AZK2HAB3 deck.
 *
 * Model: pull-up R to 5 V, capacitor C from node N to GND, push button (optionally
 * through a small series resistor Rs) from N to GND, Schmitt-trigger inverter on N.
 * The button contact bounces randomly. Between switch events the RC node follows an
 * exact exponential, so the result does not depend on the time step.
 *
 * Gate input current: ignored for 74HC (1 uA maximum). A 74LS14 input sources current
 * while N is below VT+. The datasheet gives 0.18 mA at VT- and 0.14 mA at VT+ (typical),
 * which fits a 20 kOhm resistor to 4.4 V. The 0.4 mA limit at 0.4 V fits 10 kOhm to 4.4 V.
 * Above VT+ the input sinks up to 20 uA.
 */
(function () {
  'use strict';

  const VCC = 5;
  const DT = 10e-6; // 10 us simulation step

  // Thresholds at VCC = 5 V: [VT+, VT-]
  //   74HC14: interpolated between the 4.5 V and 6 V datasheet values (typ and minimum).
  //   74LS14: datasheet values at 5 V (typ and minimum).
  //   74HC04: no hysteresis, switching point taken as VCC/2 (model assumption).
  const GATES = {
    hc14: { name: '74HC14 · Schmitt trigger', typ: [2.63, 1.56], low: [1.83, 1.0] },
    ls14: { name: '74LS14 · Schmitt trigger', typ: [1.6, 0.8], low: [1.4, 0.5], vin: 4.4, rin: 20e3, rinLow: 10e3, iih: 20e-6 },
    hc04: { name: '74HC04 · plain inverter', typ: [2.5, 2.5], low: [2.5, 2.5] }
  };

  const R_VALUES = [1e3, 2.2e3, 4.7e3, 10e3, 22e3, 47e3, 100e3, 220e3, 470e3];
  const C_VALUES = [10e-12, 10e-9, 22e-9, 47e-9, 94e-9, 100e-9, 147e-9, 220e-9, 470e-9, 1e-6, 4.7e-6, 10e-6];

  function fmtR(r) { return r >= 1e3 ? (r / 1e3).toString().replace(/\.0$/, '') + ' kΩ' : r + ' Ω'; }
  function fmtC(c) {
    if (c < 1e-9) return 'none';
    if (c < 1e-6) return (Math.round(c * 1e10) / 10).toString().replace(/\.0$/, '') + ' nF';
    return (c * 1e6).toString().replace(/\.0$/, '') + ' µF';
  }
  function fmtMs(s, d) { return s < 1e-5 ? '≈ 0 ms' : (s * 1e3).toFixed(d === undefined ? 1 : d) + ' ms'; }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Switch events: [{t, closed}], starting open. */
  function makeBounce(seed, tPress, tRelease, durationMs) {
    const rnd = mulberry32(seed * 7919 + 13);
    const D = durationMs / 1e3;
    const ev = [];
    function burst(t0, finalClosed) {
      ev.push({ t: t0, closed: finalClosed });
      if (D <= 0) return;
      const m = 1 + Math.floor(rnd() * 4); // 1..4 bounce gaps
      const k = 2 * m;
      const w = [];
      let sum = 0;
      for (let i = 0; i < k; i++) { const x = 0.08 + rnd() * rnd() * 1.0; w.push(x); sum += x; }
      const total = D * (0.4 + 0.6 * rnd());
      let t = t0;
      for (let i = 0; i < k; i++) {
        t += Math.max(30e-6, (w[i] / sum) * total);
        ev.push({ t: t, closed: i % 2 === 0 ? !finalClosed : finalClosed });
      }
    }
    burst(tPress, true);
    burst(tRelease, false);
    return ev;
  }

  function thresholds(cfg) {
    const g = GATES[cfg.gate];
    return cfg.low ? g.low : g.typ;
  }

  /* Steady level and source resistance seen by C, for N below or above VT+. */
  function network(cfg, closed, below) {
    const g = GATES[cfg.gate];
    let G = 1 / cfg.R, I = VCC / cfg.R;
    if (closed) G += 1 / Math.max(cfg.Rs || 0, 1);
    if (g.rin) {
      if (below) { const r = cfg.low ? g.rinLow : g.rin; G += 1 / r; I += g.vin / r; }
      else I -= g.iih;
    }
    return { v: I / G, r: 1 / G };
  }

  function timeline(cfg) {
    const D = cfg.bounceMs / 1e3;
    const tau = cfg.R * cfg.C;
    const tPress = 4e-3;
    const tRelease = tPress + 15e-3 + D;
    const tEnd = Math.min(0.3, tRelease + D + Math.max(20e-3, 1.3 * tau));
    return { tPress, tRelease, tEnd };
  }

  function simulate(cfg, seed) {
    const tl = timeline(cfg);
    const events = makeBounce(seed, tl.tPress, tl.tRelease, cfg.bounceMs);
    const thr = thresholds(cfg);
    const vtp = thr[0], vtn = thr[1];
    const schmitt = vtp !== vtn;
    const hasInput = !!GATES[cfg.gate].rin;
    const net = [false, true].map(c => [false, true].map(function (below) {
      const n = network(cfg, c, below);
      return { v: n.v, k: 1 - Math.exp(-DT / (n.r * cfg.C)) };
    }));
    const steps = Math.ceil(tl.tEnd / DT);
    const N = new Float32Array(steps);
    const rnd = mulberry32(seed * 104729 + 7);
    const sigma = cfg.noise || 0;
    const a = 0.6, b = Math.sqrt(1 - a * a);
    let noise = 0, V = Math.max(net[0][0].v, Math.min(vtp, VCC)), out = false, ei = 0, closed = false;
    const edges = [];
    for (let i = 0; i < steps; i++) {
      const t = i * DT;
      while (ei < events.length && events[ei].t <= t) { closed = events[ei].closed; ei++; }
      const below = V < vtp;
      const w = net[+closed][+below];
      V += (w.v - V) * w.k;
      if (hasInput && below && V > vtp) V = vtp; // input current changes here
      if (sigma > 0) {
        const g = Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
        noise = a * noise + b * sigma * g;
      }
      const vin = V + noise;
      let next = out;
      if (schmitt) { if (vin <= vtn) next = true; else if (vin >= vtp) next = false; }
      else next = vin < vtp;
      if (next !== out) { out = next; edges.push({ t: t, rising: out }); }
      N[i] = vin;
    }

    // Metrics
    let longestGap = 0;
    for (let i = 0; i < events.length - 1; i++) {
      if (!events[i].closed && events[i + 1].closed) longestGap = Math.max(longestGap, events[i + 1].t - events[i].t);
    }
    const firstContact = events[0].t;
    const lastOpen = events[events.length - 1].t;
    const firstRise = edges.find(e => e.rising);
    let lastFall = null;
    for (let i = edges.length - 1; i >= 0; i--) { if (!edges[i].rising) { lastFall = edges[i]; break; } }
    const rise = network(cfg, false, true);
    const tCross = rise.v > vtp ? -rise.r * cfg.C * Math.log(1 - vtp / rise.v) : Infinity;
    const vHigh = Math.max(network(cfg, false, false).v, Math.min(vtp, VCC));
    const vLow = network(cfg, true, true).v;
    return {
      cfg, seed, tl, events, edges, N, thr, schmitt,
      metrics: {
        tau: cfg.R * cfg.C,
        vHigh: vHigh,
        vLow: vLow,
        tCross: tCross,
        contactTransitions: events.length,
        clkEdges: edges.length,
        longestGap: longestGap,
        riseDelay: firstRise ? firstRise.t - firstContact : null,
        fallDelay: lastFall && lastFall.t > lastOpen ? lastFall.t - lastOpen : null,
        clean: edges.length === 2 && edges[0].rising && !edges[1].rising
      }
    };
  }

  function monteCarlo(cfg, n) {
    let clean = 0;
    for (let s = 1; s <= n; s++) if (simulate(cfg, 1000 + s).metrics.clean) clean++;
    return { clean: clean, n: n };
  }

  /* ---------- drawing ---------- */

  const COL = { sw: '#a34c00', n: '#006b61', clk: '#2458ac', bad: '#c02727', grid: '#d4e1e7', ink: '#10293e', muted: '#486071', thr: '#6d8796' };

  function niceStep(span) {
    const steps = [1, 2, 5, 10, 20, 50, 100];
    for (const s of steps) if (span / s <= 9) return s;
    return 100;
  }

  function render(svg, res, W) {
    const cfg = res.cfg, tl = res.tl;
    const L = 42, Rm = 12, top = 24;
    const rows = { sw: { h: 34 }, n: { h: 118 }, clk: { h: 34 } };
    const lab = 24, gap = 12;
    let y = top;
    rows.sw.y = y + lab; y = rows.sw.y + rows.sw.h + gap;
    rows.n.y = y + lab; y = rows.n.y + rows.n.h + gap;
    rows.clk.y = y + lab; y = rows.clk.y + rows.clk.h + 8;
    const axisY = y, H = axisY + 30;
    const x0 = L, x1 = W - Rm;
    const tEndMs = res.tl.tEnd * 1e3;
    const X = t => x0 + (t / res.tl.tEnd) * (x1 - x0);
    const vmin = -0.4, vmax = 5.6;
    const YN = v => rows.n.y + rows.n.h * (1 - (v - vmin) / (vmax - vmin));
    const bad = !res.metrics.clean;
    const num = v => v.toFixed(1);
    let s = '';

    // time grid
    const step = niceStep(tEndMs);
    for (let m = 0; m <= tEndMs; m += step) {
      const x = X(m / 1e3);
      s += '<line x1="' + num(x) + '" x2="' + num(x) + '" y1="' + top + '" y2="' + axisY + '" stroke="' + COL.grid + '" stroke-width="1"/>';
      s += '<text x="' + num(x) + '" y="' + (axisY + 15) + '" text-anchor="middle" font-size="12" fill="' + COL.muted + '">' + m + '</text>';
    }
    s += '<text x="' + x1 + '" y="' + (axisY + 28) + '" text-anchor="end" font-size="12" fill="' + COL.muted + '">time (ms)</text>';

    // row labels
    s += '<text x="' + x0 + '" y="' + (rows.sw.y - 9) + '" font-size="13" font-weight="700" fill="' + COL.sw + '">Button contact</text>';
    s += '<text x="' + x0 + '" y="' + (rows.n.y - 9) + '" font-size="13" font-weight="700" fill="' + COL.n + '">N · RC node' + (cfg.noise > 0 ? ' (with noise)' : '') + '</text>';
    s += '<text x="' + x0 + '" y="' + (rows.clk.y - 9) + '" font-size="13" font-weight="700" fill="' + COL.clk + '">CLK · inverter output</text>';

    // press / release guides
    const tp = res.events[0].t;
    const tr = res.tl.tRelease;
    [['press', tp], ['release', tr]].forEach(function (g) {
      const x = X(g[1]);
      s += '<line x1="' + num(x) + '" x2="' + num(x) + '" y1="' + (top - 4) + '" y2="' + axisY + '" stroke="' + COL.thr + '" stroke-width="1.2" stroke-dasharray="4 4"/>';
      s += '<text x="' + num(x + 4) + '" y="' + (top - 8) + '" font-size="12" fill="' + COL.muted + '">' + g[0] + '</text>';
    });

    // threshold band and lines on N
    const vtp = res.thr[0], vtn = res.thr[1];
    if (res.schmitt) {
      s += '<rect x="' + x0 + '" y="' + num(YN(vtp)) + '" width="' + (x1 - x0) + '" height="' + num(YN(vtn) - YN(vtp)) + '" fill="#006b61" opacity=".08"/>';
      s += '<line x1="' + x0 + '" x2="' + x1 + '" y1="' + num(YN(vtp)) + '" y2="' + num(YN(vtp)) + '" stroke="' + COL.thr + '" stroke-dasharray="5 4"/>';
      s += '<line x1="' + x0 + '" x2="' + x1 + '" y1="' + num(YN(vtn)) + '" y2="' + num(YN(vtn)) + '" stroke="' + COL.thr + '" stroke-dasharray="5 4"/>';
      s += '<text x="' + (x1 - 4) + '" y="' + num(YN(vtp) - 4) + '" text-anchor="end" font-size="12" fill="' + COL.muted + '">VT+ ' + vtp.toFixed(2) + ' V</text>';
      s += '<text x="' + (x1 - 4) + '" y="' + num(YN(vtn) + 13) + '" text-anchor="end" font-size="12" fill="' + COL.muted + '">VT− ' + vtn.toFixed(2) + ' V</text>';
    } else {
      s += '<line x1="' + x0 + '" x2="' + x1 + '" y1="' + num(YN(vtp)) + '" y2="' + num(YN(vtp)) + '" stroke="' + COL.thr + '" stroke-dasharray="5 4"/>';
      s += '<text x="' + (x1 - 4) + '" y="' + num(YN(vtp) - 4) + '" text-anchor="end" font-size="12" fill="' + COL.muted + '">switching point ≈ ' + vtp.toFixed(1) + ' V</text>';
    }
    [0, 5].forEach(function (v) {
      s += '<text x="' + (x0 - 5) + '" y="' + num(YN(v) + 4) + '" text-anchor="end" font-size="12" fill="' + COL.muted + '">' + v + ' V</text>';
    });

    // digital traces
    function digital(levels, yTop, h, color, initial) {
      let lvl = initial, d = 'M' + x0 + ' ' + num(lvl ? yTop : yTop + h);
      levels.forEach(function (e) {
        const x = num(X(e.t));
        d += 'H' + x + 'V' + num(e.v ? yTop : yTop + h);
        lvl = e.v;
      });
      d += 'H' + x1;
      return '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="2.4" stroke-linejoin="round"/>';
    }
    s += digital(res.events.map(e => ({ t: e.t, v: e.closed })), rows.sw.y, rows.sw.h, COL.sw, false);
    s += '<text x="' + (x0 - 5) + '" y="' + (rows.sw.y + 10) + '" text-anchor="end" font-size="12" fill="' + COL.muted + '">closed</text>';
    s += '<text x="' + (x0 - 5) + '" y="' + (rows.sw.y + rows.sw.h) + '" text-anchor="end" font-size="12" fill="' + COL.muted + '">open</text>';
    s += digital(res.edges.map(e => ({ t: e.t, v: e.rising })), rows.clk.y, rows.clk.h, bad ? COL.bad : COL.clk, false);
    s += '<text x="' + (x0 - 5) + '" y="' + (rows.clk.y + 10) + '" text-anchor="end" font-size="12" fill="' + COL.muted + '">HIGH</text>';
    s += '<text x="' + (x0 - 5) + '" y="' + (rows.clk.y + rows.clk.h) + '" text-anchor="end" font-size="12" fill="' + COL.muted + '">LOW</text>';
    res.edges.forEach(function (e) {
      s += '<circle cx="' + num(X(e.t)) + '" cy="' + num(rows.clk.y + rows.clk.h / 2) + '" r="3.4" fill="' + (bad ? COL.bad : COL.clk) + '" stroke="#fff" stroke-width="1"/>';
    });

    // N trace with min/max decimation
    const n = res.N.length;
    const buckets = Math.max(50, Math.floor((x1 - x0) * 1.5));
    const per = Math.max(1, Math.ceil(n / buckets));
    let d = '';
    for (let i = 0; i < n; i += per) {
      const end = Math.min(n, i + per);
      let iMin = i, iMax = i;
      for (let j = i; j < end; j++) { if (res.N[j] < res.N[iMin]) iMin = j; if (res.N[j] > res.N[iMax]) iMax = j; }
      const idx = Array.from(new Set([i, iMin, iMax, end - 1])).sort((p, q) => p - q);
      idx.forEach(function (j) {
        d += (d ? 'L' : 'M') + num(X(j * DT)) + ' ' + num(YN(res.N[j]));
      });
    }
    s += '<path d="' + d + '" fill="none" stroke="' + COL.n + '" stroke-width="2.2" stroke-linejoin="round"/>';

    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = s;
  }

  function describe(res) {
    const m = res.metrics;
    return 'Button contact changed state ' + m.contactTransitions + ' times. The clock output had ' + m.clkEdges +
      ' edge' + (m.clkEdges === 1 ? '' : 's') + (m.clean ? ': one clean pulse.' : ', not the expected two.');
  }

  /* ---------- static figures: <div data-clock-figure data-gate data-r data-c data-bounce data-seed> ---------- */

  function cfgFromData(el) {
    return {
      gate: el.dataset.gate || 'hc14',
      R: parseFloat(el.dataset.r || '47000'),
      C: parseFloat(el.dataset.c || '94e-9'),
      Rs: parseFloat(el.dataset.rs || '0'),
      bounceMs: parseFloat(el.dataset.bounce || '3'),
      noise: parseFloat(el.dataset.noise || '0'),
      low: el.dataset.low === 'true'
    };
  }

  function initFigure(el) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('role', 'img');
    svg.style.display = 'block';
    el.prepend(svg);
    const seed = parseInt(el.dataset.seed || '1', 10);
    const res = simulate(cfgFromData(el), seed);
    svg.setAttribute('aria-label', describe(res));
    const cap = el.querySelector('[data-result]');
    if (cap) cap.textContent = res.metrics.contactTransitions + ' contact transitions → ' + res.metrics.clkEdges + ' clock edges';
    function draw() { render(svg, res, Math.max(320, Math.min(900, Math.floor(el.clientWidth || 560)))); }
    draw();
    if (window.ResizeObserver) new ResizeObserver(draw).observe(el);
  }

  /* ---------- interactive lab ---------- */

  function initLab(root) {
    const $ = sel => root.querySelector(sel);
    const el = {
      gate: $('#cl-gate'), r: $('#cl-r'), c: $('#cl-c'), rs: $('#cl-rs'), bounce: $('#cl-bounce'), noise: $('#cl-noise'),
      low: $('#cl-low'), rOut: $('#cl-r-out'), cOut: $('#cl-c-out'), bOut: $('#cl-bounce-out'), nOut: $('#cl-noise-out'),
      chart: $('#cl-chart'), verdict: $('#cl-verdict'), mc: $('#cl-mc'), mcOut: $('#cl-mc-out'), reroll: $('#cl-reroll'),
      tau: $('#cl-tau'), cross: $('#cl-cross'), gapMax: $('#cl-gap'), edges: $('#cl-edges'), rise: $('#cl-rise'), fall: $('#cl-fall'), trans: $('#cl-trans'), levels: $('#cl-levels')
    };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('role', 'img');
    svg.style.display = 'block';
    el.chart.appendChild(svg);

    el.r.max = String(R_VALUES.length - 1);
    el.c.max = String(C_VALUES.length - 1);
    let seed = 3;
    let res = null;

    function cfg() {
      return {
        gate: el.gate.value,
        R: R_VALUES[+el.r.value],
        C: C_VALUES[+el.c.value],
        Rs: +el.rs.value,
        bounceMs: +el.bounce.value,
        noise: +el.noise.value,
        low: el.low.checked
      };
    }

    function update(clearMc) {
      const c = cfg();
      el.rOut.textContent = fmtR(c.R);
      el.cOut.textContent = fmtC(c.C);
      el.bOut.textContent = c.bounceMs === 0 ? 'ideal switch' : c.bounceMs + ' ms';
      el.nOut.textContent = c.noise === 0 ? 'none' : c.noise.toFixed(2) + ' V rms';
      el.r.setAttribute('aria-valuetext', fmtR(c.R));
      el.c.setAttribute('aria-valuetext', fmtC(c.C));
      res = simulate(c, seed);
      const m = res.metrics;
      el.tau.textContent = fmtMs(m.tau, m.tau < 0.01 ? 2 : 1);
      el.cross.textContent = fmtMs(m.tCross, m.tCross < 0.01 ? 2 : 1);
      el.gapMax.textContent = fmtMs(m.longestGap, 2);
      el.levels.textContent = m.vHigh.toFixed(2) + ' / ' + m.vLow.toFixed(2) + ' V';
      el.trans.textContent = String(m.contactTransitions);
      el.edges.textContent = String(m.clkEdges);
      el.rise.textContent = m.riseDelay === null ? 'no rising edge' : fmtMs(m.riseDelay, 2);
      el.fall.textContent = m.fallDelay === null ? 'none in window' : fmtMs(m.fallDelay, 1);
      el.verdict.className = 'clock-verdict ' + (m.clean ? 'ok' : 'bad');
      el.verdict.textContent = m.clean
        ? 'Clean: one clock pulse for this press.'
        : m.clkEdges === 0 ? 'No clock: N never crossed VT−, so this press is missed.'
        : 'Glitchy: ' + m.clkEdges + ' clock edges for one press. A flip-flop would count ' + Math.max(1, Math.ceil(m.clkEdges / 2)) + ' times.';
      if (clearMc) el.mcOut.textContent = '';
      svg.setAttribute('aria-label', describe(res));
      draw();
    }

    function draw() {
      if (!res) return;
      render(svg, res, Math.max(320, Math.min(940, Math.floor(el.chart.clientWidth || 700))));
    }

    [el.gate, el.r, el.c, el.rs, el.bounce, el.noise, el.low].forEach(function (input) {
      input.addEventListener('input', () => update(true));
      input.addEventListener('change', () => update(true));
    });
    el.reroll.addEventListener('click', function () { seed = seed % 9999 + 1; update(true); });
    el.mc.addEventListener('click', function () {
      const r = monteCarlo(cfg(), 200);
      el.mcOut.textContent = r.clean + ' of ' + r.n + ' simulated presses gave one clean clock pulse (' + Math.round(100 * r.clean / r.n) + ' %).';
    });

    const PRESETS = {
      jk: { gate: 'hc14', r: 47e3, c: 94e-9, rs: 0, bounce: 3, noise: 0.1, low: false },
      task3: { gate: 'ls14', r: 4.7e3, c: 10e-6, rs: 0, bounce: 3, noise: 0.1, low: false },
      lsswap: { gate: 'ls14', r: 47e3, c: 94e-9, rs: 0, bounce: 3, noise: 0.1, low: false },
      fast: { gate: 'hc14', r: 10e3, c: 147e-9, rs: 0, bounce: 3, noise: 0.1, low: false },
      nofilter: { gate: 'hc14', r: 10e3, c: 10e-12, rs: 0, bounce: 3, noise: 0.1, low: false },
      plain: { gate: 'hc04', r: 47e3, c: 94e-9, rs: 0, bounce: 3, noise: 0.15, low: false }
    };
    root.querySelectorAll('[data-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const p = PRESETS[btn.dataset.preset];
        el.gate.value = p.gate;
        el.r.value = String(R_VALUES.indexOf(p.r));
        el.c.value = String(C_VALUES.findIndex(v => Math.abs(v - p.c) / p.c < 1e-6));
        el.rs.value = String(p.rs);
        el.bounce.value = String(p.bounce);
        el.noise.value = String(p.noise);
        el.low.checked = p.low;
        root.querySelectorAll('[data-preset]').forEach(b => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));
        update(true);
      });
    });
    root.querySelector('[data-preset="jk"]').click();
    if (window.ResizeObserver) new ResizeObserver(draw).observe(el.chart);
  }

  function boot() {
    document.querySelectorAll('[data-clock-figure]').forEach(initFigure);
    const lab = document.querySelector('[data-clock-lab]');
    if (lab) initLab(lab);
  }

  const api = { simulate, makeBounce, monteCarlo, GATES, R_VALUES, C_VALUES, VCC, DT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document !== 'undefined') {
    window.ClockSim = api;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  }
})();
