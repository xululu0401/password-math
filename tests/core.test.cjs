'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

const SEC_YR = 365.25 * 86400;

// Independent reference calculation (no shared functions with core)
function refEntropy(s) {
  if (s.mode === 'chars') {
    let n = s.useCustomPool ? s.customPool : (s.lower ? 26 : 0) + (s.upper ? 26 : 0) + (s.digits ? 10 : 0) + (s.symbols ? 32 : 0);
    return s.length * Math.log2(n);
  }
  return s.wordCount * Math.log2(s.wordlistSize) + s.extraDigits * Math.log2(10);
}

test('1. Default fictitious scenario anchor values', () => {
  const res = core.compute(core.defaultInput());
  assert.equal(res.ok, true);
  // A: 94^8 -> 8 * log2(94) = 52.4367...
  assert.ok(Math.abs(res.schemeA.entropyBits - 8 * Math.log2(94)) < 1e-10);
  // B: 7776^4 -> 4 * log2(7776) = 51.69925...
  assert.ok(Math.abs(res.schemeB.entropyBits - 4 * Math.log2(7776)) < 1e-10);
  // Required entropy: avg (0.5), 1e10/s, 100 yr -> log2(100 * 31557600 * 1e10 / 0.5) = 65.7764...
  const expectedReq = Math.log2(100 * SEC_YR * 1e10 / 0.5);
  assert.ok(Math.abs(res.settings.reqEntropyBits - expectedReq) < 1e-10);
  assert.equal(res.verdict.statusCode, 'neither');
  assert.equal(res.schemeA.meetsFocus, false);
  assert.equal(res.schemeB.meetsFocus, false);

  // Focus tier duration: A ~ 3.53 days, B ~ 2.12 days
  const secA = 0.5 * Math.pow(94, 8) / 1e10;
  const secB = 0.5 * Math.pow(7776, 4) / 1e10;
  assert.ok(Math.abs(Math.pow(10, res.schemeA.focusResult.log10Sec) - secA) / secA < 1e-10);
  assert.ok(Math.abs(Math.pow(10, res.schemeB.focusResult.log10Sec) - secB) / secB < 1e-10);
  assert.equal(res.schemeA.focusResult.durationText, '3.53 天');
  assert.equal(res.schemeB.focusResult.durationText, '2.12 天');

  // Minimum upgrades: A -> 11 chars, B -> 6 words
  const upA = res.schemeA.upgrades.find(u => u.kind === 'chars_length');
  const upB = res.schemeB.upgrades.find(u => u.kind === 'words_count');
  assert.equal(upA.requiredValue, 11);
  assert.equal(upB.requiredValue, 6);
});

test('2. Adopting every feasible suggestion satisfies target and never violates bounds', () => {
  const base = core.defaultInput();
  const res = core.compute(base);
  const feasible = res.suggestions.filter(s => s.feasible);
  assert.ok(feasible.length >= 3);
  for (const sug of feasible) {
    const after = core.compute(sug.nextInput);
    assert.equal(after.ok, true);
    if (sug.side === 'A') assert.equal(after.schemeA.meetsFocus, true);
    if (sug.side === 'B') assert.equal(after.schemeB.meetsFocus, true);
  }
});

test('3. Threshold boundary: exact hit vs 1 unit below', () => {
  // 65.7764 bits with pool 94 -> 10 chars = 65.5459 (fails), 11 chars = 72.1005 (passes)
  const inp10 = core.defaultInput();
  inp10.schemeA.length = 10;
  const r10 = core.compute(inp10);
  assert.equal(r10.schemeA.meetsFocus, false);

  const inp11 = core.defaultInput();
  inp11.schemeA.length = 11;
  const r11 = core.compute(inp11);
  assert.equal(r11.schemeA.meetsFocus, true);

  // Exact custom rate where 2^32 at worst (p=1) takes exactly 1 year
  const exact = core.defaultInput();
  exact.schemeA.useCustomPool = true;
  exact.schemeA.customPool = 2;
  exact.schemeA.length = 32;
  exact.quantile = 'worst';
  exact.focusTier = 'custom';
  exact.customRate = Math.pow(2, 32) / SEC_YR;
  exact.targetYears = 1;
  const rExact = core.compute(exact);
  assert.equal(rExact.ok, true);
  assert.equal(rExact.schemeA.meetsFocus, true);
});

