// BTC Ledger bot: EMA(12/26) trend-follower with a 12-hour regime filter and a
// 3% trailing stop. One file, no imports, erasable TypeScript (node 22 runs it
// as it is). Deterministic: no randomness, no clock, no network, no stderr.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH"|"SOL"|"RAY","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
//     One line per asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Any other answer counts as a hold.
//   - Read lines until end of input, then exit.
//
// Strategy (see STRATEGY.md for the full reasoning):
//   - Per asset, EMA(12) and EMA(26) of closes, seeded at the first close.
//   - Buy 20% of total holdings when fast EMA > slow EMA by > 0.3% AND the
//     close is above the close 48 steps ago (~12 h: the medium-term trend is
//     up). Both filters must pass, so flat/choppy markets mostly stay in BTC.
//   - Sell 100% when holding and either the close falls 3% below the peak
//     close since entry (trailing stop) or the fast EMA crosses back below
//     the slow EMA. Exits are always whole positions, back to BTC.
//   - A shadow ledger (BigInt, same formulas as the replay) tracks the BTC
//     balance, positions and pending fills exactly, so a buy is only sent
//     when the BTC balance can cover its spend: no rejected orders, and the
//     held/pending flags never desync from the replay.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;
const FEE_NUM = 9970n; // 0.3% fee: afterFee(x) = floor(x * 9970 / 10000)
const FEE_DEN = 10000n;

const FAST_N = 12;
const SLOW_N = 26;
const FAST_A = 2 / (FAST_N + 1);
const SLOW_A = 2 / (SLOW_N + 1);
const CROSS_THR = 1.003; // fast EMA must beat slow EMA by > 0.3%
const TRAIL_STOP = 0.97; // sell when close < 97% of peak close since entry
const BUY_PCT = 20;
const SELL_PCT = 100;
const MIN_CLOSES = 49; // need 48 steps of history for the regime filter
const HOLD = { action: 'hold' } as const;

const value = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;
const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  /** A buy's spend (pBTC), or a sell's quantity (10^-12 units). */
  amount: bigint;
}

interface AssetView {
  closes: number[];
  emaFast: number;
  emaSlow: number;
  held: boolean;
  pending: Pending | null;
  /** Entry fill open (pBTC per unit), as a float; null when flat. */
  entry: number | null;
  /** Highest close since entry (float); null when flat. */
  peak: number | null;
  qty: bigint;
  latest: bigint;
}

const views = new Map<string, AssetView>();
let btc = START_PBTC;
/** Spend of buy orders decided but not yet filled. */
let waitingBuys = 0n;

function viewOf(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) {
    v = { closes: [], emaFast: 0, emaSlow: 0, held: false, pending: null, entry: null, peak: null, qty: 0n, latest: 0n };
    views.set(asset, v);
  }
  return v;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function equity(): bigint {
  let e = btc;
  for (const v of views.values()) if (v.qty > 0n) e += value(v.qty, v.latest);
  return e;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the
 * replay: not JSON, a price that is not a U64 decimal of at most 20 digits,
 * a zero price, an unknown asset) is answered hold, so it stays in lockstep
 * whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' || asset === 'BTC' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' || typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)
  ) return HOLD;
  const o = BigInt(open);
  const k = BigInt(close);
  if (o === 0n || k === 0n) return HOLD;

  const v = viewOf(asset as string);
  const tN = t as number;

  // The order decided on this asset's previous line filled at this candle's
  // open only when this is the very next step; otherwise it was rejected
  // (no candle at the next step) and nothing changed.
  if (v.pending !== null) {
    const p = v.pending;
    v.pending = null;
    // Whether it fills now or was rejected (no candle at the next step), it
    // no longer waits: release its reserved spend either way.
    if (p.side === 'buy') waitingBuys -= p.amount;
    if (tN === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const q = (afterFee(p.amount) * PBTC) / o;
        if (q > 0n) {
          btc -= p.amount;
          v.qty += q;
          v.held = true;
          v.entry = Number(o);
          v.peak = Number(o);
        }
      } else {
        const gross = value(p.amount, o);
        btc += afterFee(gross);
        v.qty -= p.amount;
        v.held = false;
        v.entry = null;
        v.peak = null;
      }
    }
  }

  // This line's close is the latest mark, and feeds the EMAs.
  v.latest = k;
  const cf = Number(k);
  v.closes.push(cf);
  if (v.closes.length === 1) {
    v.emaFast = cf;
    v.emaSlow = cf;
  } else {
    v.emaFast = FAST_A * cf + (1 - FAST_A) * v.emaFast;
    v.emaSlow = SLOW_A * cf + (1 - SLOW_A) * v.emaSlow;
  }

  if (v.held) {
    if (v.peak !== null && cf > v.peak) v.peak = cf;
    // Trailing stop first, then the EMA cross back down. Either exits whole.
    if ((v.peak !== null && cf < v.peak * TRAIL_STOP) || v.emaFast < v.emaSlow) {
      v.pending = { side: 'sell', t: tN, amount: v.qty };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }

  // Flat: buy only on a confirmed uptrend (EMA cross + 12 h return positive).
  if (v.closes.length < MIN_CLOSES) return HOLD;
  if (v.emaFast > v.emaSlow * CROSS_THR && cf > v.closes[v.closes.length - 49]) {
    const e = equity();
    const spend = (e * BigInt(BUY_PCT)) / 100n;
    if (spend > btc - waitingBuys) return HOLD;
    waitingBuys += spend;
    v.pending = { side: 'buy', t: tN, amount: spend };
    return { action: 'buy', pct: BUY_PCT };
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
