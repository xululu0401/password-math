(function () {
  'use strict';
  const core = window.AppCore;
  const STORAGE_KEY = 'password_math_v1_state';

  let state = core.defaultInput();
  let lastResult = null;
  let undoSnapshot = null;
  let undoLabel = '';

  const $ = function (id) { return document.getElementById(id); };

  function setStatus(msg) {
    $('statusMsg').textContent = msg;
  }

  function numVal(id) {
    const raw = $(id).value.trim();
    if (raw === '') return NaN;
    return Number(raw);
  }

  function readSchemeFromForm(prefix, currentMode) {
    return {
      name: $(prefix + '_name').value,
      mode: currentMode,
      useCustomPool: $(prefix + '_useCustomPool').checked,
      lower: $(prefix + '_lower').checked,
      upper: $(prefix + '_upper').checked,
      digits: $(prefix + '_digits').checked,
      symbols: $(prefix + '_symbols').checked,
      customPool: numVal(prefix + '_customPool'),
      length: numVal(prefix + '_length'),
      wordlistSize: numVal(prefix + '_wordlistSize'),
      wordCount: numVal(prefix + '_wordCount'),
      extraDigits: numVal(prefix + '_extraDigits')
    };
  }

  function readForm() {
    return {
      schemeA: readSchemeFromForm('a', state.schemeA.mode),
      schemeB: readSchemeFromForm('b', state.schemeB.mode),
      quantile: $('g_quantile').value,
      focusTier: $('g_focusTier').value,
      customRate: numVal('g_customRate'),
      targetYears: numVal('g_targetYears')
    };
  }

  function writeSchemeToForm(prefix, s) {
    $(prefix + '_name').value = s.name;
    $(prefix + '_useCustomPool').checked = Boolean(s.useCustomPool);
    $(prefix + '_lower').checked = Boolean(s.lower);
    $(prefix + '_upper').checked = Boolean(s.upper);
    $(prefix + '_digits').checked = Boolean(s.digits);
    $(prefix + '_symbols').checked = Boolean(s.symbols);
    $(prefix + '_customPool').value = Number.isFinite(s.customPool) ? String(s.customPool) : '';
    $(prefix + '_length').value = Number.isFinite(s.length) ? String(s.length) : '';
    $(prefix + '_wordlistSize').value = Number.isFinite(s.wordlistSize) ? String(s.wordlistSize) : '';
    $(prefix + '_wordCount').value = Number.isFinite(s.wordCount) ? String(s.wordCount) : '';
    $(prefix + '_extraDigits').value = Number.isFinite(s.extraDigits) ? String(s.extraDigits) : '';

    const isChars = s.mode === 'chars';
    $(prefix + '_charsBox').style.display = isChars ? '' : 'none';
    $(prefix + '_wordsBox').style.display = isChars ? 'none' : '';
    $(prefix + '_poolChecks').style.display = s.useCustomPool ? 'none' : '';
    $(prefix + '_customPoolWrap').style.display = s.useCustomPool ? '' : 'none';

    const side = prefix.toUpperCase();
    document.querySelectorAll('.mode-tabs[data-side="' + side + '"] .mode-tab').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === s.mode);
    });
  }

  function writeForm(inp) {
    writeSchemeToForm('a', inp.schemeA);
    writeSchemeToForm('b', inp.schemeB);
    $('g_quantile').value = inp.quantile;
    $('g_focusTier').value = inp.focusTier;
    $('g_customRate').value = Number.isFinite(inp.customRate) ? String(inp.customRate) : '';
    $('g_targetYears').value = Number.isFinite(inp.targetYears) ? String(inp.targetYears) : '';
  }

  function setExportsEnabled(enabled) {
    ['btnCsv', 'btnMd', 'btnPng', 'btnJson'].forEach(function (id) {
      $(id).disabled = !enabled;
    });
  }

  function clearResultsForError(errors) {
    const box = $('errorBox');
    const ul = $('errorList');
    ul.innerHTML = '';
    errors.forEach(function (e) {
      const li = document.createElement('li');
      li.textContent = e.message;
      ul.appendChild(li);
    });
    box.classList.add('show');
    $('verdictCard').className = 'verdict-card';
    $('verdictKicker').textContent = '对照结论 · 输入待修正';
    $('verdictTitle').textContent = '输入无效，已暂停计算';
    $('verdictSub').textContent = '请修正上方标出的字段后查看结果。';
    $('kpiAVal').textContent = '—';
    $('kpiAMeta').textContent = '—';
    $('kpiBVal').textContent = '—';
    $('kpiBMeta').textContent = '—';
    $('kpiDiffVal').textContent = '—';
    $('kpiDiffMeta').textContent = '—';
    $('ladderBody').innerHTML = '';
    $('sugList').innerHTML = '';
    setExportsEnabled(false);
  }

  function renderResult(res) {
    $('errorBox').classList.remove('show');
    setExportsEnabled(true);

    const vc = $('verdictCard');
    vc.className = 'verdict-card status-' + res.verdict.statusCode;
    $('verdictKicker').textContent = '对照结论 · 门槛 ' + Math.max(0, res.settings.reqEntropyBits).toFixed(2) + ' bit（' + res.settings.quantile.shortLabel + '）';
    $('verdictTitle').textContent = res.verdict.headline;
    $('verdictSub').textContent = res.verdict.sub;

    $('kpiALabel').textContent = res.schemeA.name;
    $('kpiAVal').innerHTML = res.schemeA.entropyBits.toFixed(2) + ' bit <span class="pill ' + (res.schemeA.meetsFocus ? 'ok' : 'bad') + '">' + (res.schemeA.meetsFocus ? '达标' : '未达标') + '</span>';
    $('kpiAMeta').textContent = '重点档位 ' + res.schemeA.focusResult.durationText + ' · 空间 ' + res.schemeA.spaceText;

    $('kpiBLabel').textContent = res.schemeB.name;
    $('kpiBVal').innerHTML = res.schemeB.entropyBits.toFixed(2) + ' bit <span class="pill ' + (res.schemeB.meetsFocus ? 'ok' : 'bad') + '">' + (res.schemeB.meetsFocus ? '达标' : '未达标') + '</span>';
    $('kpiBMeta').textContent = '重点档位 ' + res.schemeB.focusResult.durationText + ' · 空间 ' + res.schemeB.spaceText;

    const cmp = res.comparison;
    if (cmp.winner === 'tie') {
      $('kpiDiffVal').textContent = '两者相等';
      $('kpiDiffMeta').textContent = '组合空间完全相同（差 0.00 bit）';
    } else {
      const winName = cmp.winner === 'A' ? '方案 A 更大' : '方案 B 更大';
      $('kpiDiffVal').textContent = winName + ' +' + cmp.absDeltaBits.toFixed(2) + ' bit';
      $('kpiDiffMeta').textContent = '空间约 ' + cmp.ratioText + '；B 相当于 ' + cmp.bEquivInA.toFixed(1) + ' ' + cmp.unitA;
    }

    $('thA').textContent = res.schemeA.name;
    $('thB').textContent = res.schemeB.name;
    $('ladderSub').textContent = '高亮行为重点档位（' + res.settings.focusTier.label + '），目标 ' + res.settings.targetYears + ' 年，口径：' + res.settings.quantile.label + '。';

    const tbody = $('ladderBody');
    tbody.innerHTML = '';

    for (let i = 0; i < res.schemeA.tierResults.length; i++) {
      const ta = res.schemeA.tierResults[i];
      const tb = res.schemeB.tierResults[i];
      const tierReq = Math.max(1, ta.reqEntropyBits);
      const pctA = ta.meetsTarget ? 100 : Math.max(4, Math.min(99, (res.schemeA.entropyBits / tierReq) * 100));
      const pctB = tb.meetsTarget ? 100 : Math.max(4, Math.min(99, (res.schemeB.entropyBits / tierReq) * 100));
      const tr = document.createElement('tr');
      if (ta.id === res.settings.focusTier.id) tr.className = 'focus-row';

      const tdTier = document.createElement('td');
      tdTier.className = 'cell-tier';
      tdTier.innerHTML = '<div class="rate-name">' + escapeHtml(ta.label) + (ta.id === res.settings.focusTier.id ? ' <span class="pill ok" style="background:#dce9f9;color:#1f5494;">重点</span>' : '') + '</div><div class="rate-desc">' + escapeHtml(ta.desc) + '</div>';

      const tdRate = document.createElement('td');
      tdRate.className = 'mono';
      tdRate.setAttribute('data-label', '速率');
      tdRate.textContent = ta.rateText;

      const tdA = document.createElement('td');
      tdA.setAttribute('data-label', res.schemeA.name);
      tdA.innerHTML = '<div class="mono">' + escapeHtml(ta.durationText) + ' <span class="pill ' + (ta.meetsTarget ? 'ok' : 'bad') + '">' + (ta.meetsTarget ? '达标' : '未达标') + '</span></div>' +
        '<div class="bar-wrap"><div class="bar-fill a" style="width:' + pctA.toFixed(1) + '%"></div></div>';

      const tdB = document.createElement('td');
      tdB.setAttribute('data-label', res.schemeB.name);
      tdB.innerHTML = '<div class="mono">' + escapeHtml(tb.durationText) + ' <span class="pill ' + (tb.meetsTarget ? 'ok' : 'bad') + '">' + (tb.meetsTarget ? '达标' : '未达标') + '</span></div>' +
        '<div class="bar-wrap"><div class="bar-fill b" style="width:' + pctB.toFixed(1) + '%"></div></div>';

      tr.appendChild(tdTier);
      tr.appendChild(tdRate);
      tr.appendChild(tdA);
      tr.appendChild(tdB);
      tbody.appendChild(tr);
    }

    // Suggestions
    const sugList = $('sugList');
    sugList.innerHTML = '';
    if (res.suggestions.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sug-item';
      empty.innerHTML = '<div class="sug-text"><div class="sug-title">两套方案在当前重点档位下均已达标</div><div class="sug-detail">如需测试更苛刻条件，可调高重点防御速率、切到「前 1% 撞中」口径或拉长目标年限。</div></div>';
      sugList.appendChild(empty);
    } else {
      res.suggestions.forEach(function (sug) {
        const row = document.createElement('div');
        row.className = 'sug-item' + (sug.feasible ? '' : ' infeasible');
        const txt = document.createElement('div');
        txt.className = 'sug-text';
        txt.innerHTML = '<div class="sug-title">' + escapeHtml(sug.title) + '</div><div class="sug-detail">' + escapeHtml(sug.detail) + '</div>';
        row.appendChild(txt);
        if (sug.feasible && sug.nextInput) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn';
          btn.textContent = '采用此改法';
          btn.setAttribute('data-sug-id', sug.id);
          btn.addEventListener('click', function () {
            undoSnapshot = core.clone(state);
            undoLabel = sug.title;
            state = core.clone(sug.nextInput);
            writeForm(state);
            recompute(true);
            $('undoText').textContent = '已采用：' + undoLabel;
            $('undoBar').classList.add('show');
            setStatus('已采用建议并重新计算，可随时撤销。');
          });
          row.appendChild(btn);
        }
        sugList.appendChild(row);
      });
    }
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function recompute(fromAdopt) {
    if (!fromAdopt) {
      state = readForm();
    }
    const res = core.compute(state);
    lastResult = res;
    if (!res.ok) {
      clearResultsForError(res.errors);
    } else {
      renderResult(res);
    }
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function wrapCanvasLines(ctx, text, maxWidth, maxLines) {
    const raw = String(text || '');
    const tokens = raw.match(/[A-Za-z0-9._^%+-]+|./gu) || [];
    const noStart = /^[，。；：、！？）】》」』”’.,;:!?)\]]$/;
    const lines = [];
    let cur = '';
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const test = cur + tok;
      if (ctx.measureText(test).width <= maxWidth) {
        cur = test;
      } else if (!cur && ctx.measureText(tok).width > maxWidth) {
        // Single long token exceeds width: break by character
        const chars = Array.from(tok);
        for (let j = 0; j < chars.length; j++) {
          if (ctx.measureText(cur + chars[j]).width <= maxWidth) {
            cur += chars[j];
          } else {
            if (cur) lines.push(cur);
            cur = chars[j];
            if (lines.length >= maxLines) break;
          }
        }
      } else {
        if (noStart.test(tok) && cur.length > 1) {
          const prev = cur.slice(-1);
          lines.push(cur.slice(0, -1));
          cur = prev + tok;
        } else {
          if (cur) lines.push(cur.replace(/\s+$/, ''));
          cur = tok.replace(/^\s+/, '');
        }
      }
      if (lines.length >= maxLines) {
        const last = lines[maxLines - 1];
        lines[maxLines - 1] = last.length > 1 ? last.slice(0, -1) + '…' : '…';
        return lines;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    return lines;
  }

  function buildPngBlob(res, cb) {
    const W = 1080, H = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#f6f5f0';
    ctx.fillRect(0, 0, W, H);

    // Main card
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(48, 48, W - 96, H - 96);
    ctx.strokeStyle = '#dfe3e8';
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, W - 96, H - 96);

    // Top accent bar
    ctx.fillStyle = '#18202c';
    ctx.fillRect(48, 48, W - 96, 12);

    let y = 114;
    ctx.fillStyle = '#586475';
    ctx.font = '600 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText('设密码前算一下 · 口令规则对照卡', 88, y);

    y += 56;
    ctx.fillStyle = '#18202c';
    ctx.font = '700 40px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    const hlLines = wrapCanvasLines(ctx, res.verdict.headline, W - 176, 2);
    hlLines.forEach(function (ln) {
      ctx.fillText(ln, 88, y);
      y += 52;
    });

    ctx.fillStyle = '#586475';
    ctx.font = '400 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    const subLines = wrapCanvasLines(ctx, res.verdict.sub, W - 176, 2);
    subLines.forEach(function (ln) {
      ctx.fillText(ln, 88, y);
      y += 34;
    });

    // Two scheme boxes
    y += 18;
    const boxW = (W - 176 - 24) / 2;
    const boxH = 228;
    const boxes = [
      { x: 88, s: res.schemeA, bg: '#eef4fb', border: '#c8dcf2', color: '#1f5494' },
      { x: 88 + boxW + 24, s: res.schemeB, bg: '#fdf4ea', border: '#eed4b8', color: '#a85c16' }
    ];
    boxes.forEach(function (b) {
      ctx.fillStyle = b.bg;
      ctx.fillRect(b.x, y, boxW, boxH);
      ctx.strokeStyle = b.border;
      ctx.lineWidth = 2;
      ctx.strokeRect(b.x, y, boxW, boxH);

      ctx.fillStyle = b.color;
      ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const nameLns = wrapCanvasLines(ctx, b.s.name, boxW - 40, 2);
      let by = y + 40;
      nameLns.forEach(function (ln) { ctx.fillText(ln, b.x + 20, by); by += 30; });

      ctx.fillStyle = '#18202c';
      ctx.font = '700 42px ui-monospace, Menlo, monospace';
      ctx.fillText(b.s.entropyBits.toFixed(2) + ' bit', b.x + 20, y + 136);

      ctx.fillStyle = '#586475';
      ctx.font = '400 21px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const sumLns = wrapCanvasLines(ctx, b.s.summary, boxW - 40, 1);
      ctx.fillText(sumLns[0] || '', b.x + 20, y + 174);
      ctx.fillStyle = b.s.meetsFocus ? '#176b47' : '#b4342a';
      ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText('重点档位：' + b.s.focusResult.durationText + '（' + (b.s.meetsFocus ? '达标' : '未达标') + '）', b.x + 20, y + 208);
    });

    // Ladder table
    y += boxH + 42;
    ctx.fillStyle = '#18202c';
    ctx.font = '700 26px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText('五档试探速率阶梯（' + res.settings.quantile.shortLabel + '，目标 ' + res.settings.targetYears + ' 年）', 88, y);
    y += 22;

    const colX = [88, 350, 560, 780];
    ctx.fillStyle = '#f6f5f0';
    ctx.fillRect(88, y, W - 176, 46);
    ctx.fillStyle = '#586475';
    ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText('档位', colX[0] + 10, y + 30);
    ctx.fillText('速率', colX[1], y + 30);
    ctx.fillText('方案 A', colX[2], y + 30);
    ctx.fillText('方案 B', colX[3], y + 30);
    y += 46;

    for (let i = 0; i < res.schemeA.tierResults.length; i++) {
      const ta = res.schemeA.tierResults[i];
      const tb = res.schemeB.tierResults[i];
      const isFocus = ta.id === res.settings.focusTier.id;
      if (isFocus) {
        ctx.fillStyle = '#eef4fb';
        ctx.fillRect(88, y, W - 176, 58);
      }
      ctx.strokeStyle = '#e5e8ed';
      ctx.beginPath();
      ctx.moveTo(88, y + 58); ctx.lineTo(W - 88, y + 58); ctx.stroke();

      ctx.fillStyle = '#18202c';
      ctx.font = (isFocus ? '700' : '500') + ' 21px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText(ta.label + (isFocus ? ' ★' : ''), colX[0] + 10, y + 37);
      ctx.font = '400 20px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#586475';
      ctx.fillText(ta.rateText, colX[1], y + 37);
      ctx.fillStyle = ta.meetsTarget ? '#176b47' : '#b4342a';
      ctx.fillText(ta.durationText, colX[2], y + 37);
      ctx.fillStyle = tb.meetsTarget ? '#176b47' : '#b4342a';
      ctx.fillText(tb.durationText, colX[3], y + 37);
      y += 58;
    }

    // Suggestions summary
    y += 38;
    ctx.fillStyle = '#18202c';
    ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText('达标最小改动', 88, y);
    y += 34;
    ctx.fillStyle = '#364152';
    ctx.font = '400 21px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    const sugLines = res.suggestions.length === 0
      ? ['两套方案在当前重点档位下均已达标。']
      : res.suggestions.slice(0, 3).map(function (s) { return '• ' + s.title; });
    sugLines.forEach(function (sl) {
      const wrapped = wrapCanvasLines(ctx, sl, W - 176, 1);
      ctx.fillText(wrapped[0] || '', 88, y);
      y += 32;
    });

    // Footer boundary note
    ctx.fillStyle = '#758194';
    ctx.font = '400 19px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText('注：仅按均匀独立随机纯穷举公式估算，不适用于人脑自编密码；参考速率为假设刻度，非实测。', 88, H - 84);

    canvas.toBlob(function (blob) { cb(blob); }, 'image/png');
  }

  function initWordlistChips() {
    document.querySelectorAll('.chip-row[data-wl-side]').forEach(function (row) {
      const side = row.getAttribute('data-wl-side').toLowerCase();
      core.WORDLIST_PRESETS.forEach(function (p) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chip-btn';
        btn.textContent = p.label;
        btn.addEventListener('click', function () {
          $(side + '_wordlistSize').value = String(p.size);
          recompute(false);
        });
        row.appendChild(btn);
      });
    });
  }

  function initPresets() {
    const row = $('presetRow');
    core.PRESET_SCENARIOS.forEach(function (sc, idx) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn' + (idx === 0 ? ' active' : '');
      btn.textContent = sc.label;
      btn.setAttribute('data-preset-id', sc.id);
      btn.addEventListener('click', function () {
        document.querySelectorAll('.preset-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state = core.clone(sc.input);
        undoSnapshot = null;
        $('undoBar').classList.remove('show');
        writeForm(state);
        recompute(true);
        setStatus('已加载虚构示例：' + sc.label);
      });
      row.appendChild(btn);
    });
  }

  function bindEvents() {
    document.querySelectorAll('.mode-tabs .mode-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const side = btn.parentElement.getAttribute('data-side');
        const mode = btn.getAttribute('data-mode');
        const key = side === 'A' ? 'schemeA' : 'schemeB';
        state = readForm();
        state[key].mode = mode;
        writeSchemeToForm(side.toLowerCase(), state[key]);
        recompute(true);
      });
    });

    ['a', 'b'].forEach(function (p) {
      $(p + '_useCustomPool').addEventListener('change', function () {
        const checked = $(p + '_useCustomPool').checked;
        $(p + '_poolChecks').style.display = checked ? 'none' : '';
        $(p + '_customPoolWrap').style.display = checked ? '' : 'none';
        recompute(false);
      });
    });

    document.querySelectorAll('input, select').forEach(function (el) {
      if (el.id === 'fileImport' || el.id === 'a_useCustomPool' || el.id === 'b_useCustomPool') return;
      const ev = (el.tagName === 'SELECT' || el.type === 'checkbox') ? 'change' : 'input';
      el.addEventListener(ev, function () { recompute(false); });
    });

    $('btnUndo').addEventListener('click', function () {
      if (!undoSnapshot) return;
      state = core.clone(undoSnapshot);
      undoSnapshot = null;
      $('undoBar').classList.remove('show');
      writeForm(state);
      recompute(true);
      setStatus('已撤销上次采用，恢复先前设置。');
    });

    $('btnCsv').addEventListener('click', function () {
      if (!lastResult || !lastResult.ok) return;
      const csv = core.toCSV(lastResult);
      triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'password-math-report.csv');
      setStatus('已导出 CSV 对照表。');
    });

    $('btnMd').addEventListener('click', function () {
      if (!lastResult || !lastResult.ok) return;
      const md = core.toMarkdown(lastResult);
      triggerDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), 'password-math-report.md');
      setStatus('已导出 Markdown 报告。');
    });

    $('btnPng').addEventListener('click', function () {
      if (!lastResult || !lastResult.ok) return;
      buildPngBlob(lastResult, function (blob) {
        if (!blob) { setStatus('生成 PNG 失败。'); return; }
        triggerDownload(blob, 'password-math-card.png');
        setStatus('已导出 1080×1350 结果卡 PNG。');
      });
    });

    $('btnJson').addEventListener('click', function () {
      if (!lastResult || !lastResult.ok) return;
      const payload = JSON.stringify({ version: '1.0.0', app: 'password-math', input: state }, null, 2);
      triggerDownload(new Blob([payload], { type: 'application/json;charset=utf-8' }), 'password-math-backup.json');
      setStatus('已导出 JSON 配置备份。');
    });

    $('btnImport').addEventListener('click', function () {
      $('fileImport').value = '';
      $('fileImport').click();
    });

    $('fileImport').addEventListener('change', function (e) {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const parsed = JSON.parse(String(reader.result || ''));
          const candidate = parsed && parsed.input ? parsed.input : parsed;
          const check = core.compute(candidate);
          if (!check.ok) {
            setStatus('导入失败：备份文件内容校验未通过（' + check.errors[0].message + '），已保留当前配置。');
            return;
          }
          state = core.clone(candidate);
          undoSnapshot = null;
          $('undoBar').classList.remove('show');
          writeForm(state);
          recompute(true);
          setStatus('已导入 JSON 备份并完成重算。');
        } catch (err) {
          setStatus('导入失败：JSON 格式无法解析，已保留当前配置。');
        }
      };
      reader.readAsText(file, 'utf-8');
    });

    $('btnSave').addEventListener('click', function () {
      const cur = readForm();
      const check = core.compute(cur);
      if (!check.ok) {
        setStatus('当前输入有误，未保存到本机。');
        return;
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: '1.0.0', input: cur }));
        setStatus('已保存到本机浏览器，刷新页面后将自动恢复。');
      } catch (err) {
        setStatus('保存失败：浏览器本地存储不可用。');
      }
    });

    $('btnReset').addEventListener('click', function () {
      try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
      state = core.defaultInput();
      undoSnapshot = null;
      $('undoBar').classList.remove('show');
      writeForm(state);
      recompute(true);
      setStatus('已恢复默认虚构示例并清除本机保存记录。');
    });
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      const cand = parsed && parsed.input ? parsed.input : parsed;
      const check = core.compute(cand);
      if (check.ok) {
        state = core.clone(cand);
        return true;
      }
    } catch (e) {}
    return false;
  }

  initPresets();
  initWordlistChips();
  bindEvents();
  const restored = loadSaved();
  writeForm(state);
  recompute(true);
  if (restored) {
    setStatus('已从本机存储恢复上次保存的配置。');
  }
})();
