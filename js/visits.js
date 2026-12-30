// Sumber Pengunjung: visits and Play Store taps on artosku.my.id by where people came from, and the named links made here.
(function () {
  'use strict';
  const app = () => window.AdminApp;
  const PLATFORMS = [['ig', 'Instagram'], ['tiktok', 'TikTok'], ['threads', 'Threads'], ['fb', 'Facebook'], ['wa', 'WhatsApp'], ['x', 'X'], ['yt', 'YouTube'], ['google', 'Google'], ['bing', 'Bing'], ['lainnya', 'Lainnya'],
    ['langsung', 'Langsung / tidak diketahui'], ['situs', 'Situs lain']];
  const NOT_FOR_LINKS = ['langsung', 'situs']; // detected by the website, never chosen for a link
  const NAME = Object.fromEntries(PLATFORMS);
  const SITE = 'https://artosku.my.id/?s=';
  let days = 7;
  let filter = ''; // '' all, 'p:<platform>' or 's:<source>'
  const open = new Set();
  let data = null;
  let showArchived = false;

  const platformOf = (s) => {
    if (s === 'langsung') return 'langsung';
    if (String(s).startsWith('web-')) return 'situs';
    const p = String(s).split('-')[0];
    return p !== 'situs' && NAME[p] ? p : 'lainnya';
  };
  const pct = (taps, visits) => (visits ? Math.round((taps / visits) * 100) + '%' : '-');
  const slug = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const linkOf = (s) => (data.links || []).find((l) => l.source === s);
  const safeUrl = (u) => (/^https:\/\//.test(u || '') ? u : '');
  const sourceName = (s, platform) => {
    const l = linkOf(s);
    if (s === platform) return s === 'langsung' || s === 'lainnya' ? s : 'tanpa link khusus';
    return l ? l.label : s;
  };
  const sourceCell = (s, platform) => {
    const { esc } = app();
    const l = linkOf(s), url = l && safeUrl(l.post_url);
    const name = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(sourceName(s, platform))}</a>` : esc(sourceName(s, platform));
    return `${name}<br><span class="hint mono">${esc(s)}</span>`;
  };

  function totals(rows) {
    const by = new Map();
    for (const r of rows) {
      const t = by.get(r.source) || { source: r.source, visits: 0, taps: 0 };
      t.visits += r.visits; t.taps += r.play_taps; by.set(r.source, t);
    }
    return [...by.values()];
  }
  const byBest = (a, b) => b.taps - a.taps || b.visits - a.visits;

  function chartHtml() {
    const a = app();
    const rows = data.rows.filter((r) => !filter || (filter[0] === 'p' ? platformOf(r.source) === filter.slice(2) : r.source === filter.slice(2)));
    const items = [];
    for (let d = new Date(data.from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= data.today; d.setUTCDate(d.getUTCDate() + 1)) {
      const day = d.toISOString().slice(0, 10);
      const of = rows.filter((r) => String(r.day).slice(0, 10) === day);
      items.push({ d: day, lab: day.slice(8), aria: day, v: of.reduce((n, r) => n + r.visits, 0), taps: of.reduce((n, r) => n + r.play_taps, 0) });
    }
    return a.chart('visits', items, (v) => a.num(v), (it, i) => `<b>${a.esc(new Date(it[i].d + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' }))}</b>: ${a.num(it[i].v)} kunjungan · ${a.num(it[i].taps)} ketukan Play · ${pct(it[i].taps, it[i].v)}`);
  }

  function tableHtml(all) {
    const a = app();
    const groups = PLATFORMS.map(([p, name]) => {
      const list = all.filter((t) => platformOf(t.source) === p).sort(byBest);
      return { p, name, list, visits: list.reduce((n, t) => n + t.visits, 0), taps: list.reduce((n, t) => n + t.taps, 0) };
    }).filter((g) => g.list.length).sort(byBest);
    if (!groups.length) return '<p class="hint">Belum ada kunjungan di rentang ini.</p>';
    const cells = (t) => `<td class="n">${a.num(t.visits)}</td><td class="n">${a.num(t.taps)}</td><td class="n">${pct(t.taps, t.visits)}</td>`;
    return `<div class="tablewrap"><table><tr><th>Sumber</th><th class="n">Kunjungan</th><th class="n">Ketuk Play</th><th class="n">%</th></tr>${groups.map((g) =>
      `<tr><td><button class="btn sm sec" data-act="visit-open" data-v="${g.p}" aria-expanded="${open.has(g.p)}">${open.has(g.p) ? '▾' : '▸'} ${g.name}</button></td>${cells(g)}</tr>` +
      (open.has(g.p) ? g.list.map((t) => `<tr><td style="padding-left:28px">${sourceCell(t.source, g.p)}</td>${cells(t)}</tr>`).join('') : '')).join('')}</table></div>`;
  }

  function linksHtml(all) {
    const a = app();
    const by = new Map(all.map((t) => [t.source, t]));
    const list = data.links.filter((l) => showArchived || !l.archived_at);
    const archived = data.links.filter((l) => l.archived_at).length;
    const rows = list.map((l) => {
      const t = by.get(l.source) || { visits: 0, taps: 0 };
      const url = safeUrl(l.post_url);
      return `<tr><td>${url ? `<a href="${a.esc(url)}" target="_blank" rel="noopener noreferrer">${a.esc(l.label)}</a>` : a.esc(l.label)}${l.archived_at ? ' <span class="chip mu">arsip</span>' : ''}<br><span class="hint mono">?s=${a.esc(l.source)}</span></td>
        <td class="n">${a.num(t.visits)}</td><td class="n">${a.num(t.taps)}</td>
        <td class="n"><button class="btn sm sec" data-act="visit-copy" data-v="${a.esc(l.source)}">Salin</button> <button class="btn sm sec" data-act="visit-archive" data-v="${a.esc(l.source)}" data-on="${l.archived_at ? '' : '1'}">${l.archived_at ? 'Pulihkan' : 'Arsipkan'}</button></td></tr>`;
    }).join('');
    return `${list.length ? `<div class="tablewrap"><table><tr><th>Link</th><th class="n">Kunjungan</th><th class="n">Ketuk Play</th><th></th></tr>${rows}</table></div>` : '<p class="hint">Belum ada link.</p>'}
      ${archived ? `<p><button class="btn sm sec" data-act="visit-archived">${showArchived ? 'Sembunyikan arsip' : `Tampilkan arsip (${archived})`}</button></p>` : ''}`;
  }

  async function page() {
    const a = app();
    data = await a.rpc('admin_web_visits', { p_days: days });
    const all = totals(data.rows);
    const visits = all.reduce((n, t) => n + t.visits, 0), taps = all.reduce((n, t) => n + t.taps, 0);
    const used = new Set(all.map((t) => platformOf(t.source)));
    const options = `<option value="">Semua sumber</option>` +
      PLATFORMS.filter(([p]) => used.has(p)).map(([p, n]) => `<option value="p:${p}"${filter === 'p:' + p ? ' selected' : ''}>${n}</option>`).join('') +
      all.sort(byBest).map((t) => `<option value="s:${a.esc(t.source)}"${filter === 's:' + t.source ? ' selected' : ''}>${a.esc(NAME[platformOf(t.source)])}: ${a.esc(sourceName(t.source, platformOf(t.source)))}</option>`).join('');
    const ranges = [[1, 'Hari ini'], [7, '7 hari'], [30, '30 hari'], [90, '90 hari']].map(([v, t]) => `<button data-act="visit-days" data-v="${v}" class="${days === v ? 'on' : ''}">${t}</button>`).join('');
    return `<h1>Sumber Pengunjung</h1><p class="sub">Hanya kunjungan lewat artosku.my.id yang terhitung; link Play Store langsung tidak. Hari dihitung WIB.</p>
      ${data.enabled ? '' : '<div class="warn">Penghitung sedang dimatikan (saklar web_visit_count).</div>'}
      <div class="ctl">${a.ctl('Rentang', a.seg(ranges))}</div>
      <div class="grid g3" style="margin-bottom:14px">
        <div class="card kpi"><div class="v">${a.num(visits)}</div><div class="l">Kunjungan</div></div>
        <div class="card kpi"><div class="v">${a.num(taps)}</div><div class="l">Ketukan Play Store</div></div>
        <div class="card kpi"><div class="v">${pct(taps, visits)}</div><div class="l">Ketukan per kunjungan</div></div>
      </div>
      <div class="card" style="margin-bottom:14px"><h3>Per hari</h3><div class="ctl">${a.ctl('Sumber', `<select data-act="visit-filter">${options}</select>`)}</div>${chartHtml()}</div>
      <div class="card" style="margin-bottom:14px"><h3>Per sumber</h3><p class="hint">Ketuk nama medsos untuk melihat tiap postingan. Urut dari ketukan Play terbanyak.</p>${tableHtml(all)}</div>
      <div class="card" style="margin-bottom:14px"><h3>Buat link</h3>
        <form id="visitform">
          <div class="row2"><div class="field"><label for="vl-platform">Medsos</label><select id="vl-platform">${PLATFORMS.filter(([p]) => !NOT_FOR_LINKS.includes(p)).map(([p, n]) => `<option value="${p}">${n}</option>`).join('')}</select></div>
          <div class="field"><label for="vl-label">Nama postingan</label><input id="vl-label" maxlength="80" placeholder="mis. video paus" required></div></div>
          <div class="row2"><div class="field"><label for="vl-code">Kode</label><input id="vl-code" maxlength="40" pattern="[a-z0-9][a-z0-9-]*" required></div>
          <div class="field"><label for="vl-url">Alamat postingan (opsional)</label><input id="vl-url" type="url" maxlength="500" placeholder="https://"></div></div>
          <p class="hint mono" id="vl-preview"></p>
          <button class="btn" type="submit">Buat link</button>
        </form></div>
      <div class="card"><h3>Link yang dibuat</h3><p class="hint">Angkanya mengikuti rentang di atas.</p>${linksHtml(all)}</div>`;
  }

  let codeTouched = false;
  function suggest() {
    const f = document.getElementById('visitform');
    if (!f) return;
    const code = document.getElementById('vl-code');
    if (!codeTouched) {
      const name = slug(document.getElementById('vl-label').value);
      code.value = name ? `${document.getElementById('vl-platform').value}-${name}`.slice(0, 40).replace(/-+$/, '') : '';
    }
    document.getElementById('vl-preview').textContent = code.value ? SITE + code.value : '';
  }
  async function copy(source) {
    try { await navigator.clipboard.writeText(SITE + source); app().toast('Link disalin'); } catch (e) { app().toast(SITE + source); }
  }

  document.addEventListener('input', (ev) => {
    if (!ev.target.closest('#visitform')) return;
    if (ev.target.id === 'vl-code') codeTouched = ev.target.value !== '';
    suggest();
  });
  document.addEventListener('change', (ev) => {
    if (ev.target.matches('[data-act=visit-filter]')) { filter = ev.target.value; app().redraw(); }
  });
  document.addEventListener('submit', async (ev) => {
    if (ev.target.id !== 'visitform') return;
    ev.preventDefault();
    const v = (id) => document.getElementById(id).value.trim();
    const code = v('vl-code');
    try {
      await app().rpc('admin_web_link_create', { p_source: code, p_label: v('vl-label'), p_post_url: v('vl-url') || null });
      codeTouched = false;
      await copy(code);
      app().redraw();
    } catch (e) { app().fail(e); }
  });
  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-act^=visit-]');
    if (!el || el.tagName === 'SELECT') return;
    const act = el.dataset.act, v = el.dataset.v;
    if (act === 'visit-days') { days = +v; filter = ''; app().redraw(); }
    else if (act === 'visit-open') { if (open.has(v)) open.delete(v); else open.add(v); app().redraw(); }
    else if (act === 'visit-copy') copy(v);
    else if (act === 'visit-archived') { showArchived = !showArchived; app().redraw(); }
    else if (act === 'visit-archive') {
      try { await app().rpc('admin_web_link_archive', { p_source: v, p_archived: el.dataset.on === '1' }); app().redraw(); } catch (e) { app().fail(e); }
    }
  });

  window.AdminVisits = { page: () => { codeTouched = false; return page(); } };
})();
