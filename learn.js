const fs = require("fs");
const API_1M = "https://draw.ar-lottery01.com/WinGo/WinGo_1M/GetHistoryIssuePage.json?pageNo=1&pageSize=100";

function defaultBrain() {
  return {
    learnedRounds: 0, mindWins: 0, mindLosses: 0, mindJackpots: 0, currentLevel: 1, consecutiveLosses: 0, lastLearnedIssue: "",
    weights: { core_1: 1.15, core_2: 1.10, core_3: 1.05, core_4: 1.12 },
    stats: {
      core_1: { name: "CORE-1 (Balanced AI)", w: 0, l: 0, jp: 0, streak: 0 },
      core_2: { name: "CORE-2 (Trend AI)",    w: 0, l: 0, jp: 0, streak: 0 },
      core_3: { name: "CORE-3 (Pattern AI)",  w: 0, l: 0, jp: 0, streak: 0 },
      core_4: { name: "CORE-4 (1M Cycle AI)", w: 0, l: 0, jp: 0, streak: 0 }
    },
    digitBigProb: Array.from({ length: 10 }, () => ({ b: 1, s: 1 })),
    pairBigProb: { BB: { b: 1, s: 1 }, BS: { b: 1, s: 1 }, SB: { b: 1, s: 1 }, SS: { b: 1, s: 1 } },
    customLogics: [], lessons: []
  };
}

function pickPoolNums(newestFirst, size) {
  const pool = size === "BIG" ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
  const freq = new Map(pool.map(d => [d, 0]));
  const span = Math.min(30, newestFirst.length);
  for (let i = 0; i < span; i++) {
    const d = newestFirst[i];
    if (freq.has(d)) freq.set(d, freq.get(d) + Math.pow(1.18, span - i));
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]);
}