test('4. Quantile ordering invariant: p1 < avg < worst', () => {
  const base = core.defaultInput();
  const rP1 = core.compute({ ...base, quantile: 'p1' });
  const rAvg = core.compute({ ...base, quantile: 'avg' });
  const rWorst = core.compute({ ...base, quantile: 'worst' });
  assert.ok(rP1.schemeA.focusResult.log10Sec < rAvg.schemeA.focusResult.log10Sec);
  assert.ok(rAvg.schemeA.focusResult.log10Sec < rWorst.schemeA.focusResult.log10Sec);
  // Exact ratios: avg / p1 = 50, worst / avg = 2
  assert.ok(Math.abs((rAvg.schemeA.focusResult.log10Sec - rP1.schemeA.focusResult.log10Sec) - Math.log10(50)) < 1e-12);
  assert.ok(Math.abs((rWorst.schemeA.focusResult.log10Sec - rAvg.schemeA.focusResult.log10Sec) - Math.log10(2)) < 1e-12);
});

test('5. Extreme huge space does not overflow to Infinity or NaN', () => {
  const huge = core.defaultInput();
  huge.schemeA.useCustomPool = true;
  huge.schemeA.customPool = 100000;
  huge.schemeA.length = 128;
  huge.schemeB.wordlistSize = 1000000;
  huge.schemeB.wordCount = 20;
  huge.schemeB.extraDigits = 12;
  const res = core.compute(huge);
  assert.equal(res.ok, true);
  assert.ok(Number.isFinite(res.schemeA.entropyBits));
  assert.ok(Number.isFinite(res.schemeA.log10Space));
  assert.ok(!res.schemeA.spaceText.includes('NaN') && !res.schemeA.spaceText.includes('Infinity'));
  assert.ok(!res.schemeA.focusResult.durationText.includes('NaN') && !res.schemeA.focusResult.durationText.includes('Infinity'));
  assert.ok(res.schemeA.focusResult.durationText.includes('10^'));
});

test('6. Out-of-bounds upgrade marked infeasible without crash', () => {
  const hard = core.defaultInput();
  hard.schemeA.useCustomPool = true;
  hard.schemeA.customPool = 2; // 1 bit per char -> max 128 bits
  hard.schemeA.length = 10;
  hard.focusTier = 'custom';
  hard.customRate = 1e24;
  hard.targetYears = 1e9;
  hard.quantile = 'p1';
  // Required entropy = log2(1e9 * 31557600 * 1e24 / 0.01) = 141.18 bit > 128
  const res = core.compute(hard);
  assert.equal(res.ok, true);
  assert.ok(res.settings.reqEntropyBits > 140);
  const upA = res.schemeA.upgrades.find(u => u.kind === 'chars_length');
  assert.equal(upA.feasible, false);
  const sug = res.suggestions.find(s => s.id === 'A_len_oob');
  assert.ok(sug && sug.feasible === false && sug.nextInput === null);
});

test('7. Invalid inputs are rejected cleanly and collect multiple errors', () => {
  const bad = core.defaultInput();
  bad.schemeA.name = '   ';
  bad.schemeA.lower = false; bad.schemeA.upper = false; bad.schemeA.digits = false; bad.schemeA.symbols = false;
  bad.schemeA.length = 0;
  bad.schemeB.wordlistSize = 50;
  bad.schemeB.wordCount = 25;
  bad.schemeB.extraDigits = -1;
  bad.customRate = 0;
  bad.targetYears = -5;
  const res = core.compute(bad);
  assert.equal(res.ok, false);
  assert.ok(res.errors.length >= 7);
});

test('8. Tie detection and cross-equivalence symmetry', () => {
  const tie = core.defaultInput();
  tie.schemeA.useCustomPool = true;
  tie.schemeA.customPool = 100;
  tie.schemeA.length = 4;
  tie.schemeB.mode = 'words';
  tie.schemeB.wordlistSize = 10000;
  tie.schemeB.wordCount = 2;
  tie.schemeB.extraDigits = 0;
  // 100^4 == 10000^2
  const res = core.compute(tie);
  assert.equal(res.ok, true);
  assert.equal(res.comparison.winner, 'tie');
  assert.ok(Math.abs(res.comparison.bEquivInA - 4) < 1e-10);
  assert.ok(Math.abs(res.comparison.aEquivInB - 2) < 1e-10);
});

