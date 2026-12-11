/* ------------------------------------------------------------------
   lorry-customers.js — Customer Accounts
   One account per customer: every delivery (products, qty, price),
   every payment (cash / M-Pesa) and the credit balance, each with a date.
   Balance = total delivered − total paid.
   Pick a customer to see each day's orders, cash / M-Pesa payments and credit,
   and to record a credit payment (shows credit before → after).
   A "Pay" button on every row of the All customers list opens a quick
   popup to record a credit payment (amount, Pay in full, method, date).
   Saving a delivery also takes the stock off the lorry and records the
   sales, so the Profit Report stays correct.
   Customer details (name, phone, location, notes) can be edited with the
   ✏️ Edit button on an open account. Needs the `notes` column and an UPDATE
   policy on lorry_customer_ledger.
   Requires lorry-customer-ledger.sql (run once in Supabase).

   UPDATED:
   - Add Past Record: the order total is optional. Leave it empty and fill
     "Paid on the order day" to record a payment only (no order row).
   - A credit payment can be MORE than the credit owed. The extra stays on
     the account as an "Advance" (negative balance) and is used up by the
     customer's next delivery.
------------------------------------------------------------------- */
(function () {
  let accounts = [];      // grouped customers
  let custQty = {}, custPrice = {};
  let deliveryTotal = 0;
  let selectedKey = '';   // customer account currently open
  let openDay = '';       // day (YYYY-MM-DD) whose entries are open for correction (admin)

  const money = (n) => 'Ksh ' + Math.round(Number(n) || 0).toLocaleString();
  // balance > 0 = owes, balance < 0 = customer has paid in advance
  const ceDis = () => (can('edit_entries') ? '' : 'disabled');
  const creditText = (n) => n < 0 ? 'Advance ' + money(-n) : money(n);
  const leftText = (n) => n > 0 ? money(n) + ' still owed' : (n < 0 ? 'advance ' + money(-n) : 'account cleared');
  const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
  const keyOf = (name) => (name || '').trim().toLowerCase();

  // ─── UI ───
  const reportCard = document.getElementById('profit-report-date').closest('.card');
  const card = document.createElement('div');
  card.className = 'card';
  card.id = 'customers-card';
  card.style.marginBottom = '18px';
  card.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
      <h3 style="margin:0;">👥 Customer Accounts</h3>
      <div style="display:flex; gap:8px;">
        <button onclick="custToggleForm()">+ New Delivery</button>
        <button class="secondary" onclick="custTogglePast()">+ Add Past Record</button>
        <button class="secondary" onclick="loadCustomers()">Refresh</button>
      </div>
    </div>
    <p style="color:var(--muted); font-size:0.85rem; margin:6px 0 10px;">
      Each customer has an account showing every delivery, every payment (cash / M-Pesa) and what they still owe, with dates.
    </p>

    <div id="cust-form" style="display:none; border:1px solid var(--border, #33455c); border-radius:8px; padding:12px; margin-bottom:12px;">
      <h4 style="margin:0 0 8px;">New Delivery <span style="font-weight:400; color:var(--muted); font-size:0.8rem;">(dated today; taken off the lorry)</span></h4>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        <div class="field" style="flex:1; min-width:160px;"><label>Customer name *</label>
          <input type="text" id="cust-name" list="cust-names" placeholder="e.g. Mary Wanjiru" autocomplete="off" onchange="custAutofill()">
          <datalist id="cust-names"></datalist></div>
        <div class="field" style="flex:1; min-width:150px;"><label>Location</label><input type="text" id="cust-location" placeholder="e.g. Kasarani, Mwiki"></div>
      </div>
      <div id="cust-items" style="max-height:280px; overflow-y:auto; border:1px solid var(--border, #e2e6ea); border-radius:8px;"></div>
      <div style="display:flex; justify-content:space-between; margin:10px 0 4px;">
        <span style="color:var(--muted); font-size:0.85rem;">Delivery total</span><strong id="cust-total">Ksh 0</strong>
      </div>
      <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end;">
        <div class="field" style="flex:1; min-width:140px;"><label>Paid now (Ksh) — leave 0 for full credit</label>
          <input type="number" id="cust-paid" min="0" step="any" placeholder="0" oninput="custUpdateBalance()"></div>
        <div class="field" style="flex:1; min-width:120px;"><label>Paid via</label>
          <select id="cust-via"><option value="cash">Cash</option><option value="mpesa">M-Pesa</option></select></div>
        <div class="field" style="flex:1; min-width:120px;"><label>Balance on credit</label>
          <div id="cust-balance" style="font-weight:800; color:#c0392b; padding:8px 0;">Ksh 0</div></div>
      </div>
      <button onclick="custSaveDelivery()" style="width:100%; margin-top:6px;">Save Delivery</button>
      <p class="error-text" id="cust-error" style="display:none;"></p>
    </div>


    <div id="cust-past" style="display:none; border:1px solid var(--border, #33455c); border-radius:8px; padding:12px; margin-bottom:12px;">
      <h4 style="margin:0 0 4px;">Add Past Customer Record</h4>
      <p style="color:var(--muted); font-size:0.8rem; margin:0 0 10px;">Written to the customer's account only — lorry stock and the Profit Report are not changed.</p>
      <div class="field"><label>Customer name *</label>
        <input type="text" id="past-name" list="cust-names" placeholder="e.g. Mary Wanjiru" autocomplete="off"></div>
      <datalist id="cust-products"></datalist>

      <h5 style="margin:8px 0 6px;">1. The order <span style="font-weight:400; color:var(--muted); font-size:0.8rem;">(customer only paid? leave the order total empty and fill "Paid on the order day")</span></h5>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        <div class="field" style="flex:1; min-width:140px;"><label>Order / payment date *</label><input type="date" id="past-date"></div>
        <div class="field" style="flex:1; min-width:140px;"><label>Order total (Ksh) — empty if payment only</label>
          <input type="number" id="past-total-input" min="0" step="any" placeholder="0" oninput="custPastRecalc()"></div>
      </div>
      <details style="margin-bottom:8px;">
        <summary style="cursor:pointer; color:var(--muted); font-size:0.85rem;">Add product details (optional — fills the total for you)</summary>
        <div id="past-lines" oninput="custPastTotal()" style="margin-top:8px;"></div>
        <button class="secondary" type="button" onclick="custPastAddLine()">+ Add product line</button>
      </details>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        <div class="field" style="flex:1; min-width:140px;"><label>Paid on the order day (Ksh)</label>
          <input type="number" id="past-del-paid" min="0" step="any" placeholder="0" oninput="custPastRecalc()"></div>
        <div class="field" style="flex:1; min-width:110px;"><label>Paid via</label>
          <select id="past-del-via"><option value="cash">Cash</option><option value="mpesa">M-Pesa</option></select></div>
      </div>
      <div style="display:flex; justify-content:space-between; margin:2px 0 10px;">
        <span style="color:var(--muted); font-size:0.85rem;">Credit after the order day</span>
        <strong id="past-credit" style="color:#c0392b;">Ksh 0</strong>
      </div>

      <h5 style="margin:8px 0 6px;">2. Later payments of the credit <span style="font-weight:400; color:var(--muted); font-size:0.8rem;">(one row per payment, each with its date)</span></h5>
      <div id="past-credit-pays" oninput="custPastRecalc()"></div>
      <button class="secondary" type="button" onclick="custPastAddPay()">+ Add a credit payment</button>
      <div style="display:flex; justify-content:space-between; margin:10px 0;">
        <span style="font-weight:700;">Credit still remaining</span>
        <strong id="past-remaining" style="color:#c0392b;">Ksh 0</strong>
      </div>

      <button onclick="custSavePast()" style="width:100%;">Save Past Record</button>
      <p class="error-text" id="past-err" style="display:none;"></p>
    </div>

    <div class="field" style="position:relative;"><label>Select customer account <span style="font-weight:400; color:var(--muted); font-size:0.8rem;">(type a name or phone number)</span></label>
      <div style="display:flex; gap:8px;">
        <input type="text" id="cust-pick" placeholder="Search by name or phone number..." autocomplete="off" style="flex:1;"
               oninput="custPick()" onfocus="custPick()" onblur="setTimeout(custPickHide, 200)"
               onkeydown="if(event.key==='Enter'){event.preventDefault();custPickEnter();}">
        <button class="secondary" type="button" onclick="custClearPick()" title="Clear">✕</button>
      </div>
      <div id="cust-pick-results" style="display:none; position:absolute; left:0; right:0; z-index:50; max-height:260px; overflow-y:auto; background:var(--card, #fff); color:inherit; border:1px solid var(--border, #33455c); border-radius:8px; margin-top:4px; box-shadow:0 6px 18px rgba(0,0,0,0.35);"></div></div>
    <div id="cust-owed" style="margin:2px 0 10px; font-weight:800; color:#c0392b;"></div>

    <details id="pay-report" ontoggle="if(this.open) custPayReport()" style="border:1px solid var(--border, #33455c); border-radius:8px; padding:10px; margin:0 0 12px;">
      <style>
        #pay-report table { width:100%; border-collapse:collapse; font-size:0.85rem; }
        #pay-report th, #pay-report td { padding:7px 8px; text-align:left; white-space:nowrap; vertical-align:middle; }
        #pay-report td.cust { white-space:normal; min-width:110px; }
        #pay-report th.num, #pay-report td.num { text-align:right; }
        #pay-report thead th { position:sticky; top:0; background:var(--card, #fff); z-index:1; }
        #pay-report tbody tr + tr td { border-top:1px solid var(--border, #e2e6ea); }
        #pay-report .pr-scroll { overflow:auto; max-height:min(70vh, 480px); }
      </style>
      <summary style="cursor:pointer; font-weight:800;">💰 Payments — search Cash / M-Pesa separately</summary>
      <p style="color:var(--muted); font-size:0.8rem; margin:6px 0 8px;">Filter every payment by method, amount, date or customer. Admin can switch a payment between Cash and M-Pesa — only the method changes; the amount, date and balance stay the same.</p>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <div class="field" style="flex:1 1 100%;"><label>🔍 Search customer name or phone number</label>
          <input type="text" id="pr-q" placeholder="Type a customer's name or phone number..." autocomplete="off" oninput="custPayReport()"></div>
        <div class="field" style="flex:1; min-width:110px;"><label>Method</label>
          <select id="pr-method" onchange="custPayReport()"><option value="all">All</option><option value="cash">Cash only</option><option value="mpesa">M-Pesa only</option></select></div>
        <div class="field" style="flex:1; min-width:120px;"><label>Amount</label>
          <input type="text" id="pr-amt" inputmode="numeric" placeholder="e.g. 17900" oninput="custPayReport()"></div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <div class="field" style="flex:1; min-width:130px;"><label>From</label><input type="date" id="pr-from" onchange="custPayReport()"></div>
        <div class="field" style="flex:1; min-width:130px;"><label>To</label><input type="date" id="pr-to" onchange="custPayReport()"></div>
        <div class="field" style="flex:1; min-width:130px;"><label>Cash / M-Pesa table by</label>
          <select id="pr-group" onchange="custPayReport()"><option value="daycust">Day &amp; customer</option><option value="day">Day</option><option value="month">Month</option><option value="customer">Customer</option></select></div>
        <div class="field" style="flex:0; align-self:flex-end;"><button class="secondary" type="button" onclick="custPayReportClear()">Clear</button></div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin:4px 0 6px;">
        <button type="button" onclick="custPayDownload('cash')" style="padding:6px 12px;">⬇ Download Cash payments (PDF)</button>
        <button type="button" onclick="custPayDownload('mpesa')" class="secondary" style="padding:6px 12px;">⬇ Download M-Pesa payments (PDF)</button>
        <button type="button" onclick="custPayDownload('filtered')" class="secondary" style="padding:6px 12px;">⬇ Download what is shown (PDF)</button>
      </div>
      <div id="pay-report-body"></div>
    </details>
    <div id="cust-detail"></div>
    <div id="cust-list"><div class="empty-state">Loading...</div></div>
  `;
  const leftCol = document.querySelector('.lorry-layout > div');
  card.style.marginTop = '18px'; card.style.marginBottom = '0';
  const bulkCard = document.getElementById('bulk-date') && document.getElementById('bulk-date').closest('.card');
  if (bulkCard && bulkCard.parentNode === leftCol) leftCol.insertBefore(card, bulkCard); else leftCol.appendChild(card);

  window.custToggleForm = function () {
    const f = document.getElementById('cust-form');
    f.style.display = f.style.display === 'none' ? 'block' : 'none';
    renderItems();
  };

  // ─── QUICK PAY (popup opened from the All customers list) ───
  let quickKey = '', quickBusy = false;
  const qp = document.createElement('div');
  qp.id = 'qp-modal';
  qp.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(0,0,0,0.5); z-index:1000; align-items:center; justify-content:center; padding:16px;';
  qp.innerHTML = `
    <div class="card" style="width:100%; max-width:380px; margin:0;">
      <h3 style="margin-top:0;">💳 Record Credit Payment</h3>
      <p id="qp-name" style="font-weight:700; margin:0 0 2px;"></p>
      <p style="margin:0 0 12px; color:var(--muted); font-size:0.85rem;">Owes: <b id="qp-owed"></b></p>
      <div class="field"><label>Amount paid (Ksh)</label>
        <div style="display:flex; gap:8px;">
          <input type="number" id="qp-amt" min="0" step="any" placeholder="0" style="flex:1;" oninput="custQuickPreview()">
          <button class="secondary" type="button" onclick="custQuickFull()" style="white-space:nowrap;">Pay in full</button>
        </div></div>
      <div style="display:flex; gap:10px;">
        <div class="field" style="flex:1;"><label>Paid via</label>
          <select id="qp-via"><option value="cash">Cash</option><option value="mpesa">M-Pesa</option></select></div>
        <div class="field" style="flex:1;"><label>Date paid</label><input type="date" id="qp-date"></div>
      </div>
      <div id="qp-preview" style="margin:2px 0 10px; font-weight:700;"></div>
      <div style="display:flex; gap:10px;">
        <button id="qp-save" onclick="custQuickSave()" style="flex:1;">Save Payment</button>
        <button class="secondary" onclick="custQuickClose()" style="flex:1;">Cancel</button>
      </div>
      <p class="error-text" id="qp-err" style="display:none;"></p>
    </div>`;
  document.body.appendChild(qp);
  document.getElementById('qp-amt').addEventListener('keydown', (e) => { if (e.key === 'Enter') custQuickSave(); });

  window.custQuickPay = function (i) {
    const a = accounts[i];
    if (!a || a.balance <= 0) return;
    quickKey = a.key;
    document.getElementById('qp-name').textContent = a.name;
    document.getElementById('qp-owed').textContent = money(a.balance);
    document.getElementById('qp-amt').value = '';
    document.getElementById('qp-date').value = todayDateInputValue();
    document.getElementById('qp-err').style.display = 'none';
    custQuickPreview();
    qp.style.display = 'flex';
    setTimeout(() => document.getElementById('qp-amt').focus(), 50);
  };

  window.custQuickClose = function () { qp.style.display = 'none'; quickKey = ''; };

  window.custQuickFull = function () {
    const a = accounts.find(x => x.key === quickKey);
    if (!a) return;
    document.getElementById('qp-amt').value = a.balance;
    custQuickPreview();
  };

  window.custQuickPreview = function () {
    const a = accounts.find(x => x.key === quickKey);
    if (!a) return;
    const amt = parseFloat(document.getElementById('qp-amt').value) || 0;
    document.getElementById('qp-preview').innerHTML = amt > 0
      ? `Credit: ${money(a.balance)} → <span style="color:#1a7f37;">${creditText(a.balance - amt)}</span>`
      : '';
  };

  window.custQuickSave = async function () {
    if (quickBusy) return;
    const a = accounts.find(x => x.key === quickKey);
    if (!a) return;
    const errEl = document.getElementById('qp-err');
    const showErr = (m) => { errEl.textContent = m; errEl.style.display = 'block'; };
    errEl.style.display = 'none';

    const amount = parseFloat(document.getElementById('qp-amt').value);
    const method = document.getElementById('qp-via').value;
    const day = document.getElementById('qp-date').value;
    if (!amount || amount <= 0) return showErr('Enter the amount paid.');
    // (no upper limit: paying more than the credit is kept as an advance)
    if (!day) return showErr('Pick the date paid.');
    if (!navigator.onLine) return showErr('Recording a payment needs internet.');

    const [y, m, d] = day.split('-').map(Number);
    const now = new Date();
    const createdAt = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds()).toISOString();

    quickBusy = true;
    document.getElementById('qp-save').disabled = true;
    const { error } = await supabaseClient.from('lorry_customer_ledger').insert([{
      customer_name: a.name, location: a.location || null,
      entry_type: 'payment', amount, method, paid_at_order: false,
      staff_id: currentStaff.id, created_at: createdAt
    }]);
    quickBusy = false;
    document.getElementById('qp-save').disabled = false;
    if (error) return showErr('Error: ' + error.message);

    const left = a.balance - amount;
    custQuickClose();
    await loadCustomers();
    custToast(`✅ ${money(amount)} from ${a.name} — ${leftText(left)}`);
  };

  function custToast(msg) {
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = 'position:fixed; left:50%; bottom:24px; transform:translateX(-50%); background:#0f2137; color:#fff; padding:10px 16px; border-radius:8px; font-weight:700; z-index:1100; max-width:90%; text-align:center;';
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  // ─── DELIVERY FORM ───
  function priceFor(r) {
    if (custPrice[r.store_product_id] !== undefined) return custPrice[r.store_product_id];
    if (typeof closeRoutePrices !== 'undefined' && closeRoutePrices[r.store_product_id] !== undefined) return closeRoutePrices[r.store_product_id];
    return (r.store_products || {}).price ?? 0;
  }

  function renderItems() {
    const el = document.getElementById('cust-items');
    if (!el) return;
    if (!lorryStock.length) { el.innerHTML = '<div class="empty-state">Nothing on the lorry — load stock first.</div>'; updateTotal(); return; }
    el.innerHTML = `<table>
      <thead><tr><th>Product</th><th>On Lorry</th><th>Qty</th><th>Price (Ksh)</th></tr></thead>
      <tbody>${lorryStock.map(r => `<tr>
        <td>${escapeHtml(displayName(r.store_products || {}))}</td>
        <td><span class="badge in_stock">${r.quantity}</span></td>
        <td><input type="number" min="0" step="any" style="width:70px;" placeholder="0" value="${custQty[r.store_product_id] ?? ''}"
              oninput="custSetQty('${r.store_product_id}', this.value)"></td>
        <td><input type="number" min="0" step="any" style="width:90px;" value="${priceFor(r)}"
              oninput="custSetPrice('${r.store_product_id}', this.value)"></td>
      </tr>`).join('')}</tbody></table>`;
    updateTotal();
  }

  function updateTotal() {
    let t = 0;
    lorryStock.forEach(r => { const q = Number(custQty[r.store_product_id]) || 0; if (q > 0) t += q * (Number(priceFor(r)) || 0); });
    deliveryTotal = t;
    const el = document.getElementById('cust-total');
    if (el) el.textContent = money(t);
    window.custUpdateBalance();
  }

  window.custUpdateBalance = function () {
    const el = document.getElementById('cust-balance'), p = document.getElementById('cust-paid');
    if (!el || !p) return;
    el.textContent = money(Math.max(deliveryTotal - (parseFloat(p.value) || 0), 0));
  };
  window.custSetQty = (id, v) => { const n = parseFloat(v); if (isNaN(n) || n <= 0) delete custQty[id]; else custQty[id] = n; updateTotal(); };
  window.custSetPrice = (id, v) => { const n = parseFloat(v); custPrice[id] = isNaN(n) ? 0 : n; updateTotal(); };

  window.custAutofill = function () {
    const a = accounts.find(x => x.key === keyOf(document.getElementById('cust-name').value));
    if (!a) return;
    if (!document.getElementById('cust-location').value) document.getElementById('cust-location').value = a.location || '';
  };

  // ─── SAVE DELIVERY ───
  window.custSaveDelivery = async function () {
    const errEl = document.getElementById('cust-error');
    errEl.style.display = 'none';
    const showErr = (m) => { errEl.textContent = m; errEl.style.display = 'block'; };

    const name = document.getElementById('cust-name').value.trim();
    const location = document.getElementById('cust-location').value.trim();
    const via = document.getElementById('cust-via').value;
    const paidNow = parseFloat(document.getElementById('cust-paid').value) || 0;
    if (!name) return showErr('Enter the customer name.');

    const lines = [];
    for (const r of lorryStock) {
      const qty = Number(custQty[r.store_product_id]) || 0;
      if (qty <= 0) continue;
      const label = displayName(r.store_products || {});
      const price = parseFloat(priceFor(r));
      if (qty > Number(r.quantity)) return showErr(`Only ${r.quantity} of ${label} on the lorry.`);
      if (!price || price <= 0) return showErr(`Enter a valid price for ${label}.`);
      lines.push({ row: r, qty, price, label });
    }
    if (!lines.length) return showErr('Enter a quantity for at least one item delivered.');
    const total = lines.reduce((s, l) => s + l.qty * l.price, 0);
    if (paidNow < 0 || paidNow > total) return showErr(`Paid now must be between 0 and ${money(total)}.`);
    if (!navigator.onLine) return showErr('Saving a delivery needs internet.');

    const saleMethod = paidNow >= total ? via : (paidNow > 0 ? 'mixed' : 'credit');
    if (!confirm(`${name}\n${lines.length} item(s), total ${money(total)}\nPaid now: ${money(paidNow)} (${via})\nOn credit: ${money(total - paidNow)}\n\nSave this delivery?`)) return;

    const okLines = [], failed = [];
    for (const l of lines) {
      const { error } = await supabaseClient.rpc('record_lorry_sale', {
        p_store_product_id: l.row.store_product_id, p_quantity: l.qty, p_unit_price: l.price,
        p_customer_name: name, p_customer_phone: null, p_payment_method: saleMethod,
        p_staff_id: currentStaff.id, p_synced: true
      });
      if (error) { failed.push(`${l.label}: ${error.message}`); continue; }
      okLines.push(l);
    }
    if (!okLines.length) return showErr('Nothing saved. ' + failed.join('; '));

    const okTotal = okLines.reduce((s, l) => s + l.qty * l.price, 0);
    const paid = Math.min(paidNow, okTotal);
    const now = new Date();
    const rows = [{
      customer_name: name, location: location || null, entry_type: 'delivery', paid_at_order: false,
      items: okLines.map(l => ({ name: l.label, qty: l.qty, price: l.price })),
      amount: okTotal, staff_id: currentStaff.id, created_at: now.toISOString()
    }];
    if (paid > 0) rows.push({
      customer_name: name, location: location || null, entry_type: 'payment',
      amount: paid, method: via, paid_at_order: true, staff_id: currentStaff.id, created_at: new Date(now.getTime() + 1000).toISOString()
    });
    const { error: ledErr } = await supabaseClient.from('lorry_customer_ledger').insert(rows);
    selectedKey = keyOf(name);
    okLines.forEach(l => { delete custQty[l.row.store_product_id]; delete custPrice[l.row.store_product_id]; });

    await Promise.all([loadLorryStock(), loadProfitReport()]);
    if (typeof loadWeekly === 'function') loadWeekly();
    await loadCustomers();

    if (ledErr) return showErr(`Stock was taken off the lorry but the account entry FAILED: ${ledErr.message}. Add it manually: ${name}, ${money(okTotal)}, paid ${money(paid)}.`);
    if (failed.length) return showErr(`Saved ${okLines.length} item(s). Not saved: ${failed.join('; ')}.`);

    ['cust-name', 'cust-location', 'cust-paid'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('cust-form').style.display = 'none';
    renderItems();
    alert(`✅ Delivery saved for ${name} — ${money(paid)} paid, ${money(okTotal - paid)} on credit.`);
  };

  // ─── LOAD + RENDER ACCOUNTS ───
  window.loadCustomers = async function () {
    const listEl = document.getElementById('cust-list');
    if (!navigator.onLine) { listEl.innerHTML = '<div class="empty-state">Customer accounts need internet.</div>'; return; }
    const { data, error } = await supabaseClient.from('lorry_customer_ledger').select('*').order('created_at', { ascending: true });
    if (error) { listEl.innerHTML = `<div class="empty-state">Error: ${escapeHtml(error.message)}</div>`; return; }

    const map = {};
    (data || []).forEach(e => {
      const k = keyOf(e.customer_name);
      const a = map[k] = map[k] || { key: k, name: e.customer_name, phone: '', location: '', notes: '', entries: [], delivered: 0, paid: 0 };
      a.name = e.customer_name;
      if (e.phone) a.phone = e.phone;
      if (e.location) a.location = e.location;
      if (e.notes) a.notes = e.notes;
      a.entries.push(e);
      if (e.entry_type === 'delivery') a.delivered += Number(e.amount); else a.paid += Number(e.amount);
    });
    accounts = Object.values(map).map(a => ({ ...a, balance: a.delivered - a.paid }))
      .sort((x, y) => (y.balance > 0) - (x.balance > 0) || x.name.localeCompare(y.name));

    document.getElementById('cust-names').innerHTML = accounts.map(a => `<option value="${escapeAttr(a.name)}">`).join('');
    renderAccounts();
  };

  // Searchable picker: opens the account once the typed name matches a customer exactly
  // Search by name (partial) or phone number (partial; 0712…, 712… and +254712… all match)
  const digitsOf = (s) => (s || '').replace(/\D/g, '');
  const phoneMatches = (phone, q) => {
    const p = digitsOf(phone), d = digitsOf(q);
    if (!p || d.length < 3) return false;
    const core = d.replace(/^(254|0)/, '');
    return p.includes(d) || (core.length >= 3 && p.includes(core));
  };
  let pickMatches = [];

  window.custPickHide = function () {
    const box = document.getElementById('cust-pick-results');
    if (box) box.style.display = 'none';
  };

  window.custPick = function () {
    const box = document.getElementById('cust-pick-results');
    const q = document.getElementById('cust-pick').value.trim().toLowerCase();
    if (!q) { pickMatches = []; custPickHide(); return; }
    // the open account's own name is in the box — don't pop the list up for it
    if (q === selectedKey) { custPickHide(); return; }

    pickMatches = accounts.filter(a => a.key.includes(q) || phoneMatches(a.phone, q)).slice(0, 8);
    if (!pickMatches.length) {
      box.innerHTML = '<div style="padding:10px; color:var(--muted); font-size:0.85rem;">No customer found. Phone numbers only match if saved on the account (✏️ Edit).</div>';
      box.style.display = 'block';
      return;
    }
    box.innerHTML = pickMatches.map(a => `
      <div onmousedown="event.preventDefault(); custPickSelect('${escapeAttr(a.key)}')"
           style="padding:8px 10px; cursor:pointer; display:flex; justify-content:space-between; gap:10px; border-bottom:1px solid var(--border, #33455c);">
        <span><b>${escapeHtml(a.name)}</b>${a.phone ? `<br><small style="color:var(--muted);">📞 ${escapeHtml(a.phone)}</small>` : ''}</span>
        <span style="white-space:nowrap; font-weight:700; color:${a.balance > 0 ? '#c0392b' : '#1a7f37'};">${a.balance > 0 ? 'owes ' + money(a.balance) : (a.balance < 0 ? 'advance ' + money(-a.balance) : 'cleared')}</span>
      </div>`).join('');
    box.style.display = 'block';
  };

  window.custPickSelect = function (key) {
    if (!accounts.some(a => a.key === key)) return;
    selectedKey = key;
    openDay = '';
    custPickHide();
    renderAccounts();
  };

  window.custPickEnter = function () {
    if (pickMatches.length) custPickSelect(pickMatches[0].key);
  };

  window.custClearPick = function () {
    selectedKey = ''; openDay = ''; pickMatches = [];
    document.getElementById('cust-pick').value = '';
    custPickHide();
    renderAccounts();
  };
  window.custSelectIdx = function (i) {
    if (!accounts[i]) return;
    selectedKey = accounts[i].key;
    openDay = '';
    renderAccounts();
    const target = document.getElementById('cp-amt') || document.getElementById('cust-pick');
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // Entries in order, each with the credit balance before and after it
  function timeline(a) {
    const sorted = a.entries.slice().sort((x, y) =>
      new Date(x.created_at) - new Date(y.created_at) || (x.entry_type === 'delivery' ? -1 : 1));
    let run = 0;
    return sorted.map(e => {
      const before = run;
      run += e.entry_type === 'delivery' ? Number(e.amount) : -Number(e.amount);
      return { e, before, after: run };
    });
  }

  // One row per day: what was ordered, cash / M-Pesa paid, credit added or reduced, credit left at day end
  function dailyRows(tl) {
    const days = {};
    tl.forEach(({ e, after }) => {
      const k = localISO(new Date(e.created_at));
      const d = days[k] = days[k] || { day: k, items: [], ordered: 0, cash: 0, mpesa: 0, end: 0 };
      if (e.entry_type === 'delivery') { d.ordered += Number(e.amount); (e.items || []).forEach(i => d.items.push(i)); }
      else if (e.method === 'mpesa') d.mpesa += Number(e.amount);
      else d.cash += Number(e.amount);
      d.end = after;
    });
    return Object.values(days).sort((x, y) => x.day.localeCompare(y.day));
  }

  // ─── CORRECT A DAY (admin): change amounts or delete a double entry ───
  function dayPanelHtml(a) {
    if (!openDay) return '';
    const list = a.entries.filter(e => localISO(new Date(e.created_at)) === openDay)
      .sort((x, y) => new Date(x.created_at) - new Date(y.created_at));
    if (!list.length) return '';
    const rows = list.map(e => {
      const isDel = e.entry_type === 'delivery';
      return `<div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; padding:6px 0; border-bottom:1px solid var(--border, #33455c);">
        <span style="min-width:120px; font-weight:700;">${isDel ? 'Order' : 'Payment'}${isDel && e.items && e.items.length ? ' <small style="font-weight:400;">(product list stays)</small>' : ''}</span>
        <input type="number" id="cde-amt-${e.id}" value="${e.amount}" min="0" step="any" style="width:120px;" ${ceDis()}>
        <input type="date" id="cde-date-${e.id}" value="${localISO(new Date(e.created_at))}" style="width:150px;" ${ceDis()}>
        ${isDel ? '' : `<select id="cde-via-${e.id}" ${ceDis()}><option value="cash"${e.method === 'mpesa' ? '' : ' selected'}>Cash</option><option value="mpesa"${e.method === 'mpesa' ? ' selected' : ''}>M-Pesa</option></select>`}
        ${can('delete_entries') ? `<button class="secondary" onclick="custDeleteEntry('${e.id}')">Delete</button>` : ''}
      </div>`;
    }).join('');
    return `<div id="cust-day-box" style="border:2px solid var(--border, #33455c); border-radius:8px; padding:10px; margin-top:10px;">
      <div style="font-weight:800; margin-bottom:4px;">✏️ Correct ${fmtDate(openDay + 'T12:00:00')}</div>
      <div style="color:var(--muted); font-size:0.8rem; margin-bottom:6px;">Change the amount or the date and press Save. Entered twice by mistake? Delete the extra entry.</div>
      ${rows}
      <div style="display:flex; gap:10px; margin-top:10px;">
        ${can('edit_entries') ? `<button onclick="custSaveDay('${openDay}')" style="flex:1;">Save changes</button>` : ''}
        <button class="secondary" onclick="custToggleDay('')" style="flex:1;">Close</button>
      </div>
    </div>`;
  }

  window.custToggleDay = function (day) {
    openDay = (openDay === day) ? '' : day;
    renderAccounts();
    if (openDay) { const box = document.getElementById('cust-day-box'); if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  };

  window.custSaveDay = async function (day) {
    const a = accounts.find(x => x.key === selectedKey);
    if (!a) return;
    const dayEntries = a.entries.filter(e => localISO(new Date(e.created_at)) === day);
    const changes = [];

    for (const e of dayEntries) {
      const amt = parseFloat(document.getElementById('cde-amt-' + e.id).value);
      if (!amt || amt <= 0) { alert('Every amount must be more than 0. To remove an entry, use Delete.'); return; }
      const viaEl = document.getElementById('cde-via-' + e.id);
      const method = viaEl ? viaEl.value : e.method;
      const newDay = document.getElementById('cde-date-' + e.id).value;
      if (!newDay) { alert('Every entry needs a date.'); return; }
      const diff = amt - Number(e.amount);
      const dateChanged = newDay !== day;
      if (diff !== 0 || dateChanged || (viaEl && method !== (e.method || 'cash'))) {
        const patch = { amount: amt };
        if (viaEl) patch.method = method;
        if (dateChanged) {
          const orig = new Date(e.created_at);
          const [y, m, d] = newDay.split('-').map(Number);
          patch.created_at = new Date(y, m - 1, d, orig.getHours(), orig.getMinutes(), orig.getSeconds()).toISOString();
        }
        changes.push({ id: e.id, patch });
      }
    }
    if (!changes.length) { alert('Nothing was changed.'); return; }
    // (payments may now be more than the total ordered — the extra is shown as an advance)
    if (!navigator.onLine) { alert('Editing needs internet.'); return; }

    const results = await Promise.all(changes.map(ch =>
      supabaseClient.from('lorry_customer_ledger').update(ch.patch).eq('id', ch.id).select('id')));
    const bad = results.find(r => r.error || !r.data || !r.data.length);
    openDay = '';
    await loadCustomers();
    if (bad) { alert('Error: ' + (bad.error ? bad.error.message : 'the update was blocked by database permissions.')); return; }
    alert('✅ Day corrected.');
  };

  function detailHtml(a) {
    const canEditE = can('edit_entries'), canDel = can('delete_entries');
    const canDelete = canEditE || canDel;   // may open the Fix panel / entry list
    const entryBtns = (id) => (canEditE ? `<button class="secondary" onclick="custEditEntry('${id}')">✎</button>` : '') + ' ' +
      (canDel ? `<button class="secondary" onclick="custDeleteEntry('${id}')">✕</button>` : '');
    const tl = timeline(a);
    const days = dailyRows(tl);
    const pays = a.entries.filter(e => e.entry_type === 'payment');
    const cash = pays.filter(e => e.method !== 'mpesa').reduce((s, e) => s + Number(e.amount), 0);
    const mpesa = pays.filter(e => e.method === 'mpesa').reduce((s, e) => s + Number(e.amount), 0);
    const tile = (label, val, color) => `<div style="flex:1; min-width:110px; border:1px solid var(--border, #33455c); border-radius:8px; padding:8px 10px;">
      <div style="color:var(--muted); font-size:0.75rem;">${label}</div>
      <div style="font-weight:800; font-size:1.05rem;${color ? ' color:' + color + ';' : ''}">${val}</div></div>`;

    const dayRows = days.map(d => {
      const change = d.ordered - d.cash - d.mpesa;
      const prods = d.items.map(i => `${i.qty} × ${escapeHtml(i.name)} @ ${Math.round(i.price).toLocaleString()}`).join('<br>') || (d.ordered ? 'Order — no product details' : (d.cash || d.mpesa ? 'Payment' : '—'));
      const chg = change > 0 ? `<span style="color:#c0392b;">+${money(change)}<br><small>credit added</small></span>`
        : change < 0 ? `<span style="color:#1a7f37;">−${money(-change)}<br><small>credit reduced</small></span>` : '—';
      return `<tr>
        <td>${fmtDate(d.day + 'T12:00:00')}</td><td>${prods}</td>
        <td>${d.ordered ? money(d.ordered) : '—'}</td><td>${d.cash ? money(d.cash) : '—'}</td><td>${d.mpesa ? money(d.mpesa) : '—'}</td>
        <td>${chg}</td><td style="font-weight:700;">${creditText(d.end)}</td>
        ${canDelete ? `<td><button class="secondary" onclick="custToggleDay('${d.day}')">✎ Fix</button></td>` : ''}</tr>`;
    }).join('');

    const creditPays = tl.filter(t => t.e.entry_type === 'payment' && !t.e.paid_at_order);
    const paidTowardCredit = creditPays.reduce((s, t) => s + Number(t.e.amount), 0);
    const payRows = creditPays.map(({ e, before, after }) => `<tr>
      <td>${fmtDate(e.created_at)}</td><td>${e.method === 'mpesa' ? 'M-Pesa' : 'Cash'}</td>
      <td style="color:#1a7f37; font-weight:700;">−${money(e.amount)}</td><td>${creditText(before)}</td>
      <td style="font-weight:700;">${creditText(after)}</td>
      ${canDelete ? `<td style="white-space:nowrap;">${entryBtns(e.id)}</td>` : ''}</tr>`).join('');

    // The payment form is always shown, so an advance can also be recorded on a cleared account
    const payForm = `
      <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end;">
        <div class="field" style="flex:1; min-width:120px;"><label>Amount paid (Ksh)</label>
          <input type="number" id="cp-amt" min="0" step="any" placeholder="0" oninput="custPayPreview()"></div>
        <div class="field" style="flex:1; min-width:110px;"><label>Paid via</label>
          <select id="cp-via"><option value="cash">Cash</option><option value="mpesa">M-Pesa</option></select></div>
        <div class="field" style="flex:1; min-width:140px;"><label>Date paid</label>
          <input type="date" id="cp-date" value="${todayDateInputValue()}"></div>
      </div>
      <div id="cp-preview" style="margin:4px 0 8px; font-weight:700;">Credit now: ${creditText(a.balance)}</div>
      <button onclick="custPayCredit()" style="width:100%;">Record Credit Payment</button>
      <p class="error-text" id="cp-err" style="display:none;"></p>`;

    const allEntries = canDelete ? `<details style="margin-top:10px;"><summary style="cursor:pointer; color:var(--muted); font-size:0.85rem;">All entries (edit or delete a wrong entry)</summary>
      <table style="margin-top:6px;"><tbody>${tl.map(({ e }) => `<tr>
        <td>${fmtDate(e.created_at)}</td><td>${e.entry_type === 'delivery' ? 'Order' : 'Paid ' + (e.method === 'mpesa' ? 'M-Pesa' : 'Cash')}</td><td>${money(e.amount)}</td>
        <td style="white-space:nowrap;">${entryBtns(e.id)}</td></tr>`).join('')}</tbody></table></details>` : '';

    // Contact details shown under the customer's name
    const contact = [
      a.phone ? '📞 ' + escapeHtml(a.phone) : '',
      a.location ? '📍 ' + escapeHtml(a.location) : ''
    ].filter(Boolean).join(' &nbsp;·&nbsp; ');
    const notesLine = a.notes
      ? `<div style="font-size:0.85rem; margin-top:4px; white-space:pre-wrap;">📝 ${escapeHtml(a.notes)}</div>` : '';

    const fieldStyle = 'width:100%; box-sizing:border-box; font:inherit; padding:8px; border-radius:6px; border:1px solid var(--border, #33455c); background:transparent; color:inherit;';
    const editForm = `<div id="cust-edit-form" style="display:none; border:1px dashed var(--border, #33455c); border-radius:8px; padding:10px; margin-bottom:10px;">
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        <div class="field" style="flex:1; min-width:150px;"><label>Customer name *</label>
          <input type="text" id="ce-name" value="${escapeAttr(a.name)}"></div>
        <div class="field" style="flex:1; min-width:130px;"><label>Phone</label>
          <input type="tel" id="ce-phone" value="${escapeAttr(a.phone)}" placeholder="e.g. 0712 345 678"></div>
        <div class="field" style="flex:1; min-width:130px;"><label>Location</label>
          <input type="text" id="ce-location" value="${escapeAttr(a.location)}" placeholder="e.g. Kasarani, Mwiki"></div>
      </div>
      <div class="field"><label>Notes / extra information</label>
        <textarea id="ce-notes" rows="3" style="${fieldStyle}" placeholder="e.g. Pays on Fridays, shop near the stage, second contact...">${escapeHtml(a.notes)}</textarea></div>
      <div style="display:flex; gap:10px;">
        <button onclick="custSaveEdit()" style="flex:1;">Save Customer</button>
        <button class="secondary" onclick="custToggleEdit()" style="flex:1;">Cancel</button>
      </div>
      <p class="error-text" id="ce-err" style="display:none;"></p>
    </div>`;

    return `<div style="border:1px solid var(--border, #33455c); border-radius:8px; padding:12px; margin-bottom:12px;">
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; margin-bottom:8px;">
        <div>
          <div style="font-weight:800; font-size:1.05rem;">${escapeHtml(a.name)}</div>
          <div style="color:var(--muted); font-size:0.8rem;">${contact || 'No phone or location saved yet'}</div>
          ${notesLine}
        </div>
        ${can('manage_customers') ? `<button class="secondary" onclick="custToggleEdit()" style="white-space:nowrap;">✏️ Edit</button>` : ''}
      </div>
      ${editForm}
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
        ${tile('Total ordered', money(a.delivered))}
        ${tile('Paid — Cash', money(cash))}
        ${tile('Paid — M-Pesa', money(mpesa))}
        ${tile(a.balance < 0 ? 'Advance paid' : 'Credit remaining', a.balance < 0 ? money(-a.balance) : money(a.balance), a.balance > 0 ? '#c0392b' : '#1a7f37')}
      </div>

      <h4 style="margin:6px 0;">📅 Day by day</h4>
      <div style="overflow-x:auto;"><table>
        <thead><tr><th>Date</th><th>Products ordered</th><th>Ordered</th><th>Cash</th><th>M-Pesa</th><th>Credit change</th><th>Credit left</th>${canDelete ? '<th></th>' : ''}</tr></thead>
        <tbody>${dayRows}</tbody></table></div>
      <div id="cust-day-panel">${dayPanelHtml(a)}</div>

      <h4 style="margin:14px 0 6px;">💳 Customer pays credit</h4>
      ${payForm}

      <h4 style="margin:14px 0 6px;">Credit payments made${creditPays.length ? ` — total ${money(paidTowardCredit)}` : ''}</h4>
      ${creditPays.length
        ? `<div style="overflow-x:auto;"><table><thead><tr><th>Date</th><th>Method</th><th>Reduced by</th><th>Credit before</th><th>Credit after</th>${canDelete ? '<th></th>' : ''}</tr></thead><tbody>${payRows}</tbody></table></div>`
        : '<div class="empty-state">No credit payments yet.</div>'}
      <div style="margin-top:8px; font-weight:800;">${a.balance < 0 ? 'Advance on account' : 'Total credit remaining'}: <span style="color:${a.balance > 0 ? '#c0392b' : '#1a7f37'};">${a.balance < 0 ? money(-a.balance) : money(a.balance)}</span></div>
      ${allEntries}
    </div>`;
  }

  function renderAccounts() {
    const pick = document.getElementById('cust-pick');
    const selAcct = accounts.find(a => a.key === selectedKey);
    if (!selAcct) selectedKey = '';
    // Don't overwrite what the person is typing; only sync when an account is open
    if (selAcct) pick.value = selAcct.name;
    else if (document.activeElement !== pick) pick.value = '';

    const owed = accounts.reduce((s, a) => s + Math.max(a.balance, 0), 0);
    document.getElementById('cust-owed').textContent = accounts.length ? `Total credit owed by all customers: ${money(owed)}` : '';

    const sel = accounts.find(a => a.key === selectedKey);
    document.getElementById('cust-detail').innerHTML = sel ? detailHtml(sel) : '';
    const prBox = document.getElementById('pay-report');
    if (prBox && prBox.open) custPayReport();

    const listEl = document.getElementById('cust-list');
    if (!accounts.length) { listEl.innerHTML = '<div class="empty-state">No customer accounts yet. Use + New Delivery or + Add Past Record.</div>'; return; }
    const totOrdered = accounts.reduce((s, a) => s + a.delivered, 0);
    const totPaid = accounts.reduce((s, a) => s + a.paid, 0);
    const owingCount = accounts.filter(a => a.balance > 0).length;
    listEl.innerHTML = `<div style="border:2px solid #c0392b; border-radius:8px; padding:10px 14px; margin:10px 0; display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
        <div><div style="color:var(--muted); font-size:0.8rem;">Total credit owed by all customers</div>
          <div style="font-weight:800; font-size:1.4rem; color:#c0392b;">${money(owed)}</div></div>
        <div style="color:var(--muted); font-size:0.85rem;">${owingCount} customer${owingCount === 1 ? '' : 's'} owing</div>
      </div>
      <h4 style="margin:10px 0 6px;">All customers <span style="font-weight:400; color:var(--muted); font-size:0.8rem;">(tap a name to open it, or press Pay to record a payment)</span></h4>
      <div style="overflow-x:auto;"><table>
        <thead><tr><th>Customer</th><th>Ordered</th><th>Paid</th><th>Credit left</th><th></th></tr></thead>
        <tbody>${accounts.map((a, i) => `<tr style="cursor:pointer;${a.key === selectedKey ? ' font-weight:700;' : ''}" onclick="custSelectIdx(${i})">
          <td>${escapeHtml(a.name)}</td><td>${money(a.delivered)}</td><td>${money(a.paid)}</td>
          <td style="color:${a.balance > 0 ? '#c0392b' : '#1a7f37'}; font-weight:700;">${a.balance > 0 ? money(a.balance) : (a.balance < 0 ? 'Advance ' + money(-a.balance) : 'Cleared')}</td>
          <td>${a.balance > 0 ? `<button onclick="event.stopPropagation(); custQuickPay(${i})" style="padding:4px 10px; font-size:0.8rem;">Pay</button>` : ''}</td></tr>`).join('')}</tbody>
        <tfoot><tr style="font-weight:800; border-top:2px solid var(--border, #33455c);">
          <td>TOTAL</td><td>${money(totOrdered)}</td><td>${money(totPaid)}</td>
          <td style="color:#c0392b;">${money(owed)}</td><td></td></tr></tfoot>
      </table></div>`;
  }

  // ─── PAYMENTS BY METHOD (search Cash / M-Pesa separately, fix a wrong method) ───
  // remembers each payment's method before a bulk switch, so the last switches can be undone
  const UNDO_KEY = 'lorry_pay_method_undo';
  const readUndo = () => { try { return JSON.parse(localStorage.getItem(UNDO_KEY)) || []; } catch (e) { return []; } };
  const saveUndo = (items) => {
    try { const all = readUndo(); all.push({ at: Date.now(), items }); localStorage.setItem(UNDO_KEY, JSON.stringify(all.slice(-5))); } catch (e) { /* storage unavailable */ }
  };
  // update the method in chunks so a long list of ids never makes the request too large
  async function setMethod(ids, method) {
    let changed = 0;
    for (let i = 0; i < ids.length; i += 80) {
      const { data, error } = await supabaseClient.from('lorry_customer_ledger')
        .update({ method }).in('id', ids.slice(i, i + 80)).select('id');
      if (error) throw error;
      changed += data ? data.length : 0;
    }
    return changed;
  }
  window.custUndoSwitch = async function () {
    const all = readUndo(), last = all[all.length - 1];
    if (!last) return;
    if (!confirm(`Undo the last switch (${last.items.length} payment(s), ${new Date(last.at).toLocaleString('en-KE')})?\n\nEach one goes back to the method it had before.`)) return;
    if (!navigator.onLine) { alert('Editing needs internet.'); return; }
    try {
      for (const m of ['cash', 'mpesa']) {
        const ids = last.items.filter(i => i.was === m).map(i => i.id);
        if (ids.length) await setMethod(ids, m);
      }
    } catch (e) { alert('Error: ' + e.message); return; }
    all.pop();
    try { localStorage.setItem(UNDO_KEY, JSON.stringify(all)); } catch (e) { /* ignore */ }
    await loadCustomers();
  };

  let prSelected = new Set();   // payment ids ticked in the report
  let prRowMap = new Map();     // id -> row for the payments currently listed

  function prBarHtml() {
    const undo = readUndo().length
      ? ' <button class="secondary" type="button" onclick="custUndoSwitch()" style="padding:4px 10px; font-size:0.85rem;">↩ Undo last switch</button>' : '';
    return prBarCore() + undo;
  }

  function prBarCore() {
    const n = prSelected.size;
    const total = [...prSelected].reduce((s, id) => s + (prRowMap.get(id) ? Number(prRowMap.get(id).e.amount) : 0), 0);
    return n
      ? `<b>${n} selected (${money(total)})</b>
         <button type="button" onclick="custBulkMethod('mpesa')" style="padding:4px 10px; font-size:0.85rem;">Switch to M-Pesa</button>
         <button type="button" onclick="custBulkMethod('cash')" style="padding:4px 10px; font-size:0.85rem;">Switch to Cash</button>
         <button class="secondary" type="button" onclick="custPrAll(false)" style="padding:4px 10px; font-size:0.85rem;">Unselect</button>`
      : '<span style="color:var(--muted); font-size:0.85rem;">Tick payments (or Select all) to switch many at once.</span>';
  }

  window.custPrToggle = function (id, on) {
    if (on) prSelected.add(id); else prSelected.delete(id);
    const bar = document.getElementById('pr-bar');
    if (bar) bar.innerHTML = prBarHtml();
    const all = document.getElementById('pr-all');
    if (all) all.checked = prRowMap.size > 0 && prSelected.size === prRowMap.size;
  };

  // selects / unselects every payment that matches the current filters
  window.custPrAll = function (on) {
    prSelected = on ? new Set(prRowMap.keys()) : new Set();
    custPayReport();
  };

  // Change ONLY the method of every ticked payment. Amounts, dates and balances stay the same.
  window.custBulkMethod = async function (newM) {
    const rows = [...prSelected].map(id => prRowMap.get(id)).filter(Boolean).filter(r => r.m !== newM);
    if (!rows.length) { alert(`All the selected payments are already ${newM === 'mpesa' ? 'M-Pesa' : 'Cash'}.`); return; }
    const total = rows.reduce((s, r) => s + Number(r.e.amount), 0);
    const label = newM === 'mpesa' ? 'M-Pesa' : 'Cash';
    if (!confirm(`Switch ${rows.length} payment(s) totalling ${money(total)} to ${label}?\n\nOnly the method changes — amounts, dates and customer balances stay the same.`)) return;
    if (!navigator.onLine) { alert('Editing needs internet.'); return; }
    saveUndo(rows.map(r => ({ id: r.e.id, was: r.m })));
    let changed = 0;
    try { changed = await setMethod(rows.map(r => r.e.id), newM); }
    catch (e) { alert('Error: ' + e.message + '\nSome payments may already have changed — use ↩ Undo last switch if needed.'); await loadCustomers(); return; }
    if (changed < rows.length) {
      alert(`Only ${changed} of ${rows.length} payments were changed. Check the UPDATE policy on lorry_customer_ledger.`);
    }
    prSelected = new Set();
    await loadCustomers();   // refreshes the report too
  };

  window.custPayReportClear = function () {
    ['pr-amt', 'pr-q', 'pr-from', 'pr-to'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('pr-method').value = 'all';
    custPayReport();
  };

  window.custPayReport = function () {
    const body = document.getElementById('pay-report-body');
    if (!body) return;
    const method = document.getElementById('pr-method').value;
    const amtQ = digitsOf(document.getElementById('pr-amt').value);
    const q = document.getElementById('pr-q').value.trim().toLowerCase();
    const from = document.getElementById('pr-from').value, to = document.getElementById('pr-to').value;
    const canEdit = can('switch_method');

    const rows = [];
    accounts.forEach(a => a.entries.forEach(e => {
      if (e.entry_type !== 'payment') return;
      const m = e.method === 'mpesa' ? 'mpesa' : 'cash';
      const day = localISO(new Date(e.created_at));
      if (method !== 'all' && m !== method) return;
      if (amtQ && !String(Math.round(Number(e.amount))).includes(amtQ)) return;
      if (from && day < from) return;
      if (to && day > to) return;
      if (q && !(a.key.includes(q) || phoneMatches(a.phone, q))) return;
      rows.push({ e, a, m, day });
    }));
    rows.sort((x, y) => new Date(y.e.created_at) - new Date(x.e.created_at));
    // only payments that match the current filters can stay ticked
    prRowMap = new Map(rows.map(r => [r.e.id, r]));
    prSelected = new Set([...prSelected].filter(id => prRowMap.has(id)));

    const sum = (m) => rows.filter(r => m === 'all' || r.m === m).reduce((s, r) => s + Number(r.e.amount), 0);
    // Cash vs M-Pesa table, grouped by day / month / customer (follows the filters above)
    const gb = document.getElementById('pr-group').value;
    const groups = new Map();
    rows.forEach(r => {
      const key = gb === 'daycust' ? r.day + '|' + r.a.name : (gb === 'customer' ? r.a.name : (gb === 'month' ? r.day.slice(0, 7) : r.day));
      const g = groups.get(key) || { key, cash: 0, mpesa: 0 };
      g[r.m] += Number(r.e.amount);
      groups.set(key, g);
    });
    const gl = [...groups.values()].sort(gb === 'customer'
      ? (x, y) => (y.cash + y.mpesa) - (x.cash + x.mpesa)
      : gb === 'daycust'
        ? (x, y) => y.key.slice(0, 10).localeCompare(x.key.slice(0, 10)) || x.key.localeCompare(y.key)
        : (x, y) => y.key.localeCompare(x.key));
    const groupLabel = (k) => gb === 'customer' ? escapeHtml(k)
      : gb === 'month' ? new Date(k + '-01T12:00:00').toLocaleDateString('en-KE', { month: 'long', year: 'numeric' })
      : fmtDate(k + 'T12:00:00');
    const summaryHtml = gl.length ? `
      <h4 style="margin:10px 0 4px;">Cash vs M-Pesa</h4>
      <div class="pr-scroll"><table>
        <thead><tr>${gb === 'daycust' ? '<th>Date</th><th>Customer</th>' : `<th>${gb === 'customer' ? 'Customer' : (gb === 'month' ? 'Month' : 'Date')}</th>`}<th class="num">Cash</th><th class="num">M-Pesa</th><th class="num">Total</th></tr></thead>
        <tbody>${gl.map(g => `<tr>
          ${gb === 'daycust' ? `<td>${fmtDate(g.key.slice(0, 10) + 'T12:00:00')}</td><td class="cust">${escapeHtml(g.key.slice(11))}</td>` : `<td>${groupLabel(g.key)}</td>`}
          <td class="num">${g.cash ? money(g.cash) : '—'}</td>
          <td class="num" style="color:#1a7f37;">${g.mpesa ? money(g.mpesa) : '—'}</td>
          <td class="num" style="font-weight:700;">${money(g.cash + g.mpesa)}</td></tr>`).join('')}</tbody>
        <tfoot><tr style="font-weight:800; border-top:2px solid var(--border, #33455c);">
          <td${gb === 'daycust' ? ' colspan="2"' : ''}>TOTAL</td><td class="num">${money(sum('cash'))}</td><td class="num">${money(sum('mpesa'))}</td><td class="num">${money(sum('all'))}</td></tr></tfoot>
      </table></div>
      <h4 style="margin:12px 0 4px;">Payments</h4>` : '';

    const shown = rows;   // show every matching payment (no cut-off)
    body.innerHTML = `
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin:6px 0;">
        <div style="flex:1; min-width:100px; border:1px solid var(--border, #33455c); border-radius:8px; padding:6px 10px;"><div style="color:var(--muted); font-size:0.75rem;">Cash</div><b>${money(sum('cash'))}</b></div>
        <div style="flex:1; min-width:100px; border:1px solid var(--border, #33455c); border-radius:8px; padding:6px 10px;"><div style="color:var(--muted); font-size:0.75rem;">M-Pesa</div><b>${money(sum('mpesa'))}</b></div>
        <div style="flex:1; min-width:100px; border:1px solid var(--border, #33455c); border-radius:8px; padding:6px 10px;"><div style="color:var(--muted); font-size:0.75rem;">Total (${rows.length})</div><b>${money(sum('all'))}</b></div>
      </div>
      ${summaryHtml}
      ${canEdit && rows.length ? `<div id="pr-bar" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin:6px 0; padding:6px 8px; border:1px dashed var(--border, #33455c); border-radius:8px;">${prBarHtml()}</div>` : ''}
      ${rows.length ? `<div class="pr-scroll"><table>
        <thead><tr>${canEdit ? `<th><input type="checkbox" id="pr-all" title="Select all ${rows.length} matching" ${prSelected.size === rows.length ? 'checked' : ''} onchange="custPrAll(this.checked)"></th>` : ''}<th>Date</th><th>Customer</th><th>Method</th><th class="num">Amount</th>${canEdit ? '<th></th>' : ''}</tr></thead>
        <tbody>${shown.map(r => `<tr>
          ${canEdit ? `<td><input type="checkbox" ${prSelected.has(r.e.id) ? 'checked' : ''} onchange="custPrToggle('${r.e.id}', this.checked)"></td>` : ''}
          <td>${fmtDate(r.e.created_at)}</td>
          <td class="cust">${escapeHtml(r.a.name)}</td>
          <td style="font-weight:700; color:${r.m === 'mpesa' ? '#1a7f37' : 'inherit'};">${r.m === 'mpesa' ? 'M-Pesa' : 'Cash'}</td>
          <td class="num">${money(r.e.amount)}</td>
          ${canEdit ? `<td><button class="secondary" style="padding:4px 8px; font-size:0.8rem; white-space:nowrap;" onclick="custSwitchMethod('${r.e.id}')">→ ${r.m === 'mpesa' ? 'Cash' : 'M-Pesa'}</button></td>` : ''}</tr>`).join('')}</tbody></table></div>
        ${rows.length > shown.length ? `<div style="color:var(--muted); font-size:0.8rem; margin-top:4px;">Showing the newest ${shown.length} of ${rows.length}. Narrow the filters to see the rest (totals above cover all ${rows.length}).</div>` : ''}`
        : '<div class="empty-state">No payments match.</div>'}`;
  };

  // Download payments as a PDF: Date | Customer | Method | Amount.
  // 'cash' / 'mpesa' = a separate PDF for that method only; 'filtered' = whatever the Method filter shows.
  // The other filters (search, amount, dates) always apply.
  window.custPayDownload = function (which) {
    if (!window.jspdf || !window.jspdf.jsPDF) { alert('The PDF library did not load. Check your internet connection and refresh the page.'); return; }
    const methodSel = document.getElementById('pr-method').value;
    const method = which === 'filtered' ? methodSel : which;
    const amtQ = digitsOf(document.getElementById('pr-amt').value);
    const q = document.getElementById('pr-q').value.trim().toLowerCase();
    const from = document.getElementById('pr-from').value, to = document.getElementById('pr-to').value;

    const rows = [];
    accounts.forEach(a => a.entries.forEach(e => {
      if (e.entry_type !== 'payment') return;
      const m = e.method === 'mpesa' ? 'mpesa' : 'cash';
      const day = localISO(new Date(e.created_at));
      if (method !== 'all' && m !== method) return;
      if (amtQ && !String(Math.round(Number(e.amount))).includes(amtQ)) return;
      if (from && day < from) return;
      if (to && day > to) return;
      if (q && !(a.key.includes(q) || phoneMatches(a.phone, q))) return;
      rows.push({ day, name: a.name, m, amount: Number(e.amount), at: e.created_at });
    }));
    if (!rows.length) { alert('No payments match, so there is nothing to download.'); return; }
    rows.sort((x, y) => new Date(x.at) - new Date(y.at));   // oldest first, like a statement

    const label = (m) => m === 'mpesa' ? 'M-Pesa' : 'Cash';
    const n = (v) => Math.round(v).toLocaleString('en-US');
    const cashTotal = rows.filter(r => r.m === 'cash').reduce((s, r) => s + r.amount, 0);
    const mpesaTotal = rows.filter(r => r.m === 'mpesa').reduce((s, r) => s + r.amount, 0);
    const title = method === 'cash' ? 'Cash Payments' : method === 'mpesa' ? 'M-Pesa Payments' : 'Cash & M-Pesa Payments';
    const period = (from || to)
      ? (from ? fmtDate(from + 'T12:00:00') : 'start') + ' to ' + (to ? fmtDate(to + 'T12:00:00') : 'today')
      : 'All dates (' + fmtDate(rows[0].at) + ' to ' + fmtDate(rows[rows.length - 1].at) + ')';

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
    const L = 40, R = 555, COL_DATE = L + 4, COL_CUST = 140, COL_METH = 360, COL_AMT = R - 4, ROW = 20, BOTTOM = 790;
    let y = 50, page = 1;

    const head = () => {
      doc.setTextColor(0, 0, 0);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
      doc.text('Thuku Store & Lorry', L, y); y += 22;
      doc.setFontSize(13);
      doc.text(title, L, y); y += 16;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
      doc.text(period, L, y); y += 20;
      doc.setFillColor(230, 233, 238);
      doc.rect(L, y - 14, R - L, ROW, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5);
      doc.text('Date', COL_DATE, y);
      doc.text('Customer', COL_CUST, y);
      doc.text('Paid by', COL_METH, y);
      doc.text('Amount (Ksh)', COL_AMT, y, { align: 'right' });
      y += ROW;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5);
    };
    head();

    rows.forEach((r, i) => {
      if (y > BOTTOM - ROW) { doc.addPage(); page++; y = 50; head(); }
      if (i % 2) { doc.setFillColor(246, 247, 249); doc.rect(L, y - 14, R - L, ROW, 'F'); }
      doc.setFont('helvetica', 'normal');
      doc.text(fmtDate(r.at), COL_DATE, y);
      doc.text(doc.splitTextToSize(r.name, COL_METH - COL_CUST - 10)[0], COL_CUST, y);
      doc.setFont('helvetica', 'bold');
      doc.text(label(r.m), COL_METH, y);
      doc.setFont('helvetica', 'normal');
      doc.text(n(r.amount), COL_AMT, y, { align: 'right' });
      y += ROW;
    });

    // totals
    if (y > BOTTOM - 80) { doc.addPage(); page++; y = 50; }
    y += 4;
    doc.setLineWidth(1); doc.setDrawColor(0, 0, 0);
    doc.line(L, y - 12, R, y - 12);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    const totalLine = (txt, val) => { doc.text(txt, COL_DATE, y); doc.text(n(val), COL_AMT, y, { align: 'right' }); y += ROW; };
    if (method !== 'mpesa') totalLine('Total Cash', cashTotal);
    if (method !== 'cash') totalLine('Total M-Pesa', mpesaTotal);
    if (method === 'all') totalLine('GRAND TOTAL', cashTotal + mpesaTotal);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(rows.length + ' payment' + (rows.length === 1 ? '' : 's'), COL_DATE, y);

    // page numbers + printed stamp
    const pages = doc.getNumberOfPages();
    for (let p = 1; p <= pages; p++) {
      doc.setPage(p); doc.setFontSize(8); doc.setFont('helvetica', 'normal');
      doc.text('Printed ' + new Date().toLocaleString('en-KE'), L, 820);
      doc.text('Page ' + p + ' of ' + pages, R, 820, { align: 'right' });
    }

    doc.save((method === 'all' ? 'all' : method === 'mpesa' ? 'mpesa' : 'cash') + '-payments_' + todayDateInputValue() + '.pdf');
  };

  // Change ONLY the payment method (cash <-> mpesa). Amount, date and balance are untouched.
  window.custSwitchMethod = async function (id) {
    let entry = null, acct = null;
    accounts.forEach(a => a.entries.forEach(e => { if (e.id === id) { entry = e; acct = a; } }));
    if (!entry) return;
    const newM = entry.method === 'mpesa' ? 'cash' : 'mpesa';
    if (!confirm(`${acct.name} — ${money(entry.amount)} on ${fmtDate(entry.created_at)}\n\nChange from ${entry.method === 'mpesa' ? 'M-Pesa' : 'Cash'} to ${newM === 'mpesa' ? 'M-Pesa' : 'Cash'}?\n(Only the method changes — amount and date stay the same.)`)) return;
    if (!navigator.onLine) { alert('Editing needs internet.'); return; }
    const { data, error } = await supabaseClient.from('lorry_customer_ledger').update({ method: newM }).eq('id', id).select('id');
    if (error) { alert('Error: ' + error.message); return; }
    if (!data || !data.length) { alert('The change was blocked by database permissions (UPDATE policy on lorry_customer_ledger).'); return; }
    await loadCustomers();   // refreshes the report too
  };

  // ─── EDIT CUSTOMER DETAILS (name, phone, location, notes) ───
  window.custToggleEdit = function () {
    const f = document.getElementById('cust-edit-form');
    if (f) f.style.display = f.style.display === 'none' ? 'block' : 'none';
  };

  window.custSaveEdit = async function () {
    const a = accounts.find(x => x.key === selectedKey);
    if (!a) return;
    const errEl = document.getElementById('ce-err');
    errEl.style.display = 'none';
    const showErr = (m) => { errEl.textContent = m; errEl.style.display = 'block'; };

    const name = document.getElementById('ce-name').value.trim();
    const phone = document.getElementById('ce-phone').value.trim();
    const location = document.getElementById('ce-location').value.trim();
    const notes = document.getElementById('ce-notes').value.trim();
    if (!name) return showErr('Customer name cannot be empty.');
    if (!navigator.onLine) return showErr('Editing a customer needs internet.');

    const newKey = keyOf(name);
    if (newKey !== a.key && accounts.some(x => x.key === newKey)) {
      if (!confirm(`A customer named "${name}" already exists.\n\nSaving will merge ${a.name}'s records into that account. Continue?`)) return;
    }

    // Every ledger row of this customer carries the same details
    const oldNames = [...new Set(a.entries.map(e => e.customer_name))];
    const patch = { customer_name: name, phone: phone || null, location: location || null, notes: notes || null };
    const { data, error } = await supabaseClient
      .from('lorry_customer_ledger').update(patch).in('customer_name', oldNames).select('id');
    if (error) return showErr('Error: ' + error.message);
    // With row-level security, a blocked update affects 0 rows without an error
    if (!data || data.length < a.entries.length) {
      return showErr(`Only ${data ? data.length : 0} of ${a.entries.length} records were updated. Check the UPDATE policy on lorry_customer_ledger, then try again.`);
    }

    // Keep the Profit Report's customer names in step after a rename (best effort)
    if (oldNames.some(n => n !== name)) {
      await supabaseClient.from('lorry_sales').update({ customer_name: name }).in('customer_name', oldNames);
    }

    selectedKey = newKey;
    await loadCustomers();
    if (typeof loadProfitReport === 'function') loadProfitReport();
  };

  // ─── CUSTOMER PAYS CREDIT (from an open account) ───
  window.custPayPreview = function () {
    const a = accounts.find(x => x.key === selectedKey);
    const el = document.getElementById('cp-preview');
    if (!a || !el) return;
    const amt = parseFloat(document.getElementById('cp-amt').value) || 0;
    el.innerHTML = amt > 0
      ? `Credit: ${creditText(a.balance)} → <span style="color:#1a7f37;">${creditText(a.balance - amt)}</span> (reduced by ${money(amt)})`
      : `Credit now: ${creditText(a.balance)}`;
  };

  window.custPayCredit = async function () {
    const a = accounts.find(x => x.key === selectedKey);
    if (!a) return;
    const errEl = document.getElementById('cp-err');
    errEl.style.display = 'none';
    const showErr = (m) => { errEl.textContent = m; errEl.style.display = 'block'; };

    const amount = parseFloat(document.getElementById('cp-amt').value);
    const method = document.getElementById('cp-via').value;
    const day = document.getElementById('cp-date').value;
    if (!amount || amount <= 0) return showErr('Enter the amount paid.');
    // (no upper limit: paying more than the credit is kept as an advance)
    if (!day) return showErr('Pick the date paid.');
    if (!navigator.onLine) return showErr('Recording a payment needs internet.');

    const [y, m, d] = day.split('-').map(Number);
    const now = new Date();
    const createdAt = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds()).toISOString();
    const { error } = await supabaseClient.from('lorry_customer_ledger').insert([{
      customer_name: a.name, location: a.location || null,
      entry_type: 'payment', amount, method, paid_at_order: false, staff_id: currentStaff.id, created_at: createdAt
    }]);
    if (error) return showErr('Error: ' + error.message);

    const left = a.balance - amount;
    await loadCustomers();
    alert(`✅ ${money(amount)} received from ${a.name}. ${left > 0 ? 'Credit remaining: ' + money(left) + '.' : (left < 0 ? 'Advance on account: ' + money(-left) + '.' : 'Account cleared.')}`);
  };

  // Fix a typo: change the amount, method or date of an entry (admin)
  window.custEditEntry = async function (id) {
    let entry = null, acct = null;
    accounts.forEach(a => a.entries.forEach(e => { if (e.id === id) { entry = e; acct = a; } }));
    if (!entry) return;
    const isDel = entry.entry_type === 'delivery';

    const amtAns = prompt(`${acct.name}\n${isDel ? 'Order total' : 'Payment amount'} (Ksh):`, entry.amount);
    if (amtAns === null) return;
    const amount = parseFloat(amtAns);
    if (!amount || amount <= 0) { alert('Enter a valid amount.'); return; }

    let method = entry.method;
    if (!isDel) {
      const mAns = prompt('Paid by? Type: cash or mpesa', entry.method || 'cash');
      if (mAns === null) return;
      method = mAns.trim().toLowerCase();
      if (!['cash', 'mpesa'].includes(method)) { alert('Please type cash or mpesa.'); return; }
    }

    const dayAns = prompt('Date (YYYY-MM-DD):', localISO(new Date(entry.created_at)));
    if (dayAns === null) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayAns.trim())) { alert('Use the format YYYY-MM-DD, e.g. 2026-11-18.'); return; }

    // (payments may now be more than the total ordered — the extra is shown as an advance)
    if (isDel && entry.items && entry.items.length && !confirm('This order has a product list. Only the total will change — the product list stays as it is. Continue?')) return;
    if (!navigator.onLine) { alert('Editing needs internet.'); return; }

    const orig = new Date(entry.created_at);
    const [y, m, d] = dayAns.trim().split('-').map(Number);
    const patch = { amount, created_at: new Date(y, m - 1, d, orig.getHours(), orig.getMinutes(), orig.getSeconds()).toISOString() };
    if (!isDel) patch.method = method;
    const { error } = await supabaseClient.from('lorry_customer_ledger').update(patch).eq('id', id);
    if (error) { alert('Error: ' + error.message); return; }
    await loadCustomers();
  };

  window.custDeleteEntry = async function (id) {
    if (!confirm('Delete this entry from the account?\n(Stock and the Profit Report are NOT changed.)')) return;
    const { error } = await supabaseClient.from('lorry_customer_ledger').delete().eq('id', id);
    if (error) { alert('Error: ' + error.message); return; }
    await loadCustomers();
  };

  // ─── ADD PAST RECORD (back-dated; account only — no stock or Profit Report change) ───
  window.custTogglePast = function () {
    const f = document.getElementById('cust-past');
    const open = f.style.display === 'none';
    f.style.display = open ? 'block' : 'none';
    if (!open) return;
    document.getElementById('cust-products').innerHTML =
      storeProducts.map(p => `<option value="${escapeAttr(displayName(p))}">`).join('');
    if (!document.getElementById('past-date').value) document.getElementById('past-date').value = todayDateInputValue();
    custPastRecalc();
  };

  // optional product lines
  window.custPastAddLine = function () {
    const row = document.createElement('div');
    row.className = 'past-line';
    row.style.cssText = 'display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:6px;';
    row.innerHTML = `
      <input type="text" class="pl-name" list="cust-products" placeholder="Product" autocomplete="off" style="flex:2; min-width:160px;">
      <input type="number" class="pl-qty" min="0" step="any" placeholder="Qty" style="width:70px;">
      <input type="number" class="pl-price" min="0" step="any" placeholder="Price" style="width:100px;">
      <button class="secondary" type="button" onclick="this.parentNode.remove(); custPastTotal();">✕</button>`;
    document.getElementById('past-lines').appendChild(row);
  };

  function pastLines() {
    return Array.from(document.querySelectorAll('#past-lines .past-line')).map(r => ({
      name: r.querySelector('.pl-name').value.trim(),
      qty: parseFloat(r.querySelector('.pl-qty').value),
      price: parseFloat(r.querySelector('.pl-price').value)
    })).filter(l => l.name || l.qty || l.price);
  }

  // product lines fill the order total (you can still edit it)
  window.custPastTotal = function () {
    const t = pastLines().reduce((s, l) => s + ((l.qty > 0 && l.price >= 0) ? l.qty * l.price : 0), 0);
    if (t > 0) document.getElementById('past-total-input').value = t;
    custPastRecalc();
  };

  // successive credit payments
  window.custPastAddPay = function () {
    const row = document.createElement('div');
    row.className = 'past-pay';
    row.style.cssText = 'display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:6px;';
    row.innerHTML = `
      <input type="date" class="pp-date" style="flex:1; min-width:140px;">
      <input type="number" class="pp-amt" min="0" step="any" placeholder="Amount" style="flex:1; min-width:100px;">
      <select class="pp-via" style="flex:1; min-width:90px;"><option value="cash">Cash</option><option value="mpesa">M-Pesa</option></select>
      <button class="secondary" type="button" onclick="this.parentNode.remove(); custPastRecalc();">✕</button>`;
    document.getElementById('past-credit-pays').appendChild(row);
  };

  function pastPays() {
    return Array.from(document.querySelectorAll('#past-credit-pays .past-pay')).map(r => ({
      day: r.querySelector('.pp-date').value,
      amount: parseFloat(r.querySelector('.pp-amt').value),
      method: r.querySelector('.pp-via').value
    })).filter(p => p.day || p.amount);
  }

  window.custPastRecalc = function () {
    const total = parseFloat(document.getElementById('past-total-input').value) || 0;
    const paidDay = parseFloat(document.getElementById('past-del-paid').value) || 0;
    const later = pastPays().reduce((s, p) => s + (p.amount > 0 ? p.amount : 0), 0);
    const creditEl = document.getElementById('past-credit');
    const rem = document.getElementById('past-remaining');

    // Payment only (no order total): it just reduces the credit the customer already has
    if (total <= 0 && (paidDay > 0 || later > 0)) {
      creditEl.textContent = '— (no order)';
      rem.textContent = 'Payment only: reduces credit by ' + money(paidDay + later);
      rem.style.color = '#1a7f37';
      return;
    }

    const afterDay = total - paidDay, remaining = afterDay - later;
    creditEl.textContent = money(afterDay);
    rem.textContent = money(remaining);
    rem.style.color = remaining < 0 ? '#c0392b' : (remaining === 0 ? '#1a7f37' : '#c0392b');
  };

  window.custSavePast = async function () {
    const errEl = document.getElementById('past-err');
    errEl.style.display = 'none';
    const showErr = (m) => { errEl.textContent = m; errEl.style.display = 'block'; };

    const name = document.getElementById('past-name').value.trim();
    const day = document.getElementById('past-date').value;
    const total = parseFloat(document.getElementById('past-total-input').value) || 0;
    const paidDay = parseFloat(document.getElementById('past-del-paid').value) || 0;
    const via = document.getElementById('past-del-via').value;
    const hasOrder = total > 0;
    if (!name) return showErr('Enter the customer name.');
    if (!day) return showErr('Pick the date.');

    const lines = pastLines();
    for (const l of lines) {
      if (!l.name || !l.qty || l.qty <= 0 || isNaN(l.price) || l.price < 0) return showErr('Finish or remove the incomplete product line.');
    }
    const pays = pastPays();
    if (!hasOrder && !(paidDay > 0) && !pays.length) return showErr('Enter the order total, or the amount the customer paid.');
    if (hasOrder && (paidDay < 0 || paidDay > total)) return showErr(`Paid on the order day must be between 0 and ${money(total)}.`);
    for (const p of pays) {
      if (!p.day) return showErr('Every credit payment needs a date.');
      if (!p.amount || p.amount <= 0) return showErr('Every credit payment needs an amount.');
      if (hasOrder && p.day < day) return showErr(`A credit payment is dated before the order date (${formatLedgerDate(day)}).`);
    }
    const laterTotal = pays.reduce((s, p) => s + p.amount, 0);
    if (hasOrder && laterTotal > total - paidDay) return showErr(`Credit payments (${money(laterTotal)}) are more than the credit (${money(total - paidDay)}).`);
    if (!navigator.onLine) return showErr('Saving needs internet.');

    // each entry keeps its chosen day; the current time of day keeps same-day entries in order
    const now = new Date();
    const at = (iso, plusSec) => {
      const [y, m, d] = iso.split('-').map(Number);
      return new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds() + plusSec).toISOString();
    };
    const common = { customer_name: name, staff_id: currentStaff.id };
    const rows = [];
    if (hasOrder) {
      rows.push({
        ...common, entry_type: 'delivery', paid_at_order: false, amount: total, created_at: at(day, 0),
        items: lines.length ? lines.map(l => ({ name: l.name, qty: l.qty, price: l.price })) : null
      });
      if (paidDay > 0) rows.push({ ...common, entry_type: 'payment', amount: paidDay, method: via, paid_at_order: true, created_at: at(day, 1) });
    } else if (paidDay > 0) {
      // payment only: no order row, it simply reduces the customer's existing credit
      rows.push({ ...common, entry_type: 'payment', amount: paidDay, method: via, paid_at_order: false, created_at: at(day, 1) });
    }
    pays.slice().sort((x, y) => x.day.localeCompare(y.day)).forEach((p, i) => {
      rows.push({ ...common, entry_type: 'payment', amount: p.amount, method: p.method, paid_at_order: false, created_at: at(p.day, 2 + i) });
    });

    const { error } = await supabaseClient.from('lorry_customer_ledger').insert(rows);
    if (error) return showErr('Error: ' + error.message);
    selectedKey = keyOf(name);

    // clear for the next record (the customer name stays so you can add their next order)
    document.getElementById('past-lines').innerHTML = '';
    document.getElementById('past-credit-pays').innerHTML = '';
    ['past-total-input', 'past-del-paid'].forEach(id => document.getElementById(id).value = '');
    custPastRecalc();
    await loadCustomers();
    if (hasOrder) {
      alert(`✅ Past record saved for ${name} — credit remaining ${money(total - paidDay - laterTotal)}. You can add another order for the same customer.`);
    } else {
      alert(`✅ Payment of ${money(paidDay + laterTotal)} saved for ${name}.`);
    }
  };

  // ─── WIRING ───
  const origRender = window.renderLorryStock;
  window.renderLorryStock = function () { if (origRender) origRender.apply(this, arguments); renderItems(); };

  const wait = setInterval(() => {
    if (typeof currentStaff !== 'undefined' && currentStaff) {
      clearInterval(wait);
      if (!can('add_past_records')) {
        const b = document.querySelector('#customers-card [onclick="custTogglePast()"]');
        if (b) b.style.display = 'none';
        const f = document.getElementById('cust-past'); if (f) f.remove();
      }
      loadCustomers();
    }
  }, 300);
})();