function runCore1(newestFirst) {
  const numbers = newestFirst.slice().reverse();
  if (numbers.length < 8) {
    const sz = newestFirst[0] >= 5 ? "SMALL" : "BIG";
    return { size: sz, nums: pickPoolNums(newestFirst, sz), conf: 58 };
  }
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const logit = p => Math.log(p / (1 - p));
  const sigmoid = x => 1 / (1 + Math.exp(-x));
  const sum = a => a.reduce((acc, v) => acc + v, 0);
  const norm = a => { const s = sum(a); return a.map(x => x / s); };
  const softmax = lw => { const m = Math.max(...lw), e = lw.map(l => Math.exp(l - m)), s = sum(e); return e.map(x => x / s); };
  const freqShort = s => { const w = s.slice(-30); return (sum(w) + 3) / (w.length + 6); };
  const momentum = s => { const w = s.slice(-12); let n = 1, d = 2; for (let i = 0; i < w.length; i++) { const wt = Math.pow(0.5, (w.length - 1 - i) / 3); n += wt * w[i]; d += wt; } return n / d; };
  const markov = (s, k) => {
    const w = s.slice(-80); if (w.length <= k + 1) return 0.5;
    const ctx = w.slice(-k); let c = 0, b = 0;
    for (let i = k; i < w.length; i++) { let ok = true; for (let j = 0; j < k; j++) if (w[i - k + j] !== ctx[j]) { ok = false; break; } if (ok) { c++; b += w[i]; } }
    return (b + 1.5) / (c + 3);
  };
  const patternMemory = s => {
    const w = s.slice(-100); let num = 0, den = 0;
    for (const m of [2, 3, 4]) {
      if (w.length <= m + 1) continue;
      const tail = w.slice(-m); let b = 0, c = 0;
      for (let i = m; i < w.length; i++) { let ok = true; for (let j = 0; j < m; j++) if (w[i - m + j] !== tail[j]) { ok = false; break; } if (ok) { const wt = Math.pow(0.5, (w.length - 1 - i) / 25); c += wt; b += wt * w[i]; } }
      const p = (b + 1.5) / (c + 3), tr = c / (c + 3); num += m * tr * p; den += m * tr;
    }
    return (num + 0.25) / (den + 0.5);
  };
  const streakHazard = s => {
    const w = s.slice(-150); if (w.length < 8) return 0.5;
    const runs = []; let len = 1;
    for (let i = 1; i < w.length; i++) { if (w[i] === w[i - 1]) len++; else { runs.push(len); len = 1; } }
    const k = len, cur = w[w.length - 1]; let r = 0, c = 0;
    for (const x of runs) { if (x >= k) r++; if (x >= k + 1) c++; }
    let pc = (c + 1) / (r + 2); if (k >= 3) pc = Math.min(pc, 0.32);
    return cur ? pc : 1 - pc;
  };
  const meanRev = s => {
    const r = s.slice(-8); if (r.length < 4) return 0.5;
    const rate = sum(r) / r.length, z = (rate - 0.5) / Math.sqrt(0.25 / r.length);
    return clamp(0.5 - 0.22 * Math.tanh(z / 1.2), 0.12, 0.88);
  };
  const SIZE_SIGS = [freqShort, momentum, s => markov(s, 1), s => markov(s, 2), patternMemory, streakHazard, meanRev];
  const digitFreq = n => { const c = new Array(10).fill(1); for (const x of n.slice(-60)) c[x]++; return norm(c); };
  const digitHeat = n => { const w = n.slice(-24), c = new Array(10).fill(0.6); for (let i = 0; i < w.length; i++) c[w[i]] += Math.pow(0.5, (w.length - 1 - i) / 7); return norm(c); };
  const digitTrans = n => { const w = n.slice(-120), last = w[w.length - 1], c = new Array(10).fill(0.5); for (let i = 1; i < w.length; i++) if (w[i - 1] === last) c[w[i]]++; return norm(c); };
  const digitGap = n => { const g = new Array(10).fill(-1); for (let i = n.length - 1; i >= 0; i--) if (g[n[i]] < 0) g[n[i]] = n.length - 1 - i; return norm(g.map(x => 1 + Math.min(x < 0 ? 30 : x, 30) / 8)); };
  const NUM_SIGS = [digitFreq, digitHeat, digitTrans, digitGap];

  const seq = numbers.map(n => n >= 5 ? 1 : 0);
  const start = Math.max(Math.min(15, Math.max(5, Math.floor(numbers.length / 2))), numbers.length - 40);
  const sLog = new Array(SIZE_SIGS.length).fill(0), nLog = new Array(NUM_SIGS.length).fill(0);
  let steps = 0, sizeHits = 0;

  for (let t = start; t < numbers.length; t++) {
    const sH = seq.slice(0, t), nH = numbers.slice(0, t), y = seq[t], yd = numbers[t];
    const ps = SIZE_SIGS.map(fn => clamp(fn(sH), 0.05, 0.95)), ds = NUM_SIGS.map(fn => fn(nH)), sw = softmax(sLog);
    let x = 0; for (let j = 0; j < ps.length; j++) x += sw[j] * logit(ps[j]);
    steps++; if ((sigmoid(x) >= 0.5 ? 1 : 0) === y) sizeHits++;
    for (let j = 0; j < ps.length; j++) sLog[j] = clamp(0.9 * (sLog[j] + 0.35 * (Math.log(y ? ps[j] : 1 - ps[j]) - Math.log(0.5))), -2.2, 2.2);
    for (let j = 0; j < ds.length; j++) nLog[j] = clamp(0.9 * (nLog[j] + 0.35 * (Math.log(ds[j][yd]) - Math.log(0.1))), -2.2, 2.2);
  }

  const sw = softmax(sLog), nw = softmax(nLog), ps = SIZE_SIGS.map(fn => clamp(fn(seq), 0.05, 0.95));
  let x = 0; for (let j = 0; j < ps.length; j++) x += sw[j] * logit(ps[j]);
  const pRaw = sigmoid(x), shrink = clamp(0.55 + (((sizeHits + 8) / (steps + 16)) - 0.5) * 3, 0.4, 1);
  const pBig = 0.5 + (pRaw - 0.5) * shrink, big = pBig >= 0.5, size = big ? "BIG" : "SMALL";
  const mix = new Array(10).fill(0);
  NUM_SIGS.forEach((fn, j) => { const d = fn(numbers); for (let k = 0; k < 10; k++) mix[k] += nw[j] * d[k]; });
  const ranked = (big ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4]).sort((a, b) => mix[b] - mix[a]);
  return { size, nums: ranked.slice(0, 2), conf: Math.round((big ? pBig : 1 - pBig) * 100) };
}

