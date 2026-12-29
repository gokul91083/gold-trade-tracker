// Turns MT5 "deals" (single buy/sell records) into finished trades and results.
(function () {
  const net = d => d.profit + d.commission + d.swap + d.fee;
  const NAMES = { 0: "Manual", 777101: "Sniper EA", 777202: "Rapid EA", 777303: "Best v3 EA", 777404: "Fast Scalper", 777505: "To EA" };
  const REASONS = { 0: "By hand", 1: "Phone app", 2: "Web", 3: "EA", 4: "Stop loss", 5: "Take profit", 6: "Margin call" };

  // balance = account balance now. Returns finished trades, oldest first.
  function trades(deals, balance) {
    const list = [...deals].sort((a, b) => a.time - b.time || a.ticket - b.ticket);
    // Work out the balance before the first record, so growth is right even if history is cut short.
    let bal = balance - list.reduce((s, d) => s + (d.type === 3 ? 0 : net(d)), 0);
    const open = new Map(), done = [];
    for (const d of list) {
      if (d.type !== 3) bal += net(d);
      if (d.type > 1) continue;                       // deposits, withdrawals, charges
      const side = d.type === 0 ? 1 : -1;
      let t = open.get(d.pos), extra = 0;
      if (!t) {
        if (d.entry !== 0) continue;                  // its opening is older than the history we have
        t = begin(d, side, d.volume);
        open.set(d.pos, t);
      } else if (side === t.side) {                   // added to the same position
        t.entrySum += d.price * d.volume; t.inVol += d.volume; t.left += d.volume;
      } else {
        const part = Math.min(d.volume, t.left);
        extra = d.volume - part;
        t.exitSum += d.price * part; t.outVol += part; t.left -= part;
        t.close = d.time; t.reason = d.reason;
      }
      t.pnl += net(d);
      if (t.left < 1e-9) {
        t.balanceAfter = bal;
        t.entry = t.entrySum / t.inVol; t.exit = t.exitSum / t.outVol;
        done.push(t); open.delete(d.pos);
        if (d.entry === 2 && extra > 1e-9) open.set(d.pos, begin(d, side, extra));   // reversed position
      }
    }
    return done;
  }
  const begin = (d, side, vol) => ({ id: d.pos, side, symbol: d.symbol, magic: d.magic, start: d.time,
    entrySum: d.price * vol, exitSum: 0, inVol: vol, outVol: 0, left: vol, pnl: 0 });

  function summary(list) {
    let win = 0, loss = 0, even = 0, gain = 0, lost = 0, f = 1, peak = 1, dd = 0;
    const curve = [];
    for (const t of list) {
      const p = Math.round(t.pnl * 100) / 100;
      if (p > 0) { win++; gain += p; } else if (p < 0) { loss++; lost -= p; } else even++;
      const before = t.balanceAfter - t.pnl;
      if (before > 0) f *= 1 + t.pnl / before;
      peak = Math.max(peak, f); dd = Math.max(dd, 1 - f / peak);
      curve.push({ time: t.close, value: (f - 1) * 100 });
    }
    return { total: list.length, win, loss, even, profit: gain - lost, winRate: list.length ? 100 * win / list.length : null,
      factor: lost > 0 ? gain / lost : null, growth: list.length ? (f - 1) * 100 : null, drawdown: dd * 100, curve };
  }
  window.Stats = { names: Object.keys(NAMES).map(Number), trades, summary, net, who: m => NAMES[m] || "EA " + m, why: r => REASONS[r] || "Other" };
})();
