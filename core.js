(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AppCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SECONDS_PER_YEAR = 365.25 * 86400; // 31,557,600 s
  const LOG10_2 = Math.log10(2);
  const LOG2_10 = Math.log2(10);
  const LOG10_SEC_PER_YEAR = Math.log10(SECONDS_PER_YEAR);
  const EPS = 1e-12;

  const CHAR_POOLS = {
    lower: { label: '小写字母 a–z', size: 26 },
    upper: { label: '大写字母 A–Z', size: 26 },
    digits: { label: '数字 0–9', size: 10 },
    symbols: { label: '常见符号', size: 32 }
  };

  const WORDLIST_PRESETS = [
    { size: 1296, label: 'EFF 短词表 (1,296)' },
    { size: 3500, label: '常用汉字约 (3,500)' },
    { size: 7776, label: 'EFF 长词表 (7,776)' },
    { size: 20000, label: '双词表 (20,000)' }
  ];

  const RATE_TIERS = [
    { id: 'online_throttled', label: '在线限速试探', desc: '常见网站限频假设', rate: 1e2 },
    { id: 'slow_kdf', label: '慢哈希离线', desc: '高成本 KDF 假设', rate: 1e4 },
    { id: 'mid_offline', label: '中速离线单卡', desc: '中等哈希单卡假设', rate: 1e8 },
    { id: 'fast_offline', label: '快哈希离线集群', desc: '弱哈希/无盐集群假设', rate: 1e10 },
    { id: 'custom', label: '自定义速率', desc: '按用户输入次/秒', rate: null }
  ];

  const QUANTILES = {
    avg: { id: 'avg', label: '平均耗时（50% 命中）', shortLabel: '平均 50%', p: 0.5 },
    worst: { id: 'worst', label: '最坏耗时（100% 穷尽）', shortLabel: '最坏 100%', p: 1.0 },
    p1: { id: 'p1', label: '前 1% 撞中（保守下界）', shortLabel: '前 1%', p: 0.01 }
  };

  const LIMITS = {
    nameMax: 60,
    customPoolMin: 2,
    customPoolMax: 100000,
    lengthMin: 1,
    lengthMax: 128,
    wordlistMin: 100,
    wordlistMax: 1000000,
    wordCountMin: 1,
    wordCountMax: 20,
    extraDigitsMin: 0,
    extraDigitsMax: 12,
    customRateMin: 1,
    customRateMax: 1e24,
    targetYearsMin: 0.001,
    targetYearsMax: 1e9
  };

  function defaultInput() {
    return {
      schemeA: {
        name: '方案 A（全字符随机）',
        mode: 'chars',
        useCustomPool: false,
        lower: true,
        upper: true,
        digits: true,
        symbols: true,
        customPool: 94,
        length: 8,
        wordlistSize: 7776,
        wordCount: 4,
        extraDigits: 0
      },
      schemeB: {
        name: '方案 B（随机词组）',
        mode: 'words',
        useCustomPool: false,
        lower: true,
        upper: true,
        digits: true,
        symbols: true,
        customPool: 94,
        length: 10,
        wordlistSize: 7776,
        wordCount: 4,
        extraDigits: 0
      },
      quantile: 'avg',
      focusTier: 'fast_offline',
      customRate: 1e6,
      targetYears: 100
    };
  }

  const PRESET_SCENARIOS = [
    {
      id: 'default',
      label: '默认示例：8 位全字符 vs 4 个随机词',
      note: '虚构示例，快哈希 10^10 次/秒下均不达 100 年',
      input: defaultInput()
    },
    {
      id: 'pin_vs_alpha',
      label: '6 位数字 PIN vs 12 位小写字母',
      note: '虚构示例，对比在线限速 100 次/秒与离线场景',
      input: {
        schemeA: {
          name: '6 位纯数字',
          mode: 'chars', useCustomPool: false,
          lower: false, upper: false, digits: true, symbols: false,
          customPool: 10, length: 6, wordlistSize: 7776, wordCount: 4, extraDigits: 0
        },
        schemeB: {
          name: '12 位小写字母',
          mode: 'chars', useCustomPool: false,
          lower: true, upper: false, digits: false, symbols: false,
          customPool: 26, length: 12, wordlistSize: 7776, wordCount: 4, extraDigits: 0
        },
        quantile: 'avg',
        focusTier: 'online_throttled',
        customRate: 1e6,
        targetYears: 10
      }
    },
    {
      id: 'master_vault',
      label: '主密码对比：14 位全字符 vs 6 个 EFF 词',
      note: '虚构示例，高强度长期口令对照',
      input: {
        schemeA: {
          name: '14 位全字符随机',
          mode: 'chars', useCustomPool: false,
          lower: true, upper: true, digits: true, symbols: true,
          customPool: 94, length: 14, wordlistSize: 7776, wordCount: 5, extraDigits: 0
        },
        schemeB: {
          name: '6 个 EFF 随机词',
          mode: 'words', useCustomPool: false,
          lower: true, upper: true, digits: true, symbols: true,
          customPool: 94, length: 14, wordlistSize: 7776, wordCount: 6, extraDigits: 0
        },
        quantile: 'p1',
        focusTier: 'fast_offline',
        customRate: 1e6,
        targetYears: 1000
      }
    }
  ];

  function isStrictInt(v) {
    return typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v);
  }

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function validateScheme(s, prefix, errors) {
    if (!s || typeof s !== 'object') {
      errors.push({ field: prefix, message: prefix + ' 配置缺失' });
      return null;
    }
    const name = typeof s.name === 'string' ? s.name.trim() : '';
    if (!name || name.length > LIMITS.nameMax) {
      errors.push({ field: prefix + '.name', message: prefix + ' 名称须为 1–' + LIMITS.nameMax + ' 字' });
    }
    if (s.mode !== 'chars' && s.mode !== 'words') {
      errors.push({ field: prefix + '.mode', message: prefix + ' 模式必须为 chars 或 words' });
      return null;
    }
    if (s.mode === 'chars') {
      const useCustom = Boolean(s.useCustomPool);
      let poolSize = 0;
      if (useCustom) {
        if (!isStrictInt(s.customPool) || s.customPool < LIMITS.customPoolMin || s.customPool > LIMITS.customPoolMax) {
          errors.push({
            field: prefix + '.customPool',
            message: prefix + ' 自定义字符池须为 ' + LIMITS.customPoolMin + '–' + LIMITS.customPoolMax + ' 的整数'
          });
        } else {
          poolSize = s.customPool;
        }
      } else {
        if (s.lower) poolSize += CHAR_POOLS.lower.size;
        if (s.upper) poolSize += CHAR_POOLS.upper.size;
        if (s.digits) poolSize += CHAR_POOLS.digits.size;
        if (s.symbols) poolSize += CHAR_POOLS.symbols.size;
        if (poolSize < 2) {
          errors.push({ field: prefix + '.pool', message: prefix + ' 至少勾选一类字符集' });
        }
      }
      if (!isStrictInt(s.length) || s.length < LIMITS.lengthMin || s.length > LIMITS.lengthMax) {
        errors.push({
          field: prefix + '.length',
          message: prefix + ' 长度须为 ' + LIMITS.lengthMin + '–' + LIMITS.lengthMax + ' 的整数'
        });
      }
      return { name, mode: 'chars', useCustomPool: useCustom, poolSize, length: s.length };
    }

    // words mode
    if (!isStrictInt(s.wordlistSize) || s.wordlistSize < LIMITS.wordlistMin || s.wordlistSize > LIMITS.wordlistMax) {
      errors.push({
        field: prefix + '.wordlistSize',
        message: prefix + ' 词表大小须为 ' + LIMITS.wordlistMin + '–' + LIMITS.wordlistMax + ' 的整数'
      });
    }
    if (!isStrictInt(s.wordCount) || s.wordCount < LIMITS.wordCountMin || s.wordCount > LIMITS.wordCountMax) {
      errors.push({
        field: prefix + '.wordCount',
        message: prefix + ' 词数须为 ' + LIMITS.wordCountMin + '–' + LIMITS.wordCountMax + ' 的整数'
      });
    }
    if (!isStrictInt(s.extraDigits) || s.extraDigits < LIMITS.extraDigitsMin || s.extraDigits > LIMITS.extraDigitsMax) {
      errors.push({
        field: prefix + '.extraDigits',
        message: prefix + ' 附加随机数字位数须为 ' + LIMITS.extraDigitsMin + '–' + LIMITS.extraDigitsMax + ' 的整数'
      });
    }
    return {
      name,
      mode: 'words',
      wordlistSize: s.wordlistSize,
      wordCount: s.wordCount,
      extraDigits: s.extraDigits
    };
  }

  function formatSci(log10Val) {
    if (!Number.isFinite(log10Val)) return '—';
    if (log10Val < 6 && log10Val >= 0) {
      const v = Math.pow(10, log10Val);
      if (v >= 100) return Math.round(v).toLocaleString('en-US');
      return Number(v.toPrecision(3)).toString();
    }
    const exp = Math.floor(log10Val);
    const mant = Math.pow(10, log10Val - exp);
    const mStr = mant >= 9.995 ? '1.00' : mant.toFixed(2);
    const adjExp = mant >= 9.995 ? exp + 1 : exp;
    return mStr + ' × 10^' + adjExp;
  }

  function formatRate(rate) {
    if (!isFiniteNum(rate) || rate <= 0) return '—';
    const l = Math.log10(rate);
    if (Number.isInteger(l) && l >= 2) {
      return '10^' + l + ' 次/秒';
    }
    if (rate < 1e6) return Number(rate.toPrecision(4)).toLocaleString('en-US') + ' 次/秒';
    return formatSci(l) + ' 次/秒';
  }

  function formatDuration(log10Sec) {
    if (!Number.isFinite(log10Sec)) return '—';
    if (log10Sec < -3) return '< 1 毫秒';
    if (log10Sec < 0) {
      const ms = Math.pow(10, log10Sec + 3);
      return ms.toFixed(ms < 10 ? 1 : 0) + ' 毫秒';
    }
    const sec = log10Sec < 15 ? Math.pow(10, log10Sec) : Infinity;
    if (sec < 60) return sec.toFixed(sec < 10 ? 2 : 1) + ' 秒';
    if (sec < 3600) return (sec / 60).toFixed(sec < 600 ? 2 : 1) + ' 分钟';
    if (sec < 86400) return (sec / 3600).toFixed(sec < 36000 ? 2 : 1) + ' 小时';
    if (sec < SECONDS_PER_YEAR) return (sec / 86400).toFixed(sec < 86400 * 10 ? 2 : 1) + ' 天';

    const log10Years = log10Sec - LOG10_SEC_PER_YEAR;
    if (log10Years < 4) {
      const y = Math.pow(10, log10Years);
      return (y < 10 ? y.toFixed(2) : y < 100 ? y.toFixed(1) : Math.round(y).toLocaleString('en-US')) + ' 年';
    }
    if (log10Years < 8) {
      const wy = Math.pow(10, log10Years - 4);
      return (wy < 10 ? wy.toFixed(2) : wy < 100 ? wy.toFixed(1) : Math.round(wy).toLocaleString('en-US')) + ' 万年';
    }
    if (log10Years < 12) {
      const yy = Math.pow(10, log10Years - 8);
      return (yy < 10 ? yy.toFixed(2) : yy < 100 ? yy.toFixed(1) : Math.round(yy).toLocaleString('en-US')) + ' 亿年';
    }
    const exp = Math.floor(log10Years);
    const mant = Math.pow(10, log10Years - exp);
    const mStr = mant >= 9.995 ? '1.0' : mant.toFixed(1);
    const adjExp = mant >= 9.995 ? exp + 1 : exp;
    return mStr + ' × 10^' + adjExp + ' 年';
  }

  function describeScheme(raw, norm) {
    if (norm.mode === 'chars') {
      if (norm.useCustomPool) {
        return '自定义 ' + norm.poolSize + ' 字符池 × ' + norm.length + ' 位';
      }
      const parts = [];
      if (raw.lower) parts.push('小写');
      if (raw.upper) parts.push('大写');
      if (raw.digits) parts.push('数字');
      if (raw.symbols) parts.push('符号');
      return parts.join('+') + '（' + norm.poolSize + ' 字符）× ' + norm.length + ' 位';
    }
    const base = norm.wordlistSize.toLocaleString('en-US') + ' 词表 × ' + norm.wordCount + ' 词';
    return norm.extraDigits > 0 ? base + ' + ' + norm.extraDigits + ' 位数字' : base;
  }

  function evaluateScheme(raw, norm, tiers, focusTierId, p, targetYears, reqEntropyBits) {
    let entropyBits = 0;
    let bitsPerUnit = 0;
    if (norm.mode === 'chars') {
      bitsPerUnit = Math.log2(norm.poolSize);
      entropyBits = norm.length * bitsPerUnit;
    } else {
      bitsPerUnit = Math.log2(norm.wordlistSize);
      entropyBits = norm.wordCount * bitsPerUnit + norm.extraDigits * LOG2_10;
    }
    const log10Space = entropyBits * LOG10_2;
    const log10TargetYears = Math.log10(targetYears);

    const tierResults = tiers.map(function (t) {
      const log10Sec = Math.log10(p) + log10Space - Math.log10(t.rate);
      const log10Years = log10Sec - LOG10_SEC_PER_YEAR;
      const tierReqBits = Math.log2(targetYears) + Math.log2(SECONDS_PER_YEAR) + Math.log2(t.rate) - Math.log2(p);
      const meets = log10Years >= log10TargetYears - EPS;
      return {
        id: t.id,
        label: t.label,
        desc: t.desc,
        rate: t.rate,
        rateText: formatRate(t.rate),
        reqEntropyBits: tierReqBits,
        log10Sec: log10Sec,
        log10Years: log10Years,
        durationText: formatDuration(log10Sec),
        meetsTarget: meets
      };
    });

    const focusResult = tierResults.find(function (tr) { return tr.id === focusTierId; });
    const meetsFocus = entropyBits >= reqEntropyBits - EPS;
    const entropyGapBits = Math.max(0, reqEntropyBits - entropyBits);

    // Compute minimum upgrades to reach reqEntropyBits
    const upgrades = [];
    if (norm.mode === 'chars') {
      const minLen = reqEntropyBits <= EPS ? 1 : Math.max(1, Math.ceil((reqEntropyBits - EPS) / bitsPerUnit));
      upgrades.push({
        kind: 'chars_length',
        feasible: minLen <= LIMITS.lengthMax,
        requiredValue: minLen,
        currentValue: norm.length,
        delta: minLen - norm.length,
        alreadyMet: meetsFocus,
        resultEntropy: minLen * bitsPerUnit
      });
      if (norm.poolSize < 94) {
        const minLen94 = reqEntropyBits <= EPS ? 1 : Math.max(1, Math.ceil((reqEntropyBits - EPS) / Math.log2(94)));
        upgrades.push({
          kind: 'chars_full94',
          feasible: minLen94 <= LIMITS.lengthMax,
          requiredValue: minLen94,
          currentValue: norm.length,
          delta: minLen94 - norm.length,
          alreadyMet: norm.length >= minLen94,
          resultEntropy: Math.max(norm.length, minLen94) * Math.log2(94)
        });
      }
    } else {
      const remForWords = Math.max(0, reqEntropyBits - norm.extraDigits * LOG2_10);
      const minWords = remForWords <= EPS ? 1 : Math.max(1, Math.ceil((remForWords - EPS) / bitsPerUnit));
      upgrades.push({
        kind: 'words_count',
        feasible: minWords <= LIMITS.wordCountMax,
        requiredValue: minWords,
        currentValue: norm.wordCount,
        delta: minWords - norm.wordCount,
        alreadyMet: meetsFocus,
        resultEntropy: minWords * bitsPerUnit + norm.extraDigits * LOG2_10
      });
      const remForDigits = Math.max(0, reqEntropyBits - norm.wordCount * bitsPerUnit);
      const minDigits = remForDigits <= EPS ? 0 : Math.ceil((remForDigits - EPS) / LOG2_10);
      upgrades.push({
        kind: 'words_digits',
        feasible: minDigits <= LIMITS.extraDigitsMax,
        requiredValue: minDigits,
        currentValue: norm.extraDigits,
        delta: minDigits - norm.extraDigits,
        alreadyMet: meetsFocus,
        resultEntropy: norm.wordCount * bitsPerUnit + minDigits * LOG2_10
      });
      if (norm.wordlistSize < 7776) {
        const minWords7776 = remForWords <= EPS ? 1 : Math.max(1, Math.ceil((remForWords - EPS) / Math.log2(7776)));
        upgrades.push({
          kind: 'words_eff7776',
          feasible: minWords7776 <= LIMITS.wordCountMax,
          requiredValue: minWords7776,
          currentValue: norm.wordCount,
          delta: minWords7776 - norm.wordCount,
          alreadyMet: norm.wordCount >= minWords7776,
          resultEntropy: Math.max(norm.wordCount, minWords7776) * Math.log2(7776) + norm.extraDigits * LOG2_10
        });
      }
    }

    return {
      name: norm.name,
      mode: norm.mode,
      summary: describeScheme(raw, norm),
      bitsPerUnit: bitsPerUnit,
      entropyBits: entropyBits,
      log10Space: log10Space,
      spaceText: formatSci(log10Space),
      meetsFocus: meetsFocus,
      entropyGapBits: entropyGapBits,
      focusResult: focusResult,
      tierResults: tierResults,
      upgrades: upgrades
    };
  }

  function buildSuggestions(resA, resB, input, reqEntropyBits) {
    const list = [];
    function addFor(side, res, schemeObj) {
      const key = side === 'A' ? 'schemeA' : 'schemeB';
      if (res.meetsFocus) return;
      for (let i = 0; i < res.upgrades.length; i++) {
        const u = res.upgrades[i];
        if (u.kind === 'chars_length') {
          if (u.feasible) {
            const next = clone(input);
            next[key].length = u.requiredValue;
            list.push({
              id: side + '_len',
              side: side,
              feasible: true,
              title: res.name + '：加长到 ' + u.requiredValue + ' 位（+' + u.delta + ' 位）',
              detail: '保持当前字符池，熵升至 ' + u.resultEntropy.toFixed(2) + ' bit，满足目标 ' + reqEntropyBits.toFixed(2) + ' bit',
              nextInput: next
            });
          } else {
            list.push({
              id: side + '_len_oob',
              side: side,
              feasible: false,
              title: res.name + '：保持当前字符池需 ' + u.requiredValue + ' 位（超出 128 位上限）',
              detail: '请扩大字符池或降低重点防御速率/目标年限',
              nextInput: null
            });
          }
        } else if (u.kind === 'chars_full94') {
          if (u.feasible) {
            const next = clone(input);
            next[key].useCustomPool = false;
            next[key].lower = true;
            next[key].upper = true;
            next[key].digits = true;
            next[key].symbols = true;
            next[key].length = Math.max(schemeObj.length, u.requiredValue);
            list.push({
              id: side + '_full94',
              side: side,
              feasible: true,
              title: res.name + '：切全字符集（94）并设 ' + next[key].length + ' 位',
              detail: '熵升至 ' + u.resultEntropy.toFixed(2) + ' bit，一步达标',
              nextInput: next
            });
          }
        } else if (u.kind === 'words_count') {
          if (u.feasible) {
            const next = clone(input);
            next[key].wordCount = u.requiredValue;
            list.push({
              id: side + '_words',
              side: side,
              feasible: true,
              title: res.name + '：增加到 ' + u.requiredValue + ' 个词（+' + u.delta + ' 词）',
              detail: '保持当前词表，熵升至 ' + u.resultEntropy.toFixed(2) + ' bit，满足目标 ' + reqEntropyBits.toFixed(2) + ' bit',
              nextInput: next
            });
          } else {
            list.push({
              id: side + '_words_oob',
              side: side,
              feasible: false,
              title: res.name + '：保持当前词表需 ' + u.requiredValue + ' 个词（超出 20 词上限）',
              detail: '请改用更大词表或补充附加随机数字',
              nextInput: null
            });
          }
        } else if (u.kind === 'words_digits') {
          if (u.feasible && u.delta > 0) {
            const next = clone(input);
            next[key].extraDigits = u.requiredValue;
            list.push({
              id: side + '_digits',
              side: side,
              feasible: true,
              title: res.name + '：词数不变，补 ' + u.requiredValue + ' 位随机数字',
              detail: '熵升至 ' + u.resultEntropy.toFixed(2) + ' bit，满足目标',
              nextInput: next
            });
          }
        } else if (u.kind === 'words_eff7776') {
          if (u.feasible) {
            const next = clone(input);
            next[key].wordlistSize = 7776;
            next[key].wordCount = Math.max(schemeObj.wordCount, u.requiredValue);
            list.push({
              id: side + '_eff7776',
              side: side,
              feasible: true,
              title: res.name + '：换 EFF 7,776 词表并设 ' + next[key].wordCount + ' 词',
              detail: '熵升至 ' + u.resultEntropy.toFixed(2) + ' bit，一步达标',
              nextInput: next
            });
          }
        }
      }
    }
    addFor('A', resA, input.schemeA);
    addFor('B', resB, input.schemeB);
    return list;
  }

  function compute(input) {
    const errors = [];
    if (!input || typeof input !== 'object') {
      return { ok: false, errors: [{ field: 'root', message: '输入不能为空' }] };
    }
    const normA = validateScheme(input.schemeA, '方案 A', errors);
    const normB = validateScheme(input.schemeB, '方案 B', errors);

    const q = QUANTILES[input.quantile];
    if (!q) {
      errors.push({ field: 'quantile', message: '命中分位口径无效' });
    }
    const tierIds = RATE_TIERS.map(function (t) { return t.id; });
    if (tierIds.indexOf(input.focusTier) === -1) {
      errors.push({ field: 'focusTier', message: '重点防御速率档位无效' });
    }
    if (!isFiniteNum(input.customRate) || input.customRate < LIMITS.customRateMin || input.customRate > LIMITS.customRateMax) {
      errors.push({ field: 'customRate', message: '自定义速率须在 1 到 10^24 次/秒之间' });
    }
    if (!isFiniteNum(input.targetYears) || input.targetYears < LIMITS.targetYearsMin || input.targetYears > LIMITS.targetYearsMax) {
      errors.push({ field: 'targetYears', message: '目标扛住年限须在 0.001 到 10^9 年之间' });
    }

    if (errors.length > 0) {
      return { ok: false, errors: errors };
    }

    const tiers = RATE_TIERS.map(function (t) {
      return {
        id: t.id,
        label: t.label,
        desc: t.desc,
        rate: t.id === 'custom' ? input.customRate : t.rate
      };
    });
    const focusTierObj = tiers.find(function (t) { return t.id === input.focusTier; });
    const reqEntropyBits = Math.log2(input.targetYears) + Math.log2(SECONDS_PER_YEAR) + Math.log2(focusTierObj.rate) - Math.log2(q.p);

    const resA = evaluateScheme(input.schemeA, normA, tiers, input.focusTier, q.p, input.targetYears, reqEntropyBits);
    const resB = evaluateScheme(input.schemeB, normB, tiers, input.focusTier, q.p, input.targetYears, reqEntropyBits);

    const deltaBits = resB.entropyBits - resA.entropyBits;
    const absDeltaBits = Math.abs(deltaBits);
    const winner = absDeltaBits < 1e-9 ? 'tie' : (deltaBits > 0 ? 'B' : 'A');
    const ratioLog10 = absDeltaBits * LOG10_2;
    const ratioText = absDeltaBits < 1e-9 ? '1 倍（相等）' : (formatSci(ratioLog10) + ' 倍');

    const bEquivInA = resB.entropyBits / resA.bitsPerUnit;
    const aEquivInB = resA.entropyBits / resB.bitsPerUnit;
    const unitA = normA.mode === 'chars' ? '位（按方案 A 字符池）' : '词（按方案 A 词表）';
    const unitB = normB.mode === 'chars' ? '位（按方案 B 字符池）' : '词（按方案 B 词表）';

    let statusCode = 'neither';
    let verdictHeadline = '';
    let verdictSub = '';
    if (resA.meetsFocus && resB.meetsFocus) {
      statusCode = 'both';
      verdictHeadline = winner === 'tie'
        ? '两套方案均达标，组合空间相同'
        : '两套方案均达标，' + (winner === 'A' ? resA.name : resB.name) + '空间更大';
      verdictSub = '在「' + focusTierObj.label + '（' + formatRate(focusTierObj.rate) + '）」下，均达到 ' + input.targetYears + ' 年目标（需 ' + Math.max(0, reqEntropyBits).toFixed(2) + ' bit）。';
    } else if (resA.meetsFocus && !resB.meetsFocus) {
      statusCode = 'only_a';
      verdictHeadline = resA.name + '达标，' + resB.name + '未达标';
      verdictSub = resB.name + '在重点档位下仅 ' + resB.focusResult.durationText + '，距目标还差 ' + resB.entropyGapBits.toFixed(2) + ' bit。';
    } else if (!resA.meetsFocus && resB.meetsFocus) {
      statusCode = 'only_b';
      verdictHeadline = resB.name + '达标，' + resA.name + '未达标';
      verdictSub = resA.name + '在重点档位下仅 ' + resA.focusResult.durationText + '，距目标还差 ' + resA.entropyGapBits.toFixed(2) + ' bit。';
    } else {
      statusCode = 'neither';
      verdictHeadline = '两套方案在当前假设下均未达标';
      verdictSub = '重点档位（' + formatRate(focusTierObj.rate) + '）扛住 ' + input.targetYears + ' 年至少需 ' + Math.max(0, reqEntropyBits).toFixed(2) + ' bit；A 差 ' + resA.entropyGapBits.toFixed(2) + ' bit，B 差 ' + resB.entropyGapBits.toFixed(2) + ' bit。';
    }

    const suggestions = buildSuggestions(resA, resB, input, reqEntropyBits);

    return {
      ok: true,
      errors: [],
      input: clone(input),
      settings: {
        quantile: q,
        focusTier: focusTierObj,
        targetYears: input.targetYears,
        reqEntropyBits: reqEntropyBits,
        reqLog10Space: reqEntropyBits * LOG10_2
      },
      schemeA: resA,
      schemeB: resB,
      comparison: {
        winner: winner,
        deltaBits: deltaBits,
        absDeltaBits: absDeltaBits,
        ratioLog10: ratioLog10,
        ratioText: ratioText,
        bEquivInA: bEquivInA,
        aEquivInB: aEquivInB,
        unitA: unitA,
        unitB: unitB
      },
      verdict: {
        statusCode: statusCode,
        headline: verdictHeadline,
        sub: verdictSub
      },
      suggestions: suggestions
    };
  }

  function csvCell(val) {
    const s = String(val == null ? '' : val);
    const needsFormulaGuard = /^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-[0-9]+(\.[0-9]+)?(%| bit| 倍)?$/.test(s));
    const safe = needsFormulaGuard ? "'" + s : s;
    if (/[",\n\r]/.test(safe)) {
      return '"' + safe.replace(/"/g, '""') + '"';
    }
    return safe;
  }

  function toCSV(result) {
    if (!result || !result.ok) return '';
    const rows = [
      ['速率档位', '每秒试探次数', result.schemeA.name + ' 耗时', result.schemeA.name + ' 达标', result.schemeB.name + ' 耗时', result.schemeB.name + ' 达标']
    ];
    for (let i = 0; i < result.schemeA.tierResults.length; i++) {
      const ta = result.schemeA.tierResults[i];
      const tb = result.schemeB.tierResults[i];
      rows.push([
        ta.label,
        ta.rateText,
        ta.durationText,
        ta.meetsTarget ? '达标' : '未达标',
        tb.durationText,
        tb.meetsTarget ? '达标' : '未达标'
      ]);
    }
    rows.push([]);
    rows.push(['摘要项', result.schemeA.name, result.schemeB.name, '口径与说明', '', '']);
    rows.push(['规则配置', result.schemeA.summary, result.schemeB.summary, result.settings.quantile.label, '', '']);
    rows.push(['信息熵 (bit)', result.schemeA.entropyBits.toFixed(2), result.schemeB.entropyBits.toFixed(2), '达标门槛 ' + Math.max(0, result.settings.reqEntropyBits).toFixed(2) + ' bit', '', '']);
    rows.push(['组合空间', result.schemeA.spaceText, result.schemeB.spaceText, '目标 ' + result.settings.targetYears + ' 年 @ ' + result.settings.focusTier.label, '', '']);
    return '\uFEFF' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }

  function toMarkdown(result) {
    if (!result || !result.ok) return '';
    const lines = [
      '# 设密码前算一下 · 对照报告',
      '',
      '> 说明：以下按「严格均匀独立随机生成 + 纯穷举」公式计算，不适用于人脑自编或常见规律密码；参考速率为假设刻度，非特定网站实测。',
      '',
      '## 核心结论',
      '- **结论**：' + result.verdict.headline,
      '- **说明**：' + result.verdict.sub,
      '- **口径**：' + result.settings.quantile.label + '；重点档位：' + result.settings.focusTier.label + '（' + formatRate(result.settings.focusTier.rate) + '）；目标年限：' + result.settings.targetYears + ' 年（门槛 ' + Math.max(0, result.settings.reqEntropyBits).toFixed(2) + ' bit）',
      '',
      '## 两套方案对照',
      '| 指标 | ' + result.schemeA.name + ' | ' + result.schemeB.name + ' |',
      '|---|---|---|',
      '| 生成规则 | ' + result.schemeA.summary + ' | ' + result.schemeB.summary + ' |',
      '| 信息熵 | ' + result.schemeA.entropyBits.toFixed(2) + ' bit | ' + result.schemeB.entropyBits.toFixed(2) + ' bit |',
      '| 组合空间 | ' + result.schemeA.spaceText + ' | ' + result.schemeB.spaceText + ' |',
      '| 重点档位耗时 | ' + result.schemeA.focusResult.durationText + ' | ' + result.schemeB.focusResult.durationText + ' |',
      '| 重点档位判定 | ' + (result.schemeA.meetsFocus ? '达标' : '未达标（差 ' + result.schemeA.entropyGapBits.toFixed(2) + ' bit）') + ' | ' + (result.schemeB.meetsFocus ? '达标' : '未达标（差 ' + result.schemeB.entropyGapBits.toFixed(2) + ' bit）') + ' |',
      '',
      '## 五档试探速率阶梯',
      '| 档位 | 速率 | ' + result.schemeA.name + ' | ' + result.schemeB.name + ' |',
      '|---|---|---|---|'
    ];
    for (let i = 0; i < result.schemeA.tierResults.length; i++) {
      const ta = result.schemeA.tierResults[i];
      const tb = result.schemeB.tierResults[i];
      lines.push('| ' + ta.label + ' | ' + ta.rateText + ' | ' + ta.durationText + '（' + (ta.meetsTarget ? '达标' : '未达标') + '） | ' + tb.durationText + '（' + (tb.meetsTarget ? '达标' : '未达标') + '） |');
    }
    if (result.suggestions.length > 0) {
      lines.push('', '## 达标最小改动建议');
      for (let i = 0; i < result.suggestions.length; i++) {
        lines.push('- ' + result.suggestions[i].title + '：' + result.suggestions[i].detail);
      }
    }
    return lines.join('\n') + '\n';
  }

  return {
    SECONDS_PER_YEAR,
    CHAR_POOLS,
    WORDLIST_PRESETS,
    RATE_TIERS,
    QUANTILES,
    LIMITS,
    PRESET_SCENARIOS,
    defaultInput,
    compute,
    formatSci,
    formatRate,
    formatDuration,
    toCSV,
    toMarkdown,
    clone
  };
});
