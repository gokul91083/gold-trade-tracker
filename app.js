(function () {
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const cfg = window.CONFIG || {};
  const ready = /^https:\/\/[a-z0-9-]+\.supabase\.co/.test(cfg.url || "") && !!cfg.key && !/^sb_secret_/.test(cfg.key);
  const url = ready ? cfg.url.match(/^https:\/\/[a-z0-9-]+\.supabase\.co/)[0] : "";
  const db = ready ? supabase.createClient(url, cfg.key) : null;

  let source = null, demo = false, timer = 0, run = 0;
  let deals, candles, seq, state, login, first, shown = 30, tf = 60, alertsOn = false, audio, charts, statsKey;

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
    $("loginBtn").disabled = !ready;
  }
  function openApp(isDemo) {
    demo = isDemo;
    if (demo) source = Demo();
    else source = async (l, s, t) => {
      const { data, error } = await db.rpc("poll", { p_login: l, p_seq: s, p_t: t });
      if (error) throw error;
      return data;
    };
    $("login").hidden = true; $("app").hidden = false;
    $("sampleBanner").hidden = !demo; $("connectBtn").hidden = demo; $("exitBtn").textContent = demo ? "Leave sample" : "Log out";
    $("feed").replaceChildren(el("li", "New trades will appear here.", "muted"));
    if (!charts) makeCharts();
    reset(null);
  }
  function reset(l) {
    run++; clearTimeout(timer);
    deals = new Map(); candles = new Map(); seq = 0; state = null; login = l; first = true; statsKey = "";
    // wipe everything on screen, so nobody sees the previous user's or account's numbers
    for (const x of ["tiles", "rows", "positions"]) $(x).replaceChildren();
    for (const x of ["quote", "tradeCount", "ohlc", "growthRead", "dailyRead"]) $(x).textContent = "";
    $("chartTitle").textContent = "Live chart"; $("moreBtn").hidden = true;
    $("status").className = "pill"; $("status").textContent = "Loading";
    charts.lines.forEach(x => charts.candles.removePriceLine(x)); charts.lines = []; charts.markers.setMarkers([]);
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
    if (!first) fresh.filter(d => d.type < 2).sort((a, b) => a.time - b.time).forEach(announce);
    if (loading) return true;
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
  function announce(d) {
    const opening = d.entry === 0, side = d.type === 0 ? "BUY" : "SELL";
    const p = Stats.net(d);
    const title = opening ? side + " opened" : (p > 0 ? "Profit " : p < 0 ? "Loss " : "Closed ") + money(p, true);
    const text = d.volume + " " + d.symbol + " at " + d.price.toFixed(state.digits) + " · " + (opening ? Stats.who(d.magic) : Stats.why(d.reason));
    const li = el("li"); li.append(el("b", title), el("small", text + " · " + when(d.time)));
    if ($("feed").querySelector(".muted")) $("feed").replaceChildren();
    $("feed").prepend(li); while ($("feed").children.length > 50) $("feed").lastChild.remove();
    const toast = el("div", null, "toast"); toast.append(el("b", title), el("div", text));
    $("toasts").append(toast); setTimeout(() => toast.remove(), 7000);
    if (!alertsOn) return;
    beep(opening ? 660 : p > 0 ? 880 : 330);
    try { if (window.Notification && Notification.permission === "granted") new Notification((demo ? "[SAMPLE] " : "") + title, { body: text }); } catch (e) { /* phones: page alert only */ }
  }
  function beep(f) {
    if (!audio) return;
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = f; g.gain.setValueAtTime(0.15, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.4);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.4);
  }
  $("alertsBtn").onclick = async () => {
    alertsOn = !alertsOn;
    $("alertsBtn").textContent = alertsOn ? "Alerts are on" : "Turn on alerts"; $("alertsBtn").setAttribute("aria-pressed", alertsOn);
    if (!alertsOn) return;
    audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); beep(660);
    try { if (window.Notification && Notification.permission === "default") await Notification.requestPermission(); } catch (e) { /* not supported */ }
  };

  // ---------- charts ----------
  function makeCharts() {
    const L = LightweightCharts, all = [];
    const make = (id, time) => {
      const c = L.createChart($(id), { autoSize: true, timeScale: { timeVisible: time, rightOffset: time ? 6 : 1, maxBarSpacing: time ? 0 : 28 }, rightPriceScale: { borderVisible: false } });
      all.push(c); return c;
    };
    const price = make("chart", true), growth = make("growth", true), daily = make("daily", false);
    charts = {
      price, growth, daily,
      candles: price.addSeries(L.CandlestickSeries, { borderVisible: false }),
      line: growth.addSeries(L.LineSeries, { lineWidth: 2, priceLineVisible: false, priceFormat: { type: "custom", formatter: v => v.toFixed(2) + "%", minMove: 0.01 } }),
      bars: daily.addSeries(L.HistogramSeries, { priceLineVisible: false, lastValueVisible: false }),
      lines: [], key: ""
    };
    charts.zero = charts.line.createPriceLine({ price: 0, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    charts.markers = L.createSeriesMarkers(charts.candles, []);
    const paint = () => {
      const o = { layout: { background: { color: css("--card") }, textColor: css("--ink2") }, grid: { vertLines: { visible: false }, horzLines: { color: css("--line") } }, timeScale: { borderColor: css("--line") } };
      all.forEach(c => c.applyOptions(o));
      charts.candles.applyOptions({ upColor: css("--up"), downColor: css("--down"), wickUpColor: css("--up"), wickDownColor: css("--down") });
      charts.line.applyOptions({ color: css("--accent") }); charts.zero.applyOptions({ color: css("--ink2") });
      charts.key = statsKey = ""; if (state) { drawChart(); drawStats(); }
    };
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint); paint();
    const day = t => new Date(t * 1000).toLocaleString([], { timeZone: "UTC", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    price.subscribeCrosshairMove(p => { const v = p.seriesData.get(charts.candles); $("ohlc").textContent = v ? day(p.time) + "  Open " + v.open + "  High " + v.high + "  Low " + v.low + "  Close " + v.close : ""; });
    growth.subscribeCrosshairMove(p => { const v = p.seriesData.get(charts.line); $("growthRead").textContent = v ? day(p.time) + "  " + pct(v.value) : ""; });
    daily.subscribeCrosshairMove(p => { const v = p.seriesData.get(charts.bars); $("dailyRead").textContent = v ? new Date(p.time * 1000).toLocaleDateString([], { timeZone: "UTC", day: "2-digit", month: "short" }) + "  " + money(v.value, true) : ""; });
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

    const from = Math.min(...candles.keys()) * 1000, marks = [];
    const at = ms => { const s = Math.floor(ms / 1000); return local(s - s % tf); };
    for (const d of deals.values()) if (d.type < 2 && d.symbol === state.symbol && d.time >= from) {
      const buy = d.type === 0, p = Stats.net(d);
      marks.push(d.entry === 0
        ? { time: at(d.time), position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: css("--accent"), text: buy ? "Buy" : "Sell" }
        : { time: at(d.time), position: buy ? "belowBar" : "aboveBar", shape: "circle", color: css(p >= 0 ? "--up" : "--down"), text: (p > 0 ? "+" : p < 0 ? "−" : "") + Math.abs(p).toFixed(2) });
    }
    charts.markers.setMarkers(marks.sort((a, b) => a.time - b.time));
    charts.lines.forEach(l => charts.candles.removePriceLine(l)); charts.lines = [];
    for (const p of state.positions) if (p.symbol === state.symbol)
      for (const [v, title, color, style] of [[p.open, p.type ? "Sell" : "Buy", "--accent", 0], [p.sl, "Stop", "--down", 2], [p.tp, "Target", "--up", 2]])
        if (v > 0) charts.lines.push(charts.candles.createPriceLine({ price: v, title, color: css(color), lineStyle: style, lineWidth: 1 }));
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
    const equity = "Equity " + money(state.equity);
    if (key === statsKey) return void ($("tiles").lastChild.lastChild.textContent = equity);
    statsKey = key;
    const magics = [...new Set([...deals.values()].filter(d => d.type < 2 && d.entry === 0).map(d => d.magic))].sort((a, b) => a - b);
    const chosen = $("magic").value;
    options($("magic"), [["all", "Everything"], ...magics.map(m => [m, Stats.who(m)])], chosen);
    if (!$("magic").value) $("magic").value = "all";
    const list = filtered(), s = Stats.summary(list);
    const tile = (name, value, note, cls) => { const d = el("div", null, "tile"); d.append(el("span", name), el("b", value, cls)); if (note) d.append(el("small", note)); return d; };
    $("tiles").replaceChildren(
      tile("Trades finished", s.total, s.even ? s.even + " break-even" : ""),
      tile("Winning trades", s.win), tile("Losing trades", s.loss),
      tile("Win rate", s.winRate == null ? "–" : s.winRate.toFixed(1) + "%"),
      tile("Net profit", money(s.profit, true).replace(/ \S*$/, ""), state.currency + ", after fees", tone(s.profit)),
      tile("Growth", s.growth == null ? "–" : pct(s.growth), "deposits not counted", tone(s.growth)),
      tile("Biggest drop", s.total ? s.drawdown.toFixed(2) + "%" : "–", "from a high point"),
      tile("Profit factor", s.factor == null ? "–" : s.factor.toFixed(2), "above 1 makes money"),
      tile("Balance", money(state.balance).replace(/ \S*$/, ""), equity));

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
    if (!rows.length) { const tr = el("tr"), td = el("td", "No finished trades for this choice yet.", "muted"); td.colSpan = 9; tr.append(td); $("rows").append(tr); }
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
    const { error } = await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
    $("loginBtn").disabled = false; $("password").value = "";
    if (error) $("loginError").textContent = error.message; else openApp(false);
  };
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
    db.auth.getSession().then(({ data }) => data.session ? openApp(false) : showLogin());
    db.auth.onAuthStateChange(ev => { if (ev === "SIGNED_OUT" && !demo) showLogin(); });
  }
})();