test('9. Randomized 300-case independent reference crosscheck', () => {
  let seed = 20261212;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const qs = ['avg', 'worst', 'p1'];
  const qMap = { avg: 0.5, worst: 1.0, p1: 0.01 };
  const tierList = ['online_throttled', 'slow_kdf', 'mid_offline', 'fast_offline', 'custom'];
  const rateMap = { online_throttled: 1e2, slow_kdf: 1e4, mid_offline: 1e8, fast_offline: 1e10 };

  for (let i = 0; i < 300; i++) {
    const mkScheme = (tag) => {
      const mode = rand() < 0.5 ? 'chars' : 'words';
      const useCustomPool = rand() < 0.4;
      return {
        name: 'S' + tag + '_' + i,
        mode,
        useCustomPool,
        lower: true,
        upper: rand() < 0.6,
        digits: rand() < 0.6,
        symbols: rand() < 0.5,
        customPool: 2 + Math.floor(rand() * 500),
        length: 1 + Math.floor(rand() * 32),
        wordlistSize: 100 + Math.floor(rand() * 50000),
        wordCount: 1 + Math.floor(rand() * 10),
        extraDigits: Math.floor(rand() * 6)
      };
    };
    const q = qs[i % 3];
    const ft = tierList[i % 5];
    const customRate = Math.pow(10, rand() * 14);
    const targetYears = Math.pow(10, -2 + rand() * 8);
    const inp = { schemeA: mkScheme('A'), schemeB: mkScheme('B'), quantile: q, focusTier: ft, customRate, targetYears };
    const res = core.compute(inp);
    assert.equal(res.ok, true);

    const hA = refEntropy(inp.schemeA);
    const hB = refEntropy(inp.schemeB);
    assert.ok(Math.abs(res.schemeA.entropyBits - hA) < 1e-9);
    assert.ok(Math.abs(res.schemeB.entropyBits - hB) < 1e-9);

    const rFocus = ft === 'custom' ? customRate : rateMap[ft];
    const reqH = Math.log2(targetYears * SEC_YR * rFocus / qMap[q]);
    assert.ok(Math.abs(res.settings.reqEntropyBits - reqH) < 1e-9);
    assert.equal(res.schemeA.meetsFocus, hA >= reqH - 1e-12);
    assert.equal(res.schemeB.meetsFocus, hB >= reqH - 1e-12);

    // Check optimality of chars_length or words_count upgrade when not met and feasible
    if (!res.schemeA.meetsFocus) {
      const uLen = res.schemeA.upgrades.find(u => u.kind === 'chars_length');
      if (uLen && uLen.feasible) {
        const testPass = core.clone(inp);
        testPass.schemeA.length = uLen.requiredValue;
        assert.equal(core.compute(testPass).schemeA.meetsFocus, true);
        if (uLen.requiredValue > 1) {
          const testFail = core.clone(inp);
          testFail.schemeA.length = uLen.requiredValue - 1;
          assert.equal(core.compute(testFail).schemeA.meetsFocus, false);
        }
      }
      const uWords = res.schemeA.upgrades.find(u => u.kind === 'words_count');
      if (uWords && uWords.feasible) {
        const testPass = core.clone(inp);
        testPass.schemeA.wordCount = uWords.requiredValue;
        assert.equal(core.compute(testPass).schemeA.meetsFocus, true);
        if (uWords.requiredValue > 1) {
          const testFail = core.clone(inp);
          testFail.schemeA.wordCount = uWords.requiredValue - 1;
          assert.equal(core.compute(testFail).schemeA.meetsFocus, false);
        }
      }
    }
  }
});

test('10. CSV formula neutralization and Markdown export integrity', () => {
  const inp = core.defaultInput();
  inp.schemeA.name = '=CMD|evil';
  inp.schemeB.name = '正常方案';
  const res = core.compute(inp);
  const csv = core.toCSV(res);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=CMD|evil"));
  assert.ok(csv.includes('52.44'));
  assert.ok(csv.includes('51.70'));
  const md = core.toMarkdown(res);
  assert.ok(md.includes('52.44 bit'));
  assert.ok(md.includes('51.70 bit'));
  assert.ok(md.includes('65.77 bit'));
});

test('11. All preset scenarios compute cleanly without error', () => {
  for (const sc of core.PRESET_SCENARIOS) {
    const res = core.compute(sc.input);
    assert.equal(res.ok, true, 'Preset failed: ' + sc.id);
  }
});