function runCore2(newestFirst) {
  const n = newestFirst.length, sizes = newestFirst.map(x => x >= 5 ? "BIG" : "SMALL");
  let bigW = 0, smallW = 0, lb = Math.min(15, n);
  for (let i = 0; i < lb; i++) { const wt = Math.pow(1.3, lb - i); if (newestFirst[i] >= 5) bigW += wt; else smallW += wt; }
  const aiDir = bigW >= smallW ? "BIG" : "SMALL";
  let streakLen = 1, streakDir = sizes[0];
  for (let i = 1; i < Math.min(10, n); i++) { if (sizes[i] === streakDir) streakLen++; else break; }
  const trendDir = streakLen >= 2 ? streakDir : aiDir;
  let alt = 0, span = Math.min(10, n - 1);
  for (let i = 0; i < span; i++) if (sizes[i] !== sizes[i + 1]) alt++;
  const patternDir = (span > 0 && alt / span >= 0.5) ? (sizes[0] === "BIG" ? "SMALL" : "BIG") : streakDir;
  const size = [aiDir, trendDir, patternDir].filter(v => v === "BIG").length >= 2 ? "BIG" : "SMALL";
  return { size, nums: pickPoolNums(newestFirst, size), conf: Math.round((Math.max(bigW, smallW) / Math.max(1e-6, bigW + smallW)) * 100) };
}

function runCore3(newestFirst) {
  const DIGIT_MAP = { 0: "BIG", 1: "SMALL", 2: "BIG", 3: "BIG", 4: "SMALL", 5: "SMALL", 6: "BIG", 7: "BIG", 8: "SMALL", 9: "SMALL" };
  const MODES = ["REVERSAL", "TREND", "PATTERN", "MOMENTUM", "ALT", "STREAK", "FREQ", "FOREST"];
  const history = newestFirst.length ? newestFirst : [7, 2, 5, 1, 8, 3, 6, 4, 9, 0];
  const sizes = history.map(n => n >= 5 ? "BIG" : "SMALL"), last = history[0], lastSize = sizes[0];
  let dirA;
  if (history.length < 12) dirA = lastSize === "BIG" ? "SMALL" : "BIG";
  else {
    const ss = sizes.slice(0, 12).reverse().map(n => n[0]).join("");
    if (ss.endsWith("BBBBBB")) dirA = "BIG";
    else if (ss.endsWith("SSSSSS")) dirA = "SMALL";
    else if (ss.endsWith("BSBSBS") || ss.endsWith("SBSBSB")) dirA = ss.endsWith("B") ? "SMALL" : "BIG";
    else if (ss.endsWith("BBSS") || ss.endsWith("SSBB")) dirA = ss.endsWith("S") ? "BIG" : "SMALL";
    else {
      const big10 = sizes.slice(0, 10).filter(x => x === "BIG").length;
      if (big10 >= 8) dirA = "SMALL";
      else if (10 - big10 >= 8) dirA = "BIG";
      else {
        const m = MODES[(history[0] + history[1] + history[2]) % MODES.length];
        if (m === "TREND") dirA = sizes.slice(0, 5).filter(x => x === "BIG").length >= 3 ? "BIG" : "SMALL";
        else if (m === "FREQ") dirA = big10 >= 5 ? "BIG" : "SMALL";
        else dirA = lastSize === "BIG" ? "SMALL" : "BIG";
      }
    }
  }
  const rRatio = sizes.slice(0, 6).filter(s => s === "BIG").length / Math.min(6, sizes.length);
  let streak = 1; for (let i = 1; i < sizes.length; i++) { if (sizes[i] === sizes[0]) streak++; else break; }
  const dirB = streak >= 3 ? sizes[0] : (rRatio > 0.65 ? "BIG" : rRatio < 0.35 ? "SMALL" : (history.slice(0, 5).reduce((a, b) => a + b, 0) / Math.min(5, history.length) >= 4.5 ? "BIG" : "SMALL"));
  const votes = [dirA, dirB, DIGIT_MAP[last] || "BIG"];
  const size = votes.filter(v => v === "BIG").length >= 2 ? "BIG" : "SMALL";
  return { size, nums: pickPoolNums(history, size), conf: votes.filter(v => v === size).length === 3 ? 86 : 69 };
}

