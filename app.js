(function () {
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const cfg = window.CONFIG || {};
  const ready = /^https:\/\/[a-z0-9-]+\.supabase\.co/.test(cfg.url || "") && !!cfg.key && !/^sb_secret_/.test(cfg.key);
  const url = ready ? cfg.url.match(/^https:\/\/[a-z0-9-]+\.supabase\.co/)[0] : "";
  const db = ready ? supabase.createClient(url, cfg.key) : null;

  let source = null, demo = false, timer = 0, run = 0;
  let deals, candles, seq, state, login, first, shown = 30, tf = 60, alertsOn = true, audio, charts, statsKey;

  // ---------- small helpers ----------
  const local = t => t - new Date(t * 1000).getTimezoneOffset() * 60;          // chart shows local time
  const when = ms => new Date(ms).toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  const money = (v, sign) => (v < 0 ? "−" : sign && v > 0 ? "+" : "") + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " + (state ? state.currency : "");
  const pct = v => (v < 0 ? "−" : v > 0 ? "+" : "") + Math.abs(v).toFixed(2) + "%";
  const tone = v => v > 0 ? "good" : v < 0 ? "bad" : "";
  const held = s => s < 60 ? s + " s" : s < 3600 ? Math.round(s / 60) + " min" : s < 86400 ? (s / 3600).toFixed(1) + " h" : (s / 86400).toFixed(1) + " d";
  const problem = text => { $("problem").hidden = !text; $("problem").textContent = text || ""; };

  // ---------- start, log in, log out ----------
  function showLogin() {
    run++; clearTimeout(timer);
    options($("account"), [], ""); options($("magic"), [["all", "Everything"]], "all");
    $("app").hidden = true; $("login").hidden = false; $("setupNote").hidden = ready;
    $("loginBtn").disabled = $("registerBtn").disabled = !ready;
  }
  function openApp(isDemo, user) {
    demo = isDemo;
    $("who").textContent = demo || !user ? "" : (user.user_metadata && user.user_metadata.name) || user.email || "";
    if (demo) source = Demo();
    else source = async (l, s, t) => {
      const { data, error } = await db.rpc("poll", { p_login: l, p_seq: s, p_t: t });
      if (error) throw error;
      return data;
    };
    $("login").hidden = true; $("app").hidden = false;
    $("sampleBanner").hidden = !demo; $("connectBtn").hidden = demo; $("exitBtn").textContent = demo ? "Leave sample" : "Log out";
    if (!charts) makeCharts();
    showAlertState();
    reset(null);
  }
  function reset(l) {
    run++; clearTimeout(timer);
    deals = new Map(); candles = new Map(); seq = 0; state = null; login = l; first = true; statsKey = "";
    // wipe everything on screen, so nobody sees the previous user's or account's numbers
    for (const x of ["tiles", "rows", "positions"]) $(x).replaceChildren();
    $("feed").replaceChildren(el("li", "New trades will appear here.", "muted"));
    for (const x of ["hBalance", "hGrowth", "hProfit", "hToday", "ringText"]) $(x).textContent = "–";
    for (const x of ["hEquity", "hEven"]) $(x).textContent = "";
    $("hWins").textContent = $("hLosses").textContent = "0"; $("ringVal").setAttribute("stroke-dasharray", "0 100");
    for (const x of ["quote", "tradeCount", "ohlc", "growthRead", "dailyRead"]) $(x).textContent = "";
    $("chartTitle").textContent = "Live chart"; $("moreBtn").hidden = true;
    $("status").className = "pill"; $("status").textContent = "Loading";
    charts.lines.forEach(x => charts.candles.removePriceLine(x)); charts.lines = []; charts.trades.set([], []);
    charts.key = ""; for (const x of [charts.candles, charts.line, charts.bars]) x.setData([]);
    problem(""); loop(run);
  }
  async function loop(id) {
    try {
      const lastT = candles.size ? Math.max(...candles.keys()) : 0;
      const data = await source(login, seq, lastT);
      if (id !== run) return;
      if (take(data)) return loop(id);                // a long history arrives in several parts
    } catch (e) {
      if (id !== run) return;
      $("status").className = "pill off"; $("status").textContent = "Cannot reach database";
      if (e && e.code === "PGRST202") problem("The database is not set up yet. Run database.sql in the Supabase SQL Editor.");
      else problem("Cannot reach the database: " + (e && e.message || "unknown error") + ". If this stays, check that your Supabase project is not paused.");
    }
    if (id === run) timer = setTimeout(loop, 2000, id);
  }

  // ---------- new data ----------
  function take(data) {
    if (!data.state) {
      $("status").className = "pill"; $("status").textContent = "Waiting for MT5";
      problem("No data yet. Press Connect MT5 and follow the steps. This page updates by itself.");
      return false;
    }
    problem("");
    if (state && state.symbol !== data.state.symbol) candles.clear();
    state = data.state; login = data.login;
    for (const c of data.candles) candles.set(c[0], c);
    const fresh = [];
    for (const d of data.deals) { if (!deals.has(d.ticket)) fresh.push(d); deals.set(d.ticket, d); seq = Math.max(seq, d.seq); }
    const loading = first && data.deals.length >= 2000;                       // more history still to come
    if (!first) announce(fresh.filter(d => d.type < 2).sort((a, b) => a.time - b.time));
    if (loading) return true;
    if (first) [...deals.values()].filter(d => d.type < 2).sort((a, b) => a.time - b.time).slice(-15).forEach(addToFeed);   // latest trades, without sound
    first = false;

    const live = data.age < 20;
    $("status").className = "pill " + (live ? "live" : "off");
    $("status").textContent = demo ? "Sample running" : (live ? "Live" : "MT5 offline, last seen " + when(Date.now() - data.age * 1000)) +
      (state.mode === 0 ? " · Demo account" : state.mode === 2 ? " · REAL account" : "") + (live && !state.algo ? " · Algo Trading is off" : "");
    options($("account"), data.accounts.map(a => [a, demo ? "Sample" : String(a)]), login);
    $("chartTitle").textContent = "Live chart " + state.symbol;
    $("quote").textContent = "Bid " + state.bid.toFixed(state.digits) + "  Ask " + state.ask.toFixed(state.digits) + "  Spread " + (state.ask - state.bid).toFixed(state.digits);
    drawPositions(); drawChart(); drawStats();
  }
  function options(select, list, value) {
    const key = JSON.stringify(list);
    if (select.dataset.key !== key) { select.dataset.key = key; select.replaceChildren(...list.map(([v, t]) => { const o = el("option", t); o.value = v; return o; })); }
    select.value = value;
  }

  // ---------- alerts ----------
  function describe(d) {
    const opening = d.entry === 0, p = Stats.net(d);
    return { opening, p, title: opening ? (d.type === 0 ? "BUY" : "SELL") + " opened" : (p > 0 ? "Profit " : p < 0 ? "Loss " : "Closed ") + money(p, true),
      text: d.volume + " " + d.symbol + " at " + d.price.toFixed(state.digits) + " · " + (opening ? Stats.who(d.magic) : Stats.why(d.reason)) };
  }
  function addToFeed(d) {
    const a = describe(d), li = el("li", null, a.opening ? "open" : a.p > 0 ? "win" : a.p < 0 ? "lose" : "");
    li.append(el("b", a.title), el("small", a.text + " · " + when(d.time)));
    if ($("feed").querySelector(".muted")) $("feed").replaceChildren();
    $("feed").prepend(li); while ($("feed").children.length > 50) $("feed").lastChild.remove();
  }
  // Trades that arrive together share one alert. Each still gets its own line in the list.
  function announce(list) {
    list.forEach(addToFeed);
    if (!alertsOn) return;
    for (const group of [list.filter(d => d.entry === 0), list.filter(d => d.entry !== 0)]) if (group.length) {
      const a = describe(group[0]);
      if (group.length > 1) {
        a.p = group.reduce((x, d) => x + Stats.net(d), 0);
        a.title = group.length + (a.opening ? " trades opened" : " trades closed, " + money(a.p, true)); a.text = [...new Set(group.map(d => d.symbol))].join(", ");
      }
      const toast = el("div", null, "toast"); toast.append(el("b", a.title), el("div", a.text));
      $("toasts").append(toast); setTimeout(() => toast.remove(), 7000);
      beep(a.opening ? 660 : a.p > 0 ? 880 : 330);
      try { if (permission() === "granted") new Notification((demo ? "[SAMPLE] " : "") + a.title, { body: a.text }); } catch (e) { /* phones: page alert only */ }
    }
  }
  function beep(f) {
    if (!audio) return;
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = f; g.gain.setValueAtTime(0.15, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.4);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.4);
  }
  // Alerts are on by default and the choice is remembered. Browsers still insist on one "Allow" and one click for sound.
  const permission = () => window.Notification ? Notification.permission : "none";
  try { alertsOn = localStorage.getItem("alerts") !== "off"; } catch (e) { /* storage blocked: stay on */ }
  function wake() {
    if (!alertsOn) return;
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) { /* no sound here */ }
  }
  for (const x of ["pointerdown", "keydown"]) addEventListener(x, wake);
  function showAlertState() {
    $("alertsBtn").textContent = alertsOn ? "Alerts on" : "Alerts off"; $("alertsBtn").setAttribute("aria-pressed", alertsOn);
    const p = permission();
    $("alertNote").hidden = demo || !alertsOn || p === "granted" || p === "none";
    $("alertNoteBtn").hidden = p === "denied";
    $("alertNoteText").textContent = p === "denied" ? "Your browser is blocking pop-up alerts. Click the icon beside the web address and allow notifications." : "Allow notifications once, and every trade will pop up on this computer from then on.";
  }
  async function askPermission() {
    try { if (permission() === "default") await Notification.requestPermission(); } catch (e) { /* not supported */ }
    showAlertState();
  }
  $("alertNoteBtn").onclick = askPermission;
  $("alertsBtn").onclick = () => {
    alertsOn = !alertsOn;
    try { localStorage.setItem("alerts", alertsOn ? "on" : "off"); } catch (e) { /* not remembered */ }
    showAlertState();
    if (alertsOn) { wake(); beep(660); askPermission(); }
  };

  // ---------- charts ----------
  function makeCharts() {
    const L = LightweightCharts, all = [];
    const make = (id, time) => {
      const c = L.createChart($(id), { autoSize: true, timeScale: { timeVisible: time, rightOffset: time ? 6 : 1, maxBarSpacing: time ? 0 : 28 }, rightPriceScale: { borderVisible: false, scaleMargins: id === "chart" ? { top: 0.16, bottom: 0.16 } : { top: 0.12, bottom: 0.1 } } });
      all.push(c); return c;
    };
    const price = make("chart", true), growth = make("growth", true), daily = make("daily", false);
    charts = {
      price, growth, daily,
      candles: price.addSeries(L.CandlestickSeries, { borderVisible: false }),
      line: growth.addSeries(L.LineSeries, { lineWidth: 2, priceLineVisible: false, priceFormat: { type: "custom", formatter: v => v.toFixed(2) + "%", minMove: 0.01 } }),
      bars: daily.addSeries(L.HistogramSeries, { priceLineVisible: false, lastValueVisible: false }),
      lines: [], notes: new Map(), key: ""
    };
    charts.zero = charts.line.createPriceLine({ price: 0, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    charts.trades = tradeLayer(); charts.candles.attachPrimitive(charts.trades);
    const paint = () => {
      const o = { layout: { background: { color: css("--card") }, textColor: css("--ink2") }, grid: { vertLines: { visible: false }, horzLines: { color: css("--line") } }, timeScale: { borderColor: css("--line") } };
      all.forEach(c => c.applyOptions(o));
      // The trade chart keeps MT5's own look (black, green outline) in light and dark mode.
      price.applyOptions({ layout: { background: { color: "#000" }, textColor: "#c9c9c9" }, grid: { vertLines: { visible: true, color: "#3a3a3a", style: 1 }, horzLines: { color: "#3a3a3a", style: 1 } }, timeScale: { borderColor: "#555" } });
      charts.candles.applyOptions({ upColor: "#000", downColor: "#fff", borderVisible: true, borderUpColor: "#00e000", borderDownColor: "#00e000", wickUpColor: "#00e000", wickDownColor: "#00e000" });
      charts.line.applyOptions({ color: css("--accent") }); charts.zero.applyOptions({ color: css("--ink2") });
      charts.key = statsKey = ""; if (state) { drawChart(); drawStats(); }
    };
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint); paint();
    const day = t => new Date(t * 1000).toLocaleString([], { timeZone: "UTC", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    price.subscribeCrosshairMove(p => { const v = p.seriesData.get(charts.candles); $("ohlc").textContent = v ? day(p.time) + "  Open " + v.open + "  High " + v.high + "  Low " + v.low + "  Close " + v.close + (charts.notes.get(p.time) || "") : ""; });
    growth.subscribeCrosshairMove(p => { const v = p.seriesData.get(charts.line); $("growthRead").textContent = v ? day(p.time) + "  " + pct(v.value) : ""; });
    daily.subscribeCrosshairMove(p => { const v = p.seriesData.get(charts.bars); $("dailyRead").textContent = v ? new Date(p.time * 1000).toLocaleDateString([], { timeZone: "UTC", day: "2-digit", month: "short" }) + "  " + money(v.value, true) : ""; });
  }
  // Draws the arrows and dashed lines on top of the candles.
  function tradeLayer() {
    let arrows = [], links = [], api = null;
    const draw = target => target.useMediaCoordinateSpace(({ context: g, mediaSize }) => {
      const x = t => api.chart.timeScale().timeToCoordinate(t), y = p => api.series.priceToCoordinate(p);
      const colour = buy => css(buy ? "--buy" : "--sell"), size = Math.max(4, Math.min(7, api.chart.timeScale().options().barSpacing * 0.7));
      g.lineWidth = 1.5; g.setLineDash([4, 3]);
      for (const [a, b] of links) {
        const x1 = x(a.time), x2 = x(b.time), y1 = y(a.price), y2 = y(b.price);
        if (x1 == null || x2 == null || y1 == null || y2 == null || x2 < 0 || x1 > mediaSize.width) continue;
        g.strokeStyle = colour(a.buy); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      }
      g.setLineDash([]); g.lineWidth = 2; g.strokeStyle = "#fff"; g.lineJoin = "round";
      const seen = new Set();
      for (const a of arrows) {
        const cx = x(a.time), cy = y(a.price); if (cx == null || cy == null || cx < -9 || cx > mediaSize.width + 9) continue;
        const spot = [Math.round(cx), Math.round(cy / 4), a.buy].join(); if (seen.has(spot)) continue; seen.add(spot);   // one arrow per spot
        const k = a.buy ? size : -size;                                      // the tip touches the exact price
        g.beginPath(); g.moveTo(cx, cy);
        for (const [u, v] of [[1, 1], [0.4, 1], [0.4, 2], [-0.4, 2], [-0.4, 1], [-1, 1]]) g.lineTo(cx + u * size, cy + v * k);
        g.closePath(); g.stroke(); g.fillStyle = colour(a.buy); g.fill();
      }
    });
    const views = [{ zOrder: () => "top", renderer: () => ({ draw }) }];
    return { attached: p => { api = p; }, detached: () => { api = null; }, updateAllViews() {}, paneViews: () => views,
      set(a, l) { arrows = a; links = l; if (api) api.requestUpdate(); } };
  }
  function drawChart() {
    const out = [];
    for (const c of [...candles.values()].sort((a, b) => a[0] - b[0])) {
      const t = local(c[0] - c[0] % tf), last = out[out.length - 1];
      if (last && last.time >= t) { last.high = Math.max(last.high, c[2]); last.low = Math.min(last.low, c[3]); last.close = c[4]; }
      else out.push({ time: t, open: c[1], high: c[2], low: c[3], close: c[4] });
    }
    if (!out.length) return;
    const key = [login, state.symbol, tf].join(), n = out.length;
    if (charts.key === key && charts.count && n - charts.count < 2 && n >= charts.count) out.slice(charts.count - 1).forEach(b => charts.candles.update(b));
    else {
      charts.candles.applyOptions({ priceFormat: { type: "price", precision: state.digits, minMove: Math.pow(10, -state.digits) } });
      charts.candles.setData(out);
      if (charts.key !== key) charts.price.timeScale().setVisibleLogicalRange({ from: n - 110, to: n + 6 });
    }
    charts.key = key; charts.count = n;

    // Like MT5: every buy and sell is an arrow at its own minute and price, and a dashed line joins open to close.
    // A trade whose candle is missing is left out, never moved to another candle.
    const have = new Set(out.map(b => b.time)), arrows = [], links = [], opened = new Map(), notes = new Map();
    for (const d of [...deals.values()].sort((a, b) => a.time - b.time || a.ticket - b.ticket)) if (d.type < 2 && d.symbol === state.symbol) {
      const s = Math.floor(d.time / 1000), time = local(s - s % tf), here = have.has(time), a = { time, price: d.price, buy: d.type === 0 };
      if (here) { arrows.push(a); notes.set(time, [...(notes.get(time) || []), d]); }
      if (d.entry === 0) { if (!opened.has(d.pos)) opened.set(d.pos, { ...a, here }); }
      else { const o = opened.get(d.pos); if (o && o.here && here) links.push([o, a]); }
    }
    charts.trades.set(arrows, links);
    charts.notes = new Map([...notes].map(([t, list]) => [t, "  |  " + list.slice(0, 3).map(d => (d.type === 0 ? "Buy " : "Sell ") + d.price.toFixed(state.digits) + (d.entry === 0 ? "" : " closed " + money(Stats.net(d), true))).join(", ") + (list.length > 3 ? " and " + (list.length - 3) + " more" : "")]));
    charts.lines.forEach(l => charts.candles.removePriceLine(l)); charts.lines = [];
    const few = state.positions.length < 3;                                   // many open trades: keep the lines, drop the labels
    for (const p of state.positions) if (p.symbol === state.symbol)
      for (const [v, title, color, style] of [[p.open, p.type ? "Sell" : "Buy", p.type ? "--sell" : "--buy", 2], [p.sl, "Stop", "--down", 2], [p.tp, "Target", "--up", 2]])
        if (v > 0) charts.lines.push(charts.candles.createPriceLine({ price: v, title: few ? title : "", axisLabelVisible: few, color: css(color), lineStyle: style, lineWidth: 1 }));
  }
  function drawPositions() {
    const box = $("positions"); box.replaceChildren();
    if (!state.positions.length) return box.append(el("p", "No open trade right now.", "muted small"));
    for (const p of state.positions) {
      const row = el("div", null, "pos num"), f = v => v > 0 ? v.toFixed(state.digits) : "none";
      row.append(el("b", (p.type ? "SELL " : "BUY ") + p.volume + " " + p.symbol), el("b", money(p.profit, true), tone(p.profit)),
        el("small", "Entry " + f(p.open) + " · Now " + f(p.price)), el("small", "Stop " + f(p.sl) + " · Target " + f(p.tp)), el("small", Stats.who(p.magic) + " · since " + when(p.time * 1000)));
      box.append(row);
    }
  }

  // ---------- results ----------
  function filtered() {
    const v = $("period").value, midnight = new Date().setHours(0, 0, 0, 0);
    const from = v === "all" ? 0 : v === "today" ? midnight : midnight - (v - 1) * 86400000;
    const by = $("magic").value;
    return Stats.trades(deals.values(), state.balance).filter(t => t.close >= from && (by === "all" || String(t.magic) === by));
  }
  function drawStats() {
    const key = [seq, deals.size, state.balance, $("period").value, $("magic").value, shown, new Date().getDate()].join();
    $("hEquity").textContent = "Equity " + money(state.equity);
    if (key === statsKey) return;
    statsKey = key;
    const magics = [...new Set([...(Stats.names || []), ...[...deals.values()].filter(d => d.type < 2 && d.entry === 0).map(d => d.magic)])].sort((a, b) => a - b);   // every named bot, even before its first trade
    const chosen = $("magic").value;
    options($("magic"), [["all", "Everything"], ...magics.map(m => [m, Stats.who(m)])], chosen);
    if (!$("magic").value) $("magic").value = "all";
    const list = filtered(), s = Stats.summary(list);
    const tile = (name, value, note, cls) => { const d = el("div", null, "tile"); d.append(el("span", name), el("b", value, cls)); if (note) d.append(el("small", note)); return d; };
    const put = (id, text, v) => { $(id).textContent = text; $(id).className = v == null ? "" : tone(v); };
    $("hBalance").textContent = money(state.balance);
    put("hGrowth", s.growth == null ? "–" : pct(s.growth), s.growth); put("hProfit", money(s.profit, true), s.profit);
    const midnight = new Date().setHours(0, 0, 0, 0), by = $("magic").value;
    const today = Stats.trades(deals.values(), state.balance).filter(t => t.close >= midnight && (by === "all" || String(t.magic) === by)).reduce((x, t) => x + t.pnl, 0);
    put("hToday", money(today, true), today);
    $("ringVal").setAttribute("stroke-dasharray", (s.winRate || 0) + " 100"); $("ringText").textContent = s.winRate == null ? "–" : s.winRate.toFixed(1) + "%";
    $("hWins").textContent = s.win; $("hLosses").textContent = s.loss; $("hEven").textContent = s.even ? s.even + " break-even" : "";
    const best = list.length ? Math.max(...list.map(t => t.pnl)) : null, worst = list.length ? Math.min(...list.map(t => t.pnl)) : null;
    $("tiles").replaceChildren(
      tile("Trades finished", s.total),
      tile("Profit factor", s.factor == null ? "–" : s.factor.toFixed(2), "above 1 makes money"),
      tile("Biggest drop", s.total ? s.drawdown.toFixed(2) + "%" : "–", "from a high point"),
      tile("Best and worst trade", best == null ? "–" : money(best, true).replace(/ \S*$/, ""), worst == null ? "" : "worst " + money(worst, true)));

    let last = 0;
    const line = s.curve.map(p => ({ time: last = Math.max(last + 1, local(Math.floor(p.time / 1000))), value: p.value }));
    charts.line.setData(line); charts.growth.timeScale().fitContent();
    const days = new Map();
    for (const t of list) { const d = local(Math.floor(t.close / 1000)), k = d - d % 86400; days.set(k, (days.get(k) || 0) + t.pnl); }
    charts.bars.setData([...days].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value: Math.round(value * 100) / 100, color: css(value >= 0 ? "--up" : "--down") })));
    charts.daily.timeScale().fitContent();

    const rows = list.slice().reverse();
    $("tradeCount").textContent = rows.length + (rows.length === 1 ? " trade" : " trades");
    $("rows").replaceChildren(...rows.slice(0, shown).map(t => {
      const tr = el("tr"), p = Math.round(t.pnl * 100) / 100;
      [[when(t.close)], [(t.side > 0 ? "BUY " : "SELL ") + t.symbol], [Stats.who(t.magic)], [t.inVol.toFixed(2), "r"], [t.entry.toFixed(state.digits), "r"], [t.exit.toFixed(state.digits), "r"], [Stats.why(t.reason)], [held(Math.round((t.close - t.start) / 1000)), "r"], [money(p, true), "r " + tone(p)]]
        .forEach(([v, c]) => tr.append(el("td", v, c)));
      return tr;
    }));
    if (!rows.length) { const tr = el("tr"), td = el("td", (by === "all" ? "No finished trades" : Stats.who(Number(by)) + " has no finished trades") + ($("period").value === "all" ? " yet." : " in this period."), "muted"); td.colSpan = 9; tr.append(td); $("rows").append(tr); }
    $("moreBtn").hidden = rows.length <= shown;
  }
  $("csvBtn").onclick = () => {
    if (!state) return;
    const rows = [["Opened", "Closed", "Direction", "Symbol", "By", "Lots", "Entry", "Exit", "Closed by", "Result " + state.currency]];
    for (const t of filtered()) rows.push([new Date(t.start).toISOString(), new Date(t.close).toISOString(), t.side > 0 ? "BUY" : "SELL", t.symbol, Stats.who(t.magic), t.inVol.toFixed(2), t.entry.toFixed(state.digits), t.exit.toFixed(state.digits), Stats.why(t.reason), t.pnl.toFixed(2)]);
    const a = el("a"); a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(",")).join("\r\n")], { type: "text/csv" }));
    a.download = demo ? "sample-trades.csv" : "trades.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // ---------- buttons ----------
  $("period").onchange = $("magic").onchange = () => { shown = 30; if (state) drawStats(); };
  $("account").onchange = () => { $("magic").value = "all"; reset(Number($("account").value)); };
  $("moreBtn").onclick = () => { shown += 100; drawStats(); };
  $("tf").onclick = e => { const b = e.target.closest("button"); if (!b) return; tf = Number(b.dataset.tf); [...$("tf").children].forEach(x => x.setAttribute("aria-pressed", x === b)); if (state) drawChart(); };
  $("demoBtn").onclick = () => openApp(true);
  $("exitBtn").onclick = async () => { showLogin(); if (!demo) await db.auth.signOut({ scope: "local" }); };
  $("loginForm").onsubmit = async e => {
    e.preventDefault(); if (!ready) return;
    $("loginBtn").disabled = true; $("loginError").textContent = "";
    const { data, error } = await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
    $("loginBtn").disabled = false; $("password").value = "";
    if (error) $("loginError").textContent = /not confirmed/i.test(error.message) ? "This email is not confirmed yet. Open the link in the email we sent you." : /invalid login/i.test(error.message) ? "Wrong email or password. New here? Press Register." : error.message;
    else { openApp(false, data.user); askPermission(); }
  };
  $("registerForm").onsubmit = async e => {
    e.preventDefault(); if (!ready) return;
    const fail = t => { $("registerError").textContent = t; };
    fail(""); $("registerOk").textContent = "";
    const name = $("rName").value.trim(), phone = $("rPhone").value.replace(/[\s().-]/g, "");
    if (name.length < 2) return fail("Please type your full name.");
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) return fail("Please type the phone number with its country code, such as +91 98765 43210.");
    $("registerBtn").disabled = true;
    const { data, error } = await db.auth.signUp({ email: $("rEmail").value.trim(), password: $("rPassword").value,
      options: { data: { name, phone }, emailRedirectTo: location.origin + location.pathname } });
    $("registerBtn").disabled = false;
    if (error) return fail(/signups not allowed|signup.*disabled/i.test(error.message) ? "Registration is closed. Ask the site owner to turn it on." : error.message);
    $("rPassword").value = "";
    if (data.user && data.user.identities && !data.user.identities.length) return fail("This email already has an account. Press Log in.");
    if (data.session) { $("registerForm").reset(); openApp(false, data.user); askPermission(); }
    else $("registerOk").textContent = "Account created. Open the link in the email we sent you, then log in.";
  };
  $("authTabs").onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    [...$("authTabs").children].forEach(x => x.setAttribute("aria-pressed", x === b));
    $("loginForm").hidden = b.dataset.tab !== "login"; $("registerForm").hidden = b.dataset.tab !== "register";
  };
  // Drawing on the login page: made-up candles, decoration only.
  {
    const ns = "http://www.w3.org/2000/svg", moves = [-22, 14, -30, -18, 26, -34, -12, 20, -38, -16, 24, -28, -40, 18, -26, -20];
    let y = 330;
    moves.forEach((m, i) => {
      const x = 30 + i * 36, up = m < 0, top = Math.min(y, y + m), g = document.createElementNS(ns, "g");
      const add = (n, at) => { const q = document.createElementNS(ns, n); for (const k in at) q.setAttribute(k, at[k]); g.append(q); };
      add("line", { x1: x + 11, x2: x + 11, y1: top - 14, y2: top + Math.abs(m) + 14 }); add("rect", { x, y: top, width: 22, height: Math.abs(m), rx: 3 });
      g.setAttribute("class", up ? "up" : "down"); $("scene").append(g); y += m;
    });
  }
  $("connectBtn").onclick = () => { $("cUrl").value = url; $("cKey").value = cfg.key; $("cSender").value = ""; $("cError").textContent = ""; $("connect").showModal(); };
  $("closeConnect").onclick = () => $("connect").close();
  $("connect").addEventListener("close", () => { $("cSender").value = ""; });
  $("connect").onclick = e => { if (e.target.readOnly) e.target.select(); };
  $("makeKey").onclick = async () => {
    const { data, error } = await db.rpc("create_sender_key");
    if (error) $("cError").textContent = error.message; else { $("cSender").value = data; $("cSender").select(); }
  };

  if (!db) showLogin();
  else {
    db.auth.getSession().then(({ data }) => data.session ? openApp(false, data.session.user) : showLogin());
    db.auth.onAuthStateChange(ev => { if (ev === "SIGNED_OUT" && !demo) showLogin(); });
  }
})();
