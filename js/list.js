// One list for every table of the console: search, date range, filters, sort by clicking a column title, 10/25/50/100
// per page and a page bar. For a database function that returns rows, all of it happens on the server (PostgREST on the
// result of the function). For rows the page already holds (they come inside one JSON answer) the same controls work
// on those rows. What was chosen is remembered per list on this browser.
//
//   AdminList.define('audit', {
//     unit: 'aksi',                          // "123 aksi · halaman 1 dari 13 · 10 per halaman"
//     rpc: 'admin_audit_list', args: () => ({ p_limit: 100000 }),   // server list ...
//     rows: () => someArray,                 // ... or rows already in the page
//     columns: [{ label: 'Waktu', sort: 'at', cls: 'nw', cell: (r) => 'inner html' }],
//     search: ['admin_email', 'action'], searchPlaceholder: 'cari email atau aksi',
//     date: 'at', dateOnly: false,           // the column the two date fields filter
//     filters: [{ key: 'jenis', label: 'Jenis', options: [['x', 'Label', [['eq', 'kind', 'x']]]] }],
//     sort: 'at', desc: true,                // the order until the person picks another
//     rowAttr: (r) => 'class="clickrow" data-act="..."', empty: 'Belum ada.', tools: '<button ...>', onRows: (rows) => {},
//   });
//   const html = await AdminList.html('audit');   // put it in the page
//   AdminList.refresh('audit');                   // read it again in place
//   const all = await AdminList.all('audit');     // every row that matches (CSV)
(function () {
  'use strict';
  const SIZES = [10, 25, 50, 100];
  const defs = {};
  const state = {};
  let client = null;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('id-ID');
  const keyOf = (id) => 'admin-list:' + id;

  function load(id) {
    if (state[id]) return state[id];
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(keyOf(id)) || '{}') || {}; } catch (e) { /* none saved */ }
    const d = defs[id];
    const sortable = d.columns.filter((c) => c.sort).map((c) => c.sort);
    const sortOk = saved.sort && (sortable.includes(saved.sort) || saved.sort === d.sort);
    state[id] = {
      size: SIZES.includes(saved.size) ? saved.size : 10,
      sort: sortOk ? saved.sort : d.sort || null,
      desc: sortOk ? !!saved.desc : !!d.desc,
      q: saved.q || '', from: saved.from || '', to: saved.to || '', f: saved.f || {},
      page: 0, total: 0,
    };
    return state[id];
  }
  function save(id) {
    const s = state[id];
    try { localStorage.setItem(keyOf(id), JSON.stringify({ size: s.size, sort: s.sort, desc: s.desc, q: s.q, from: s.from, to: s.to, f: s.f })); } catch (e) { /* private window */ }
  }

  const nextDay = (d) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };
  // what is asked of the rows: a list of [operator, column, value]
  function conditions(id) {
    const d = defs[id], s = load(id), out = [];
    for (const f of d.filters || []) {
      const picked = (f.options || []).find((o) => String(o[0]) === String(s.f[f.key] || ''));
      if (picked) out.push(...picked[2]);
    }
    if (d.date && s.from) out.push(['gte', d.date, d.dateOnly ? s.from : s.from + 'T00:00:00+07:00']);
    if (d.date && s.to) out.push(['lt', d.date, d.dateOnly ? nextDay(s.to) : nextDay(s.to) + 'T00:00:00+07:00']);
    return out;
  }
  // the search word, without the characters that mean something in a PostgREST filter
  const term = (id) => load(id).q.replace(/[,()*%\\"']/g, ' ').trim();

  function query(id, from, to) {
    const d = defs[id], s = load(id);
    let q = client.rpc(d.rpc, d.args ? d.args() : {}, { count: 'exact' });
    for (const [op, col, val] of conditions(id)) q = q[op](col, val);
    const word = term(id);
    if (word && (d.search || []).length) q = q.or(d.search.map((c) => `${c}.ilike."*${word}*"`).join(','));
    if (s.sort) q = q.order(s.sort, { ascending: !s.desc, nullsFirst: false });
    if (d.tie) q = q.order(d.tie, { ascending: true });
    return q.range(from, to);
  }

  function matches(row, op, col, val) {
    const v = row[col];
    const cmp = () => {
      if (v == null) return null;
      if (typeof val === 'number') return Number(v) - val;
      const a = Date.parse(v), b = Date.parse(val);
      if (!Number.isNaN(a) && !Number.isNaN(b)) return a - b;
      return String(v).localeCompare(String(val));
    };
    if (op === 'eq') return String(v) === String(val);
    if (op === 'neq') return String(v) !== String(val);
    if (op === 'is') return val === null ? v == null : v === val;
    if (op === 'in') return val.map(String).includes(String(v));
    if (op === 'ilike') return String(v ?? '').toLowerCase().includes(String(val).replace(/[*%]/g, '').toLowerCase());
    const c = cmp();
    if (c === null) return false;
    return op === 'gt' ? c > 0 : op === 'gte' ? c >= 0 : op === 'lt' ? c < 0 : op === 'lte' ? c <= 0 : true;
  }
  function inBrowser(id, rows) {
    const d = defs[id], s = load(id), word = term(id).toLowerCase();
    let out = rows.filter((r) => conditions(id).every(([op, col, val]) => matches(r, op, col, val)) && (!word || (d.search || []).some((c) => String(r[c] ?? '').toLowerCase().includes(word))));
    if (s.sort) {
      out = [...out].sort((a, b) => {
        const x = a[s.sort], y = b[s.sort];
        if (x === y) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        const n = Number(x) - Number(y);
        const c = !Number.isNaN(n) && typeof x !== 'string' ? n : String(x).localeCompare(String(y), 'id', { numeric: true });
        return s.desc ? -c : c;
      });
    }
    return out;
  }

  async function fetchPage(id) {
    const d = defs[id], s = load(id);
    if (d.rows) {
      const all = inBrowser(id, (await d.rows()) || []);
      s.total = all.length;
      s.page = Math.min(s.page, Math.max(0, Math.ceil(s.total / s.size) - 1));
      return all.slice(s.page * s.size, (s.page + 1) * s.size);
    }
    let res = await query(id, s.page * s.size, (s.page + 1) * s.size - 1);
    // a page that no longer exists (rows went away): back to the first
    if (s.page > 0 && (res.error || !(res.data || []).length)) { s.page = 0; res = await query(id, 0, s.size - 1); }
    if (res.error) throw res.error;
    s.total = res.count == null ? (res.data || []).length : res.count;
    return res.data || [];
  }

  async function all(id) {
    const d = defs[id];
    if (d.rows) return inBrowser(id, (await d.rows()) || []);
    const out = [];
    for (let from = 0; from < 100000; from += 1000) {
      const res = await query(id, from, from + 999);
      if (res.error) throw res.error;
      out.push(...(res.data || []));
      if ((res.data || []).length < 1000) break;
    }
    return out;
  }

  function controls(id) {
    const d = defs[id], s = load(id);
    const parts = [];
    if ((d.search || []).length) parts.push(`<input class="lq" data-ls="q" value="${esc(s.q)}" placeholder="${esc(d.searchPlaceholder || 'cari')}">`);
    for (const f of d.filters || []) {
      parts.push(`<select data-ls="f" data-k="${esc(f.key)}" aria-label="${esc(f.label)}"><option value="">${esc(f.label)}: semua</option>${f.options.map((o) => `<option value="${esc(o[0])}" ${String(s.f[f.key] || '') === String(o[0]) ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`);
    }
    if (d.date) parts.push(`<label class="ld">${esc(d.dateLabel || 'Dari')}<input type="date" data-ls="from" value="${esc(s.from)}"></label><label class="ld">sampai<input type="date" data-ls="to" value="${esc(s.to)}"></label>`);
    parts.push('<button class="btn sm sec" data-ls="reset">Reset</button>');
    if (d.tools) parts.push(typeof d.tools === 'function' ? d.tools() : d.tools);
    return `<div class="filters">${parts.join('')}</div>`;
  }

  function pager(id) {
    const s = load(id), d = defs[id];
    const pages = Math.max(1, Math.ceil(s.total / s.size));
    const near = new Set([0, pages - 1, s.page - 1, s.page, s.page + 1]);
    let nums = '', gap = false;
    for (let p = 0; p < pages; p++) {
      if (near.has(p)) { nums += `<button data-ls="page" data-p="${p}" class="${p === s.page ? 'on' : ''}">${num(p + 1)}</button>`; gap = false; } else if (!gap) { nums += '<span class="hint">…</span>'; gap = true; }
    }
    return `<div class="pager"><span class="hint">${num(s.total)} ${esc(d.unit || 'baris')} · halaman ${num(s.page + 1)} dari ${num(pages)} · ${s.size} per halaman</span><span class="sp"></span>
      <label class="ld">Per halaman<select data-ls="size">${SIZES.map((n) => `<option ${s.size === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <button data-ls="page" data-p="${s.page - 1}" ${s.page <= 0 ? 'disabled' : ''}>Sebelumnya</button>${nums}<button data-ls="page" data-p="${s.page + 1}" ${s.page + 1 >= pages ? 'disabled' : ''}>Berikutnya</button></div>`;
  }

  async function inner(id) {
    const d = defs[id], s = load(id);
    let rows = [], error = null;
    try { rows = await fetchPage(id); } catch (e) { error = e; s.total = 0; }
    if (d.onRows) d.onRows(rows);
    const head = d.columns.map((c) => {
      const on = c.sort && s.sort === c.sort;
      return `<th class="${c.cls || ''}${c.sort ? ' so' : ''}${on ? ' on' : ''}" ${c.sort ? `data-ls="sort" data-col="${esc(c.sort)}" title="${esc(c.title || 'Urutkan menurut ' + c.label)}"` : c.title ? `title="${esc(c.title)}"` : ''}>${esc(c.label)}${on ? (s.desc ? ' ▼' : ' ▲') : ''}</th>`;
    }).join('');
    const body = error
      ? `<tr><td colspan="${d.columns.length}" class="down">Gagal memuat: ${esc(error.message || error)}</td></tr>`
      : rows.map((r) => `<tr ${d.rowAttr ? d.rowAttr(r) : ''}>${d.columns.map((c) => `<td class="${c.cls || ''}">${c.cell(r)}</td>`).join('')}</tr>`).join('')
        || `<tr><td colspan="${d.columns.length}" class="hint">${esc(d.empty || 'Tidak ada yang cocok.')}</td></tr>`;
    return `${controls(id)}<div class="tablewrap"><table class="list"><tr>${head}</tr>${body}</table></div>${pager(id)}`;
  }

  async function html(id) { return `<div class="listbox" data-list="${esc(id)}">${await inner(id)}</div>`; }

  const turn = {};
  async function refresh(id) {
    const box = document.querySelector(`.listbox[data-list="${id}"]`);
    if (!box) return;
    const mine = (turn[id] = (turn[id] || 0) + 1);
    box.classList.add('busy');
    const active = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.ls : null;
    const out = await inner(id);
    if (mine !== turn[id]) return; // a newer read is on its way
    box.innerHTML = out;
    box.classList.remove('busy');
    if (active === 'q') { const i = box.querySelector('[data-ls=q]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  }

  function change(id, f) {
    const s = load(id);
    f(s);
    save(id);
    return refresh(id);
  }
  const boxOf = (el) => el.closest('.listbox');

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('.listbox [data-ls]');
    if (!el) return;
    const kind = el.dataset.ls, id = boxOf(el).dataset.list;
    if (kind === 'sort') change(id, (s) => { s.desc = s.sort === el.dataset.col ? !s.desc : false; s.sort = el.dataset.col; s.page = 0; });
    else if (kind === 'page') change(id, (s) => { s.page = Math.max(0, Number(el.dataset.p)); });
    else if (kind === 'reset') change(id, (s) => { Object.assign(s, { q: '', from: '', to: '', f: {}, sort: defs[id].sort || null, desc: !!defs[id].desc, page: 0 }); });
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target.closest('.listbox [data-ls]');
    if (!el) return;
    const kind = el.dataset.ls, id = boxOf(el).dataset.list;
    if (kind === 'size') change(id, (s) => { s.size = Number(el.value); s.page = 0; });
    else if (kind === 'f') change(id, (s) => { s.f[el.dataset.k] = el.value; s.page = 0; });
    else if (kind === 'from' || kind === 'to') change(id, (s) => { s[kind] = el.value; s.page = 0; });
    else if (kind === 'q' && el.value !== load(id).q) change(id, (s) => { s.q = el.value; s.page = 0; });
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || !ev.target.matches('.listbox [data-ls=q]')) return;
    const id = boxOf(ev.target).dataset.list;
    change(id, (s) => { s.q = ev.target.value; s.page = 0; });
  });

  window.AdminList = {
    init: (sb) => { client = sb; },
    define: (id, def) => { defs[id] = def; },
    html, refresh, all,
    // for a page that sets a filter itself (a click on a chart)
    set: (id, patch) => change(id, (s) => { Object.assign(s, patch, { page: 0 }); }),
    get: (id) => (defs[id] ? { ...load(id) } : null),
  };
})();
