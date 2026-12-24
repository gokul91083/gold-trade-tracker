// Made-up prices and trades for the "sample data" view. Nothing here comes from a real account.
window.Demo = function () {
  let s = 42;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const move = k => (rnd() + rnd() + rnd() - 1.5) * k;
  const r2 = x => Math.round(x * 100) / 100;
  const now = () => Math.floor(Date.now() / 1000);
  const candles = [], deals = [{ ticket: 1, pos: 0, time: (now() - 9 * 86400) * 1000, type: 2, entry: 0, reason: 0, magic: 0, symbol: "", volume: 0, price: 0, profit: 10000, commission: 0, swap: 0, fee: 0 }];
  let price = 4000, ticket = 100, balance = 10000, pos = null, idle = 0, seq = 0, sent = 0, lastT = 0;
  const deal = (time, type, entry, reason, id, px, profit, magic) =>
    deals.push({ ticket: ++ticket, pos: id, time: time * 1000, type, entry, reason, magic, symbol: "XAUUSD", volume: 0.1, price: r2(px), profit: r2(profit), commission: 0, swap: 0, fee: 0 });

  function trade(t, wait) {
    if (pos) {
      const d = pos.type === 0 ? 1 : -1, tp = d * (price - pos.tp) >= 0, sl = d * (pos.sl - price) >= 0;
      if (tp || sl) {
        const px = tp ? pos.tp : pos.sl, pnl = r2(d * (px - pos.open) * 10);
        balance = r2(balance + pnl); deal(t, 1 - pos.type, 1, tp ? 5 : 4, pos.id, px, pnl, pos.magic); pos = null; idle = 0;
      }
    } else if (++idle > wait && rnd() < 0.1) {
      const type = rnd() < 0.5 ? 0 : 1, d = type ? -1 : 1, magic = rnd() < 0.7 ? 777101 : 777202;
      pos = { type, magic, open: r2(price + d * 0.1), sl: r2(price - d * 2.5), tp: r2(price + d * 4), id: ticket + 1, ticket: ticket + 1, symbol: "XAUUSD", volume: 0.1, time: t };
      deal(t, type, 0, 3, pos.id, pos.open, 0, magic);
    }
  }
  function tick(t, wait) {
    price += move(0.55);
    const m = t - t % 60, c = candles[candles.length - 1];
    if (!c || c[0] !== m) { const o = c ? c[4] : r2(price); candles.push([m, o, Math.max(o, r2(price)), Math.min(o, r2(price)), r2(price)]); }
    else { c[4] = r2(price); c[2] = Math.max(c[2], c[4]); c[3] = Math.min(c[3], c[4]); }
    trade(t, wait);
  }
  const end = now();
  for (let t = end - 4000 * 60; t < end; t += 10) tick(t, 250);

  return async function poll(login, afterSeq, afterT) {
    if (now() !== lastT) { lastT = now(); tick(lastT, 6); }
    if (pos) { pos.price = r2(price); pos.profit = r2((pos.type ? -1 : 1) * (price - pos.open) * 10); }
    while (sent < deals.length) deals[sent++].seq = ++seq;
    return { accounts: [0], login: 0, age: 0, deals: deals.filter(d => d.seq > afterSeq).map(d => ({ ...d })), candles: candles.filter(c => c[0] >= afterT).map(c => [...c]),
      state: { symbol: "XAUUSD", digits: 2, bid: r2(price - 0.1), ask: r2(price + 0.1), balance, equity: r2(balance + (pos ? pos.profit : 0)), currency: "USD", server: "Sample", mode: 0, algo: 1, positions: pos ? [{ ...pos }] : [] } };
  };
};