function runCore4(newestFirst, brain) {
  const n = newestFirst.length, last = newestFirst[0], sizes = newestFirst.map(x => x >= 5 ? "B" : "S");
  const dStat = brain.digitBigProb[last] || { b: 1, s: 1 };
  let pBig = dStat.b / (dStat.b + dStat.s);
  if (n >= 2) {
    const pStat = brain.pairBigProb[sizes[1] + sizes[0]] || { b: 1, s: 1 };
    pBig = 0.55 * (pStat.b / (pStat.b + pStat.s)) + 0.45 * pBig;
  }
  if (n >= 10) {
    const tail3 = sizes[2] + sizes[1] + sizes[0]; let hits = 0, bigNext = 0;
    for (let i = 1; i <= Math.min(60, n - 1) - 2; i++) {
      if (sizes[i + 2] + sizes[i + 1] + sizes[i] === tail3) { hits++; if (sizes[i - 1] === "B") bigNext++; }
    }
    pBig = 0.6 * pBig + 0.4 * ((bigNext + 1.5) / (hits + 3));
  }
  let streak = 1; for (let i = 1; i < Math.min(8, n); i++) { if (sizes[i] === sizes[0]) streak++; else break; }
  if (streak >= 3) pBig = sizes[0] === "B" ? Math.max(pBig, 0.62) : Math.min(pBig, 0.38);
  let flips = 0, fSpan = Math.min(5, n - 1);
  for (let i = 0; i < fSpan; i++) if (sizes[i] !== sizes[i + 1]) flips++;
  if (fSpan >= 4 && flips >= 4) pBig = sizes[0] === "B" ? Math.min(pBig, 0.38) : Math.max(pBig, 0.62);
  const size = pBig >= 0.5 ? "BIG" : "SMALL", pool = size === "BIG" ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
  const gap = Array(10).fill(30);
  for (let i = 0; i < Math.min(30, n); i++) if (gap[newestFirst[i]] === 30) gap[newestFirst[i]] = i;
  const nums = pool.slice().sort((a, b) => gap[b] - gap[a]).slice(0, 2);
  return { size, nums, conf: Math.min(93, Math.max(54, Math.round(Math.max(pBig, 1 - pBig) * 100))) };
}

function learnStep(historyBefore, actualDigit, issue, brain) {
  const actualSize = actualDigit >= 5 ? "BIG" : "SMALL";
  const outs = { core_1: runCore1(historyBefore), core_2: runCore2(historyBefore), core_3: runCore3(historyBefore), core_4: runCore4(historyBefore, brain) };

  let bigScore = 0, smallScore = 0;
  const inRecovery = (brain.consecutiveLosses || 0) >= 2;
  Object.entries(outs).forEach(([id, res]) => {
    const w = brain.weights[id] ?? 1.0, streak = brain.stats[id]?.streak ?? 0;
    const hotBoost = inRecovery ? (streak > 0 ? 2.4 : 0.35) : (streak <= -3 ? 0.35 : 1.0);
    const sc = w * hotBoost * ((res.conf || 65) / 100);
    if (res.size === "BIG") bigScore += sc; else smallScore += sc;
  });
  let ensSize = bigScore >= smallScore ? "BIG" : "SMALL";

  const latestSide = historyBefore[0] >= 5 ? "BIG" : "SMALL";
  let dragonLen = 1;
  for (let i = 1; i < Math.min(8, historyBefore.length); i++) {
    if ((historyBefore[i] >= 5 ? "BIG" : "SMALL") === latestSide) dragonLen++; else break;
  }
  if (dragonLen >= 3 && (brain.consecutiveLosses || 0) >= 1 && ensSize !== latestSide) ensSize = latestSide;

  const pool = ensSize === "BIG" ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
  const dScore = new Map(pool.map(d => [d, 0]));
  Object.entries(outs).forEach(([id, res]) => {
    const w = brain.weights[id] ?? 1.0;
    res.nums.forEach((d, idx) => { if (dScore.has(d)) dScore.set(d, dScore.get(d) + (idx === 0 ? 2 : 1.2) * w); });
  });
  const ensNums = [...dScore.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]);

  const ensJp = ensNums.includes(actualDigit), ensWin = ensSize === actualSize;
  if (ensJp) { brain.mindJackpots++; brain.mindWins++; brain.consecutiveLosses = 0; brain.currentLevel = 1; }
  else if (ensWin) { brain.mindWins++; brain.consecutiveLosses = 0; brain.currentLevel = 1; }
  else { brain.mindLosses++; brain.consecutiveLosses = (brain.consecutiveLosses || 0) + 1; brain.currentLevel = brain.currentLevel >= 3 ? 1 : brain.currentLevel + 1; }

  const winners = [], losers = [];
  Object.entries(outs).forEach(([id, out]) => {
    const st = brain.stats[id]; let w = brain.weights[id] ?? 1.0;
    const hitSize = out.size === actualSize, hitNum = out.nums.includes(actualDigit);
    if (hitNum) st.jp++;
    if (hitSize || hitNum) {
      st.w++; st.streak = st.streak >= 0 ? st.streak + 1 : 1;
      w = Math.min(3.5, +(w * (ensWin ? 1.07 : 1.12) + (hitNum ? 0.05 : 0.02)).toFixed(3));
      winners.push(id.toUpperCase());
    } else {
      st.l++; st.streak = st.streak <= 0 ? st.streak - 1 : -1;
      w = Math.max(0.15, +(w * (ensWin ? 0.90 : 0.84) - 0.02).toFixed(3));
      losers.push(id.toUpperCase());
    }
    brain.weights[id] = w;
  });

  const prevDigit = historyBefore[0];
  brain.digitBigProb[prevDigit].b = brain.digitBigProb[prevDigit].b * 0.96 + (actualSize === "BIG" ? 1 : 0);
  brain.digitBigProb[prevDigit].s = brain.digitBigProb[prevDigit].s * 0.96 + (actualSize === "SMALL" ? 1 : 0);
  if (historyBefore.length >= 2) {
    const pair = (historyBefore[1] >= 5 ? "B" : "S") + (prevDigit >= 5 ? "B" : "S");
    brain.pairBigProb[pair].b = brain.pairBigProb[pair].b * 0.96 + (actualSize === "BIG" ? 1 : 0);
    brain.pairBigProb[pair].s = brain.pairBigProb[pair].s * 0.96 + (actualSize === "SMALL" ? 1 : 0);
  }
  brain.learnedRounds++; brain.lastLearnedIssue = issue;
  brain.lessons.unshift(`#${issue.slice(-4)} (${actualDigit} ${actualSize}): +${winners.join(",")} | -${losers.join(",")}`);
  if (brain.lessons.length > 25) brain.lessons.length = 25;
}

