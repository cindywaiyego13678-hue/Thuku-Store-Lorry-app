/* ------------------------------------------------------------------
   lorry-weekly.js
   Weekly expenses: expenses are no longer deducted day by day.
   The daily Profit Report shows gross profit only. This card shows one
   week (Monday–Sunday) at a time: gross profit − the week's expenses = net profit.

   UPDATED: when adding an expense you can tick the days it was used
   (e.g. the days fuel was consumed for transport). The amount is split
   equally across the ticked days and saved as one expense row per day.
   Leave all days unticked to save a single expense on the chosen Date.
   No database change is needed.

   Add ONE line to lorry.html, after the lorry-deliveries.js line:
     <script src="js/lorry-weekly.js"></script>
------------------------------------------------------------------- */
(function () {
  const money = (n) => 'Ksh ' + Math.round(Number(n) || 0).toLocaleString();

  // Remove the old daily "Add Expense" block and stop the daily list from rendering
  const oldCat = document.getElementById('lorry-expense-category');
  if (oldCat) {
    const oldBlock = oldCat.closest('[style*="border-top"]');
    if (oldBlock) oldBlock.remove();
  }
  window.renderLorryExpensesList = function () {};

  // Monday–Sunday range containing the given YYYY-MM-DD
  function weekRange(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const dow = (new Date(y, m - 1, d).getDay() + 6) % 7; // Mon = 0
    return {
      from: localISO(new Date(y, m - 1, d - dow)),
      to: localISO(new Date(y, m - 1, d - dow + 6))
    };
  }

  function shiftWeek(days) {
    const el = document.getElementById('week-date');
    const [y, m, d] = (el.value || todayDateInputValue()).split('-').map(Number);
    el.value = localISO(new Date(y, m - 1, d + days));
    loadWeekly();
  }

  // ─── UI ───
  const reportCard = document.getElementById('profit-report-date').closest('.card');
  const card = document.createElement('div');
  card.className = 'card';
  card.id = 'weekly-card';
  card.style.marginTop = '18px';
  card.innerHTML = `
    <h3 style="margin-top:0;">🗓 Weekly Expenses &amp; Net Profit</h3>
    <p style="color:var(--muted); font-size:0.85rem; margin-top:-8px;">
      Expenses are deducted once per week (Monday–Sunday), not daily.
    </p>
    <div class="report-toolbar">
      <div class="field"><button class="secondary" onclick="weeklyShift(-7)">◀ Prev week</button></div>
      <div class="field" style="max-width:170px;"><label>Any day in the week</label><input type="date" id="week-date"></div>
      <div class="field"><button class="secondary" onclick="weeklyShift(7)">Next week ▶</button></div>
      <div class="field"><button class="secondary" onclick="weeklyThis()">This week</button></div>
    </div>
    <div id="week-summary"></div>

    <div id="wk-add-block" style="margin-top:16px; padding-top:12px; border-top:1px solid var(--border, #2a3b52);">
      <h4 style="margin-bottom:8px;">Add Expense</h4>
      <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end;">
        <div class="field" style="min-width:130px;"><label>Date</label><input type="date" id="wk-exp-date"></div>
        <div class="field" style="min-width:140px;"><label>Category</label>
          <select id="wk-exp-category">
            <option>Fuel</option><option>Maintenance</option><option>Wages</option>
            <option>Tolls/Parking</option><option>Other</option>
          </select></div>
        <div class="field" style="min-width:170px; flex:1;"><label>Description</label>
          <input type="text" id="wk-exp-description" placeholder="e.g. Diesel top-up"></div>
        <div class="field" style="min-width:110px;"><label>Amount (Ksh)</label>
          <input type="number" id="wk-exp-amount" min="0" step="1" placeholder="0" oninput="weeklyDaysNote()"></div>
        <div class="field"><button onclick="weeklyAddExpense()">Add Expense</button></div>
      </div>

      <div style="margin-top:8px;">
        <label style="font-size:0.85rem; color:var(--muted);">
          Days this expense was used <span style="font-weight:400;">(optional — e.g. the days fuel was used for transport. Tick the days and the amount is split equally; leave empty for a single day.)</span>
        </label>
        <div id="wk-days" style="display:flex; gap:8px; flex-wrap:wrap; margin-top:6px;"></div>
        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-top:6px;">
          <button class="secondary" type="button" onclick="weeklyDaysAll(true)" style="padding:4px 10px; font-size:0.8rem;">All 7 days</button>
          <button class="secondary" type="button" onclick="weeklyDaysAll(false)" style="padding:4px 10px; font-size:0.8rem;">Clear</button>
          <span id="wk-days-note" style="font-weight:700; font-size:0.85rem;"></span>
        </div>
      </div>
    </div>
    <div id="week-expenses" style="margin-top:10px;"></div>
  `;
  reportCard.parentNode.insertBefore(card, reportCard.nextSibling);

  window.weeklyShift = shiftWeek;
  window.weeklyThis = function () {
    document.getElementById('week-date').value = todayDateInputValue();
    loadWeekly();
  };

  // ─── DAY PICKER (the week that contains the expense Date) ───
  const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  function renderDayChecks() {
    const box = document.getElementById('wk-days');
    if (!box) return;
    const base = document.getElementById('wk-exp-date').value || todayDateInputValue();
    const { from } = weekRange(base);
    const [y, m, d] = from.split('-').map(Number);
    box.innerHTML = DAY_NAMES.map((name, i) => {
      const iso = localISO(new Date(y, m - 1, d + i));
      const dayNum = Number(iso.split('-')[2]);
      return `<label style="display:flex; align-items:center; gap:4px; border:1px solid var(--border, #33455c); border-radius:8px; padding:4px 8px; cursor:pointer;">
        <input type="checkbox" value="${iso}" onchange="weeklyDaysNote()"> ${name} ${dayNum}</label>`;
    }).join('');
    weeklyDaysNote();
  }

  function tickedDays() {
    return Array.from(document.querySelectorAll('#wk-days input:checked')).map(i => i.value).sort();
  }

  window.weeklyDaysAll = function (on) {
    document.querySelectorAll('#wk-days input').forEach(i => { i.checked = on; });
    weeklyDaysNote();
  };

  window.weeklyDaysNote = function () {
    const el = document.getElementById('wk-days-note');
    if (!el) return;
    const n = tickedDays().length;
    const amount = Number(document.getElementById('wk-exp-amount').value) || 0;
    if (!n) { el.textContent = ''; return; }
    el.textContent = amount > 0
      ? `${n} day${n === 1 ? '' : 's'} × about ${money(amount / n)} each`
      : `${n} day${n === 1 ? '' : 's'} selected`;
  };

  // Changing the expense Date moves the picker to that date's week
  document.getElementById('wk-exp-date').addEventListener('change', renderDayChecks);

  // ─── PERIOD REPORT (any From – To dates) ───
  // Expenses stay on the date they were spent; this report just adds up any stretch of time.
  const pcard = document.createElement('div');
  pcard.className = 'card';
  pcard.id = 'period-card';
  pcard.style.marginTop = '18px';
  pcard.innerHTML = `
    <style>
      #period-card table { width:100%; border-collapse:collapse; font-size:0.85rem; }
      #period-card th, #period-card td { padding:7px 8px; text-align:left; white-space:nowrap; }
      #period-card th.num, #period-card td.num { text-align:right; }
      #period-card tbody tr + tr td { border-top:1px solid var(--border, #e2e6ea); }
      #period-card tfoot td { font-weight:800; border-top:2px solid var(--border, #33455c); }
    </style>
    <h3 style="margin-top:0;">📆 Period Report</h3>
    <p style="color:var(--muted); font-size:0.85rem; margin-top:-8px;">
      Profit for any stretch of time — use a quick button or pick the dates. Expenses are counted on the date they were spent.
    </p>
    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:6px;">
      <button class="secondary" type="button" onclick="periodQuick('week')">This week</button>
      <button class="secondary" type="button" onclick="periodQuick('month')">This month</button>
      <button class="secondary" type="button" onclick="periodQuick('3')">Last 3 months</button>
      <button class="secondary" type="button" onclick="periodQuick('4')">Last 4 months</button>
    </div>
    <div style="color:var(--muted); font-size:0.75rem; margin-bottom:8px;">"Last 3 / 4 months" = this month plus the 2 / 3 months before it, up to today.</div>
    <div class="report-toolbar">
      <div class="field" style="max-width:170px;"><label>From</label><input type="date" id="per-from"></div>
      <div class="field" style="max-width:170px;"><label>To</label><input type="date" id="per-to"></div>
      <div class="field"><button type="button" onclick="loadPeriod()">Show report</button></div>
      <div class="field"><button class="secondary" type="button" onclick="periodDownload()">⬇ Download</button></div>
    </div>
    <div id="per-body"></div>
  `;
  card.parentNode.insertBefore(pcard, card.nextSibling);

  window.periodQuick = function (kind) {
    const [y, m] = todayDateInputValue().split('-').map(Number);
    const today = todayDateInputValue();
    let from, to;
    if (kind === 'week') { const r = weekRange(today); from = r.from; to = r.to; }
    else if (kind === 'month') { from = localISO(new Date(y, m - 1, 1)); to = localISO(new Date(y, m, 0)); }
    else { const n = Number(kind); from = localISO(new Date(y, m - 1 - (n - 1), 1)); to = today; }
    document.getElementById('per-from').value = from;
    document.getElementById('per-to').value = to;
    loadPeriod();
  };

  // The database returns at most 1,000 rows per request, so read every page — otherwise a long period
  // would silently add up only the first 1,000 sales.
  async function fetchAll(buildQuery) {
    const out = [], size = 1000;
    for (let i = 0; ; i += size) {
      const { data, error } = await buildQuery().range(i, i + size - 1);
      if (error) throw error;
      out.push(...(data || []));
      if (!data || data.length < size) break;
    }
    return out;
  }

  let periodSeq = 0, periodData = null;
  const monthKey = (iso) => iso.slice(0, 7);
  const monthLabel = (k) => { const [y, m] = k.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-KE', { month: 'short', year: 'numeric' }); };

  window.loadPeriod = async function () {
    const body = document.getElementById('per-body');
    const from = document.getElementById('per-from').value, to = document.getElementById('per-to').value;
    periodData = null;
    if (!from || !to) { body.innerHTML = '<div class="empty-state">Pick both the From and To dates.</div>'; return; }
    if (from > to) { body.innerHTML = '<div class="empty-state">The From date is after the To date.</div>'; return; }
    if (!navigator.onLine) { body.innerHTML = '<div class="empty-state">The period report needs internet.</div>'; return; }
    const seq = ++periodSeq;
    body.innerHTML = '<div class="empty-state">Loading...</div>';

    const start = dayStartISO(from), end = dayEndISO(to);
    let sales, exps;
    try {
      [sales, exps] = await Promise.all([
        fetchAll(() => supabaseClient.from('lorry_sales')
          .select('quantity, unit_price, unit_cost, created_at, store_products(cost)')
          .gte('created_at', start).lte('created_at', end).order('created_at').order('id')),
        fetchAll(() => supabaseClient.from('expenses')
          .select('category, amount, created_at')
          .gte('created_at', start).lte('created_at', end).order('created_at').order('id'))
      ]);
    } catch (e) {
      if (seq === periodSeq) body.innerHTML = `<div class="empty-state">Error: ${escapeHtml(e.message)}</div>`;
      return;
    }
    if (seq !== periodSeq) return;   // a newer request replaced this one

    // every month in the range, even months with nothing in them
    const months = {};
    const [fy, fm] = from.split('-').map(Number), [ty, tm] = to.split('-').map(Number);
    for (let y = fy, m = fm; y < ty || (y === ty && m <= tm); m++) {
      if (m > 12) { m = 1; y++; }
      const k = `${y}-${String(m).padStart(2, '0')}`;
      months[k] = { rev: 0, cost: 0, exp: 0 };
      if (y === ty && m === tm) break;
    }
    sales.forEach(r => {
      const k = monthKey(localISO(new Date(r.created_at)));
      const mo = months[k] || (months[k] = { rev: 0, cost: 0, exp: 0 });
      mo.rev += Number(r.quantity) * Number(r.unit_price);
      mo.cost += Number(r.quantity) * Number(r.unit_cost ?? r.store_products?.cost ?? 0);
    });
    const cats = {};
    exps.forEach(e => {
      const k = monthKey(localISO(new Date(e.created_at)));
      const mo = months[k] || (months[k] = { rev: 0, cost: 0, exp: 0 });
      mo.exp += Number(e.amount);
      cats[e.category || 'Other'] = (cats[e.category || 'Other'] || 0) + Number(e.amount);
    });

    const monthRows = Object.keys(months).sort().map(k => ({ key: k, ...months[k], gross: months[k].rev - months[k].cost, net: months[k].rev - months[k].cost - months[k].exp }));
    const tot = monthRows.reduce((t, r) => ({ rev: t.rev + r.rev, cost: t.cost + r.cost, exp: t.exp + r.exp }), { rev: 0, cost: 0, exp: 0 });
    tot.gross = tot.rev - tot.cost; tot.net = tot.gross - tot.exp;
    const catRows = Object.entries(cats).sort((a, b) => b[1] - a[1]);
    periodData = { from, to, monthRows, catRows, tot };

    const col = (v) => (v >= 0 ? '#1a7f37' : '#c0392b');
    const box = (label, val, color) => `<div><div style="color:var(--muted); font-size:0.75rem;">${label}</div>
      <div style="font-weight:800; font-size:1.15rem;${color ? ` color:${color};` : ''}">${val}</div></div>`;
    const days = Math.round((new Date(to + 'T12:00:00') - new Date(from + 'T12:00:00')) / 86400000) + 1;

    body.innerHTML = `
      <div style="font-weight:700; margin:8px 0;">${formatLedgerDate(from)} – ${formatLedgerDate(to)} <span style="font-weight:400; color:var(--muted);">(${days} day${days === 1 ? '' : 's'}, ${sales.length} sale${sales.length === 1 ? '' : 's'})</span></div>
      <div style="display:flex; gap:20px; flex-wrap:wrap;">
        ${box('Revenue', money(tot.rev))}
        ${box('Cost', money(tot.cost))}
        ${box('Gross Profit', money(tot.gross), col(tot.gross))}
        ${box('Expenses', '-' + money(tot.exp), '#c0392b')}
        ${box('Net Profit', money(tot.net), col(tot.net))}
      </div>

      <h4 style="margin:14px 0 4px;">Month by month</h4>
      <div style="overflow-x:auto;"><table>
        <thead><tr><th>Month</th><th class="num">Revenue</th><th class="num">Cost</th><th class="num">Gross</th><th class="num">Expenses</th><th class="num">Net profit</th></tr></thead>
        <tbody>${monthRows.map(r => `<tr>
          <td>${monthLabel(r.key)}</td><td class="num">${money(r.rev)}</td><td class="num">${money(r.cost)}</td>
          <td class="num" style="color:${col(r.gross)};">${money(r.gross)}</td>
          <td class="num" style="color:#c0392b;">${r.exp ? '-' + money(r.exp) : '—'}</td>
          <td class="num" style="font-weight:700; color:${col(r.net)};">${money(r.net)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>TOTAL</td><td class="num">${money(tot.rev)}</td><td class="num">${money(tot.cost)}</td>
          <td class="num" style="color:${col(tot.gross)};">${money(tot.gross)}</td>
          <td class="num" style="color:#c0392b;">-${money(tot.exp)}</td>
          <td class="num" style="color:${col(tot.net)};">${money(tot.net)}</td></tr></tfoot>
      </table></div>

      <h4 style="margin:14px 0 4px;">Expenses by category</h4>
      ${catRows.length ? `<div style="overflow-x:auto;"><table>
        <thead><tr><th>Category</th><th class="num">Amount</th><th class="num">% of expenses</th></tr></thead>
        <tbody>${catRows.map(([c, v]) => `<tr><td>${escapeHtml(c)}</td><td class="num">${money(v)}</td><td class="num">${tot.exp ? Math.round(v / tot.exp * 100) : 0}%</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>TOTAL</td><td class="num">${money(tot.exp)}</td><td class="num">100%</td></tr></tfoot>
      </table></div>` : '<div class="empty-state">No expenses in this period.</div>'}`;
  };

  // CSV of the report on screen (opens in Excel / Google Sheets)
  window.periodDownload = function () {
    if (!periodData) { alert('Show a report first, then download it.'); return; }
    const { from, to, monthRows, catRows, tot } = periodData;
    const esc = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    const lines = [esc(`Period report ${from} to ${to}`), '',
      ['Month', 'Revenue', 'Cost', 'Gross profit', 'Expenses', 'Net profit'].map(esc).join(',')];
    monthRows.forEach(r => lines.push([esc(monthLabel(r.key)), Math.round(r.rev), Math.round(r.cost), Math.round(r.gross), Math.round(r.exp), Math.round(r.net)].join(',')));
    lines.push([esc('TOTAL'), Math.round(tot.rev), Math.round(tot.cost), Math.round(tot.gross), Math.round(tot.exp), Math.round(tot.net)].join(','));
    lines.push('', ['Expense category', 'Amount'].map(esc).join(','));
    catRows.forEach(([c, v]) => lines.push([esc(c), Math.round(v)].join(',')));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `period-report_${from}_to_${to}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  // ─── LOAD WEEK ───
  window.loadWeekly = async function () {
    const dateEl = document.getElementById('week-date');
    if (!dateEl.value) dateEl.value = todayDateInputValue();
    const { from, to } = weekRange(dateEl.value);
    const sumEl = document.getElementById('week-summary');
    const listEl = document.getElementById('week-expenses');
    const hadDate = document.getElementById('wk-exp-date').value;
    document.getElementById('wk-exp-date').value = hadDate || dateEl.value;
    if (!hadDate) renderDayChecks();

    if (!navigator.onLine) { sumEl.innerHTML = '<div class="empty-state">Weekly report needs internet.</div>'; return; }
    sumEl.innerHTML = '<div class="empty-state">Loading...</div>';

    const start = dayStartISO(from), end = dayEndISO(to);
    const [salesRes, expRes] = await Promise.all([
      supabaseClient.from('lorry_sales')
        .select('quantity, unit_price, unit_cost, store_products(cost)')
        .gte('created_at', start).lte('created_at', end),
      supabaseClient.from('expenses').select('*')
        .gte('created_at', start).lte('created_at', end)
        .order('created_at', { ascending: true })
    ]);
    if (salesRes.error) { sumEl.innerHTML = `<div class="empty-state">Error: ${escapeHtml(salesRes.error.message)}</div>`; return; }
    if (expRes.error) { sumEl.innerHTML = `<div class="empty-state">Error: ${escapeHtml(expRes.error.message)}</div>`; return; }

    const sales = salesRes.data || [], expenses = expRes.data || [];
    const revenue = sales.reduce((s, r) => s + r.quantity * r.unit_price, 0);
    const cost = sales.reduce((s, r) => s + r.quantity * (r.unit_cost ?? r.store_products?.cost ?? 0), 0);
    const gross = revenue - cost;
    const totalExp = expenses.reduce((s, e) => s + Number(e.amount), 0);
    const net = gross - totalExp;
    const col = (v) => (v >= 0 ? '#1a7f37' : '#c0392b');
    const box = (label, val, color) => `<div><div style="color:var(--muted); font-size:0.75rem;">${label}</div>
      <div style="font-weight:800; font-size:1.15rem;${color ? ` color:${color};` : ''}">${val}</div></div>`;

    sumEl.innerHTML = `
      <div style="font-weight:700; margin-bottom:8px;">Week: ${formatLedgerDate(from)} – ${formatLedgerDate(to)}</div>
      <div style="display:flex; gap:20px; flex-wrap:wrap;">
        ${box('Revenue', money(revenue))}
        ${box('Cost', money(cost))}
        ${box('Gross Profit', money(gross), col(gross))}
        ${box('Weekly Expenses', '-' + money(totalExp), '#c0392b')}
        ${box('Net Profit', money(net), col(net))}
      </div>`;

    const canDelete = can('delete_entries');
    listEl.innerHTML = !expenses.length
      ? '<div class="empty-state">No expenses recorded for this week.</div>'
      : `<table>
          <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Amount</th>${canDelete ? '<th></th>' : ''}</tr></thead>
          <tbody>${expenses.map(e => `
            <tr>
              <td>${formatLedgerDate(localISO(new Date(e.created_at)))}</td>
              <td>${escapeHtml(e.category)}</td>
              <td>${escapeHtml(e.description || '—')}</td>
              <td style="color:#c0392b; font-weight:600;">${money(e.amount)}</td>
              ${canDelete ? `<td><button class="secondary" onclick="weeklyDeleteExpense('${e.id}')">Delete</button></td>` : ''}
            </tr>`).join('')}</tbody>
        </table>`;
  };

  // ─── ADD / DELETE EXPENSE ───
  window.weeklyAddExpense = async function () {
    const day = document.getElementById('wk-exp-date').value || todayDateInputValue();
    const category = document.getElementById('wk-exp-category').value;
    const description = document.getElementById('wk-exp-description').value.trim();
    const amount = Number(document.getElementById('wk-exp-amount').value);
    if (!amount || isNaN(amount) || amount <= 0) { alert('Please enter a valid expense amount.'); return; }

    const days = tickedDays();
    let parts;   // [{ day, amount }]
    if (!days.length) {
      parts = [{ day, amount }];
    } else {
      // equal split in cents; any leftover cents go to the first days
      const n = days.length;
      const totalC = Math.round(amount * 100);
      const baseC = Math.floor(totalC / n);
      const remC = totalC - baseC * n;
      parts = days.map((dy, i) => ({ day: dy, amount: (baseC + (i < remC ? 1 : 0)) / 100 }));
    }

    const rows = parts.map((p, i) => {
      const [y, m, d] = p.day.split('-').map(Number);
      const note = parts.length > 1 ? `(day ${i + 1} of ${parts.length}, total ${money(amount)})` : '';
      const desc = [description, note].filter(Boolean).join(' ');
      return {
        category, description: desc || null, amount: p.amount,
        recorded_by: currentStaff.id, created_at: new Date(y, m - 1, d, 12, 0, 0).toISOString()
      };
    });

    const { error } = await supabaseClient.from('expenses').insert(rows);
    if (error) { alert('Error saving expense: ' + error.message); return; }

    document.getElementById('wk-exp-description').value = '';
    document.getElementById('wk-exp-amount').value = '';
    weeklyDaysAll(false);
    document.getElementById('week-date').value = parts[0].day; // jump to the week just edited
    await loadWeekly();
  };

  window.weeklyDeleteExpense = async function (id) {
    if (!confirm('Delete this expense?')) return;
    const { error } = await supabaseClient.from('expenses').delete().eq('id', id);
    if (error) { alert('Error deleting expense: ' + error.message); return; }
    await loadWeekly();
  };

  document.getElementById('week-date').addEventListener('change', loadWeekly);

  // Wait for login to finish, then load this week
  const wait = setInterval(() => {
    if (typeof currentStaff !== 'undefined' && currentStaff) {
      clearInterval(wait);
      document.getElementById('week-date').value = todayDateInputValue();
      document.getElementById('wk-exp-date').value = todayDateInputValue();
      renderDayChecks();
      // access switches (Staff page → Permissions)
      if (!can('add_expenses')) document.getElementById('wk-add-block').style.display = 'none';
      if (!can('view_profit')) {
        ['week-summary', 'week-expenses'].forEach(id => { document.getElementById(id).style.display = 'none'; });
        const tb = document.querySelector('#weekly-card .report-toolbar'); if (tb) tb.style.display = 'none';
        document.getElementById('period-card').style.display = 'none';
        if (!can('add_expenses')) card.style.display = 'none';
      }
      loadWeekly();
      if (can('view_profit')) periodQuick('month');
    }
  }, 300);
})();
