// The results charts. Every number comes from matrix.json (docs/evidence/matrix.json, copied by `npm run site`).
const $ = (s, el = document) => el.querySelector(s);
const n = (v) => Number(v).toLocaleString('en-US');
const reason = (r) => (r.reason || '').replace('invalid_exact_stellar_payload_', '').replace('policypass_', '');
const tx = (h) => `<a href="https://stellar.expert/explorer/testnet/tx/${h}">${h.slice(0, 8)}…</a>`;
const cell = (r) => r.got === 'pass'
  ? (r.settle ? `paid ${tx(r.settle.transaction)}, fee ${n(r.settle.feeStroops)}` : 'verified')
  : `refused: <code>${reason(r)}</code>${(r.message || '').match(/fee (\d+)/) ? ` (${n(r.message.match(/fee (\d+)/)[1])})` : ''}`;
const short = (label) => label.replace('smart account, ', '').replace(' (WebAuthn secp256r1)', '').replace(' (simple_threshold)', '')
  .replace('smart account deployed as a ', '').replace(' *', '').replace('classic account (G..., ed25519)', 'classic account').replace('ed25519 + spending_limit policy', 'spending_limit policy');

const COLS = {
  'stock': 'Standard, first payment', 'stock-next': 'Standard, ongoing',
  'policypass-default-first': 'PolicyPass default, first payment', 'policypass-setup-sponsored': 'PolicyPass, setup sponsored',
  'policypass-default-next': 'PolicyPass default, ongoing',
};

/** One chart + table panel with tabs. views: [{ tab, bars: [{ label, value, display, accent, title, sub, lines }], max, ref, table }] */
function panel(root, views, unit) {
  const id = root.id;
  root.innerHTML = `
    <div class="panel-bar">
      <div role="tablist" aria-label="Payment type">${views.map((v, i) => `<button role="tab" id="${id}-tab-${i}" aria-controls="${id}-view" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${v.tab}</button>`).join('')}</div>
      <div class="toggle" role="group" aria-label="View as"><button type="button" aria-pressed="true" data-mode="chart">Chart</button><button type="button" aria-pressed="false" data-mode="table">Table</button></div>
    </div>
    <div id="${id}-view" role="tabpanel" class="view"></div>
    <div class="tip" role="tooltip" id="${id}-tip" hidden></div>`;
  const view = $(`#${id}-view`, root), tip = $(`#${id}-tip`, root);
  let current = 0, mode = 'chart', pinned = null;
  const tabs = [...root.querySelectorAll('[role=tab]')];

  const hide = () => { if (!pinned) tip.hidden = true; };
  const show = (bar, b) => {
    tip.innerHTML = `<p class="tip-title">${b.title}</p><p class="tip-sub">${b.sub}</p><ul>${b.lines.map((l) => `<li>${l}</li>`).join('')}</ul>
      <p class="tip-hint">${pinned === bar ? 'Kept open · Esc to close' : 'Select to keep open'}</p>`;
    tip.hidden = false;
    const r = bar.getBoundingClientRect(), p = root.getBoundingClientRect();
    tip.style.top = `${r.bottom - p.top + 8}px`;
    tip.style.left = `${Math.max(0, Math.min(r.left - p.left, p.width - tip.offsetWidth))}px`;
  };

  function render() {
    pinned = null; tip.hidden = true;
    const v = views[current];
    view.setAttribute('aria-labelledby', `${id}-tab-${current}`);
    if (mode === 'table') { view.innerHTML = `<div class="table-wrap">${v.table}</div>`; return; }
    const f = (x) => x / v.max;
    view.innerHTML = `<div class="chart">${v.bars.map((b, i) => `
      <div class="row"><span class="label" id="${id}-l${i}">${b.label}</span>
        <div class="track"><button type="button" class="bar${b.accent ? ' accent' : ''}" style="--f:${f(b.value)}" data-i="${i}"
          aria-labelledby="${id}-l${i} ${id}-v${i}" aria-describedby="${id}-tip" aria-expanded="false"></button>
          <span class="value" id="${id}-v${i}">${b.display}</span></div></div>`).join('')}
      ${v.ref ? `<div class="ref" style="--f:${f(v.ref.value)}"><span>${v.ref.label}</span></div>` : ''}
    </div><p class="axis">${unit}</p>`;
    view.querySelectorAll('.bar').forEach((bar) => {
      const b = v.bars[bar.dataset.i];
      bar.addEventListener('mouseenter', () => !pinned && show(bar, b));
      bar.addEventListener('mouseleave', hide);
      bar.addEventListener('focus', () => !pinned && show(bar, b));
      bar.addEventListener('blur', hide);
      bar.addEventListener('click', () => {
        const was = pinned === bar;
        if (pinned) pinned.setAttribute('aria-expanded', 'false');
        pinned = was ? null : bar;
        bar.setAttribute('aria-expanded', String(!was));
        show(bar, b);
      });
    });
  }

  const select = (i) => {
    tabs.forEach((t, j) => { t.setAttribute('aria-selected', String(i === j)); t.tabIndex = i === j ? 0 : -1; });
    current = i; render();
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(i));
    t.addEventListener('keydown', (e) => {
      const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (k) { const j = (i + k + tabs.length) % tabs.length; select(j); tabs[j].focus(); }
    });
  });
  root.querySelectorAll('.toggle button').forEach((b) => b.addEventListener('click', () => {
    mode = b.dataset.mode;
    root.querySelectorAll('.toggle button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    render();
  }));
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pinned) { const b = pinned; pinned = null; b.setAttribute('aria-expanded', 'false'); tip.hidden = true; b.focus(); } });
  document.addEventListener('click', (e) => { if (pinned && !root.contains(e.target)) { pinned.setAttribute('aria-expanded', 'false'); pinned = null; tip.hidden = true; } });
  render();
}