(async () => {
  let brain = defaultBrain();
  if (fs.existsSync("brain.json")) {
    try { const s = JSON.parse(fs.readFileSync("brain.json", "utf8")); brain = Object.assign(defaultBrain(), s.brain || s); } catch (_) {}
  }
    try {
    const response = await fetch(`${API_1M}&ts=${Date.now()}`, {
      method: "GET",
      headers: {
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; AI-Mind/1.0)",
        "Referer": "https://draw.ar-lottery01.com/",
        "Origin": "https://draw.ar-lottery01.com"
      },
      signal: AbortSignal.timeout(15000)
    });

    const responseText = await response.text();

    if (!response.ok) {
      console.error("API STATUS:", response.status);
      console.error("API RESPONSE:", responseText.slice(0, 1000));
      throw new Error(`HTTP ${response.status}`);
    }

    let json;
    try {
      json = JSON.parse(responseText);
    } catch {
      throw new Error("API returned invalid JSON");
    }

    const list = json?.data?.list;
    if (!Array.isArray(list) || !list.length) throw new Error("Empty list");

    const seen = new Set(), draws = [];
    for (const item of list) {
      const issue = String(item?.issueNumber ?? "").trim(), numRaw = String(item?.number ?? "").trim();
      if (!/^\d{8,24}$/.test(issue) || !/^\d$/.test(numRaw) || seen.has(issue)) continue;
      seen.add(issue); draws.push({ issue, number: parseInt(numRaw, 10) });
    }
    // Descending sort: draws[0] = newest live issue
    draws.sort((a, b) => (b.issue.length !== a.issue.length ? b.issue.length - a.issue.length : b.issue.localeCompare(a.issue)));
    const chrono = draws.slice().reverse();
    let startIdx = 5;
    if (brain.lastLearnedIssue) {
      const idx = chrono.findIndex(d => d.issue === brain.lastLearnedIssue);
      startIdx = idx >= 0 ? Math.max(5, idx + 1) : Math.max(5, chrono.length - 15);
    } else startIdx = Math.max(5, chrono.length - 25);

    for (let i = startIdx; i < chrono.length; i++) {
      learnStep(chrono.slice(0, i).reverse().map(d => d.number), chrono[i].number, chrono[i].issue, brain);
    }
  } catch (err) { console.error("API error:", err.message); }
  fs.writeFileSync("brain.json", JSON.stringify({ exportedAt: new Date().toISOString(), brain }, null, 2));
  console.log("Learned rounds:", brain.learnedRounds);
})();