function table(m, cols, group) {
  const rows = m.results.stock.filter((r) => r.group === group);
  return `<table><thead><tr><th scope="col">${group === 'honest' ? 'Wallet' : 'Tampered payment'}</th>${cols.map((c) => `<th scope="col">${COLS[c]}</th>`).join('')}</tr></thead><tbody>${
    rows.map((row) => `<tr><th scope="row">${group === 'honest' ? short(row.label) : row.label}</th>${cols.map((c) => {
      const r = m.results[c].find((x) => x.id === row.id);
      return `<td class="${r.ok ? 'ok' : 'bad'}">${cell(r)}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table>`;
}

fetch('matrix.json').then((r) => r.json()).then((m) => {
  const at = new Date(m.at);
  const when = `${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' })}, ${at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Chicago' })} CST`;
  const honest = (c) => m.results[c].filter((r) => r.group === 'honest');
  const tamper = (c) => m.results[c].filter((r) => r.group === 'tamper');

  // 1. Who gets paid: honest wallets accepted, out of 6.
  const paid = (c, accent, sub) => {
    const rs = honest(c), k = rs.filter((r) => r.got === 'pass').length;
    return { label: COLS[c], value: k, display: `${k} of ${rs.length}`, accent, title: COLS[c], sub: `${sub} · ${when}`,
      lines: rs.map((r) => `${short(r.label)}: ${r.got === 'pass' ? (r.settle ? 'paid' : 'verified') : `refused (${reason(r)})`}`) };
  };
  panel($('#chart-paid'), [
    { tab: 'Ongoing payments', max: 6, table: table(m, ['stock-next', 'policypass-default-next'], 'honest'),
      bars: [paid('stock-next', false, 'Default settings'), paid('policypass-default-next', true, 'Default settings')] },
    { tab: 'First payment', max: 6, table: table(m, ['stock', 'policypass-default-first', 'policypass-setup-sponsored'], 'honest'),
      bars: [paid('stock', false, 'Default settings'), paid('policypass-default-first', false, 'Default settings, verify only'),
        paid('policypass-setup-sponsored', true, 'Setup sponsored by the operator')] },
  ], 'Wallets accepted, out of 6 wallet kinds, each paying 0.1 XLM');

  // 2. Tampered payments refused, out of 5.
  const refused = (c, accent, sub) => {
    const rs = tamper(c), k = rs.filter((r) => r.got === 'refuse').length;
    return { label: COLS[c], value: k, display: `${k} of ${rs.length}`, accent, title: COLS[c], sub: `${sub} · ${when}`,
      lines: rs.map((r) => `${r.label}: ${reason(r)}`) };
  };
  panel($('#chart-safety'), [
    { tab: 'Default settings', max: 5, table: table(m, ['stock', 'stock-next', 'policypass-default-first', 'policypass-default-next'], 'tamper'),
      bars: [refused('stock', false, 'Default settings'), refused('stock-next', false, 'Default settings'),
        refused('policypass-default-first', false, 'Default settings'), refused('policypass-default-next', true, 'Default settings')] },
    { tab: 'Setup sponsored', max: 5, table: table(m, ['policypass-setup-sponsored'], 'tamper'),
      bars: [refused('policypass-setup-sponsored', true, `Fee bound ${n(m.matrixPolicy.maxFeeStroops)} stroops in this run`)] },
  ], 'Tampered payments refused, out of 5');

  // 3. What each payment cost PolicyPass, in stroops, against the standard 50,000-stroop ceiling.
  const fees = (c, sub) => {
    const rs = honest(c).filter((r) => r.settle);
    return { max: Math.max(...rs.map((r) => r.settle.feeStroops)),
      ref: { value: 50000, label: 'Standard ceiling 50,000' },
      table: `<table><thead><tr><th scope="col">Wallet</th><th scope="col">Fee (stroops)</th><th scope="col">Transaction</th></tr></thead><tbody>${
        rs.map((r) => `<tr><th scope="row">${short(r.label)}</th><td class="num">${n(r.settle.feeStroops)}</td><td>${tx(r.settle.transaction)}</td></tr>`).join('')}</tbody></table>`,
      bars: rs.map((r) => ({ label: short(r.label), value: r.settle.feeStroops, display: n(r.settle.feeStroops), accent: r.id === 'smart-spending-limit',
        title: short(r.label), sub: `${COLS[c]} · ${sub} · ${when}`,
        lines: [`Fee ${n(r.settle.feeStroops)} stroops (${(r.settle.feeStroops / 1e7).toFixed(4)} XLM)`, `On a 0.1 XLM payment`,
          r.settle.feeStroops > 50000 ? 'Over the standard 50,000-stroop ceiling' : 'Under the standard 50,000-stroop ceiling'] })) };
  };
  panel($('#chart-fees'), [
    { tab: 'Ongoing payments', ...fees('policypass-default-next', 'default settings') },
    { tab: 'First payment', ...fees('policypass-setup-sponsored', 'setup sponsored') },
  ], 'Fee per 0.1 XLM payment, in stroops (1 XLM = 10,000,000 stroops)');
  document.querySelectorAll('[data-matrix-at]').forEach((el) => { el.textContent = when; });
}).catch(() => {
  document.querySelectorAll('.panel').forEach((el) => { el.innerHTML = '<p class="small">The recorded results did not load. They are in <a href="https://github.com/stratoc4ster/policypass/blob/main/docs/MATRIX.md">docs/MATRIX.md</a>.</p>'; });
});

// Hero texture: a static character-density field, decorative only.
const field = $('#texture');
if (field) {
  const chars = ' .·:-=+*#';
  const rows = 14, cols = 220;
  let out = '';
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const v = Math.sin(x * 0.045 + Math.sin(y * 0.3) * 1.6) * Math.cos(y * 0.22 - x * 0.012) + Math.sin((x + y * 3) * 0.11) * 0.35;
      const fade = Math.min(1, (rows - y) / rows + 0.15);
      out += chars[Math.max(0, Math.min(chars.length - 1, Math.floor(((v + 1.35) / 2.7) * chars.length * fade)))];
    }
    out += '\n';
  }
  field.textContent = out;
}
