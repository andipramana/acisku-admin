// Artosku Admin: a static page that talks to Supabase with the signed-in admin's own session.
// Nothing here decides who may do what: every call below is answered by a database function that
// checks is_admin() (listed email + second factor). A page that is edited in the browser gets the
// same "forbidden" from the server.
(function () {
  'use strict';
  const cfg = window.ADMIN_CONFIG;
  const sb = window.supabase.createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  });

  // ------------------------------------------------------------------ small helpers
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('id-ID');
  const rp = (n) => 'Rp' + Math.round(Number(n || 0)).toLocaleString('id-ID');
  const usd = (n) => Number(n || 0).toLocaleString('id-ID', { minimumFractionDigits: 3, maximumFractionDigits: 4 });
  const when = (v) => (v ? new Date(v).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const dayLabel = (d) => String(d).slice(8, 10);
  const mask = (e) => { const s = String(e || ''); const i = s.indexOf('@'); return i < 3 ? s : s.slice(0, 2) + '••••' + s.slice(i); };
  let unmask = false;
  const who = (e) => esc(unmask ? e : mask(e));

  async function rpc(fn, args) {
    const { data, error } = await sb.rpc(fn, args || {});
    if (error) throw error;
    return data;
  }
  function toast(msg, isErr) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast' + (isErr ? ' err' : ''); t.style.display = 'block';
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.style.display = 'none'), isErr ? 6000 : 2800);
  }
  const fail = (e) => toast(e && e.message ? e.message : String(e), true);

  function openModal(html) { $('#modalbox').innerHTML = html; $('#modal').classList.add('on'); }
  function closeModal() { $('#modal').classList.remove('on'); }

  // ------------------------------------------------------------------ theme (auto / light / dark)
  const THEMES = ['auto', 'light', 'dark'];
  const THEME_LABEL = { auto: 'Tema: otomatis', light: 'Tema: terang', dark: 'Tema: gelap' };
  function getTheme() { try { return localStorage.getItem('admin-theme') || 'auto'; } catch (e) { return 'auto'; } }
  function applyTheme(t) {
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('admin-theme', t); } catch (e) { /* private window */ }
    $$('[data-act=theme]').forEach((b) => (b.textContent = THEME_LABEL[t]));
  }

  // ------------------------------------------------------------------ gate: login, admin check, second factor
  const gateBox = () => $('#gatebox');
  function showGate(html) { $('#app').style.display = 'none'; $('#gate').classList.add('on'); gateBox().innerHTML = html; }

  function showLogin(msg) {
    showGate(`<div style="font-size:34px">🐔</div><h2>Artosku Admin</h2>
      <p>Khusus pengelola Artosku. Masuk dengan akun Google yang terdaftar sebagai admin, lalu kode dari aplikasi authenticator.</p>
      <button class="gbtn" data-act="login">Masuk dengan Google</button>
      ${msg ? `<div class="err">${esc(msg)}</div>` : ''}
      <p style="font-size:12px;margin:14px 0 0">Akun lain ditolak oleh server, bukan hanya disembunyikan di halaman ini.</p>
      <button class="themebtn" data-act="theme" style="margin-top:10px"></button>`);
    applyTheme(getTheme());
  }
  async function login() {
    const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
    if (error) fail(error);
  }
  async function signOut() { await sb.auth.signOut(); location.href = location.pathname; }
  // A link to one thread (#feedback/<id>, from a notification) is kept through the Google sign-in, which drops the hash.
  const LINK_KEY = 'admin-link';
  function keepLink() { try { if (location.hash.startsWith('#feedback')) sessionStorage.setItem(LINK_KEY, location.hash); } catch (e) { /* private window */ } }
  function restoreLink() {
    try {
      const h = sessionStorage.getItem(LINK_KEY);
      sessionStorage.removeItem(LINK_KEY);
      if (h && !location.hash) history.replaceState(null, '', location.pathname + h);
    } catch (e) { /* private window */ }
  }

  function showNotAdmin(email) {
    showGate(`<div style="font-size:34px">🚫</div><h2>Bukan akun admin</h2>
      <p>${esc(email)} tidak terdaftar sebagai admin Artosku.</p>
      <button class="gbtn" data-act="signout">Keluar</button>`);
  }

  async function showMfa() {
    const { data, error } = await sb.auth.mfa.listFactors();
    if (error) return showLogin(error.message);
    const verified = (data.totp || []).find((f) => f.status === 'verified');
    if (verified) {
      showGate(`<h2>Kode verifikasi</h2><p>Masukkan 6 digit dari aplikasi authenticator.</p>
        <input class="code" id="mfacode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="••••••">
        <button class="btn" style="width:100%;margin-top:12px" data-act="mfa-verify" data-factor="${esc(verified.id)}">Verifikasi</button>
        <div class="err" id="mfaerr"></div><p style="margin-top:14px"><a href="#" data-act="signout">Keluar</a></p>`);
      $('#mfacode').focus();
      return;
    }
    // first time: a clean enrolment (an old, never-finished factor is removed first)
    for (const f of (data.all || []).filter((x) => x.status === 'unverified')) await sb.auth.mfa.unenroll({ factorId: f.id });
    const enr = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Artosku Admin ' + Date.now() });
    if (enr.error) return showLogin('Tidak bisa menyiapkan verifikasi dua langkah: ' + enr.error.message);
    const t = enr.data.totp;
    showGate(`<h2>Pasang verifikasi dua langkah</h2>
      <p>Pindai kode ini dengan aplikasi authenticator (Google Authenticator, Authy, 1Password), lalu masukkan 6 digitnya.</p>
      <img class="qr" alt="QR" src="${esc(t.qr_code)}">
      <p class="mono" style="word-break:break-all">${esc(t.secret)}</p>
      <input class="code" id="mfacode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="••••••">
      <button class="btn" style="width:100%;margin-top:12px" data-act="mfa-verify" data-factor="${esc(enr.data.id)}">Aktifkan</button>
      <div class="err" id="mfaerr"></div><p style="margin-top:14px"><a href="#" data-act="signout">Keluar</a></p>`);
  }
  async function mfaVerify(factorId) {
    const code = ($('#mfacode').value || '').replace(/\D/g, '');
    if (code.length !== 6) { $('#mfaerr').textContent = 'Kode terdiri dari 6 digit.'; return; }
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) { $('#mfaerr').textContent = 'Kode salah atau kedaluwarsa. Coba lagi.'; return; }
    boot();
  }

  async function boot() {
    try {
      const { data } = await sb.auth.getSession();
      if (history.replaceState && location.search) history.replaceState(null, '', location.pathname + location.hash);
      if (!data.session) { keepLink(); return showLogin(); }
      const status = await rpc('admin_status');
      if (status === 'not_admin') return showNotAdmin(data.session.user.email);
      if (status === 'needs_mfa') return showMfa();
      restoreLink();
      startApp(data.session);
    } catch (e) { showLogin(e.message || String(e)); }
  }

  // ------------------------------------------------------------------ app shell and routing
  const PAGES = [
    ['ringkasan', '📊', 'Ringkasan', pgRingkasan],
    ['pengumuman', '📢', 'Pengumuman', pgPengumuman],
    ['pengguna', '👤', 'Pengguna', pgPengguna],
    ['pengunjung', '🧭', 'Sumber Pengunjung', () => window.AdminVisits.page()],
    ['feedback', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.2L4 17.2V4h16v12zm-9-4h2v2h-2zm0-6h2v4h-2z"/></svg>', 'Kritik & Saran', pgFeedback],
    ['biaya', '💸', 'Biaya AI', pgBiaya],
    ['pemakaian', '🧾', 'Pemakaian AI', pgPemakaian],
    ['analisis', '🧠', 'Analisis AI', pgAnalisis],
    ['keuangan', '💰', 'Keuangan', pgKeuangan],
    ['pendapatan', '📈', 'Pendapatan', pgPendapatan],
    ['langganan', '⭐', 'Langganan', pgLangganan],
    ['kuota', '⏱️', 'Kuota AI', pgKuota],
    ['promo', '🎁', 'Promo', pgPromo],
    ['claude', '🤖', 'Akses Claude', pgClaude],
    ['sinkron', '🛡️', 'Pengaman sinkron', pgSinkron],
    ['rilis', '🚀', 'Rilis & pengaturan', pgRilis],
  ];
  let session = null;
  function startApp(s) {
    session = s;
    $('#gate').classList.remove('on'); $('#app').style.display = '';
    $('#me').textContent = s.user.email; $('#projref').textContent = new URL(cfg.url).hostname.split('.')[0];
    const links = PAGES.map(([k, i, t]) => `<a href="#${k}" data-k="${k}"><span class="i">${i}</span>${t}${k === 'feedback' ? '<b class="nbadge" data-badge="feedback" hidden></b>' : ''}</a>`).join('');
    $('#nav1').innerHTML = links; $('#nav2').innerHTML = links;
    applyTheme(getTheme());
    route();
  }
  let routeSeq = 0;
  let rendering = false; // true while a page builds its HTML
  let keepY = null; // set by redraw(): where to scroll back to
  async function route() {
    if (!session) return;
    const k = (location.hash || '#ringkasan').slice(1).split('/')[0]; // a page may carry an id after a slash
    const page = PAGES.find((p) => p[0] === k) || PAGES[0];
    $$('.nav a').forEach((a) => a.classList.toggle('on', a.dataset.k === page[0]));
    const seq = ++routeSeq;
    const y = keepY; keepY = null;
    stopPlay(); afterRender = null; rendering = true;
    window.AdminFeedback.count();
    $('#main').innerHTML = '<div class="loading">Memuat…</div>';
    try {
      const html = await page[3]();
      if (seq !== routeSeq) return;
      rendering = false;
      $('#main').innerHTML = `<section class="page on">${html}</section>`;
      if (afterRender) { const f = afterRender; afterRender = null; f(); }
      if (y != null) window.scrollTo(0, y);
    } catch (e) {
      if (seq !== routeSeq) return;
      rendering = false;
      $('#main').innerHTML = `<div class="card"><h3>Gagal memuat</h3><p class="hint">${esc(e.message || e)}</p><button class="btn sec" data-act="reload">Coba lagi</button></div>`;
    }
  }
  // redraw the same page without losing the place (chart controls that sit far down a long page)
  function redraw() { keepY = window.scrollY; route(); }
  // run once the HTML being built is in the document (or right away when the page is already there)
  function after(f) {
    if (!rendering) { setTimeout(f, 0); return; }
    const before = afterRender;
    afterRender = before ? () => { before(); f(); } : f;
  }
  addEventListener('hashchange', () => { if (!(session && window.AdminFeedback.moved())) route(); });

  // ------------------------------------------------------------------ shared pieces
  // lists (js/list.js)
  const lists = () => window.AdminList;
  const unmaskTool = () => `<button class="btn sm sec" data-act="unmask">${unmask ? 'Sembunyikan email' : 'Tampilkan email'}</button>`;
  const monoWho = (e) => `<span class="mono">${who(e)}</span>`;
  const sub = (t) => `<br><span class="hint">${t}</span>`;
  const listCard = (title, note, list, style) => `<div class="card"${style ? ` style="${style}"` : ''}><h3>${title}</h3>${note ? `<p class="hint">${note}</p>` : ''}${list}</div>`;
  const dayText = (v) => (v ? new Date(v).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' }) : '-');
  const signedRp = (v) => `${Number(v) < 0 ? '−' : ''}${rp(Math.abs(v))}`;
  const tierName = (t) => t[0].toUpperCase() + t.slice(1);
  const tierOptions = (col) => ['free', 'pro', 'max'].map((t) => [t, tierName(t), [['eq', col, t]]]);

  // A chart: every bar has its number, and tapping a bar shows that day in full underneath.
  const charts = {};
  const longDay = (d) => new Date(d + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' });
  function chart(id, items, fmt, detail, opt) {
    opt = opt || {};
    charts[id] = { items, detail };
    const n = items.length, max = Math.max(1, ...items.map((i) => i.v));
    const axisEvery = Math.max(1, Math.ceil(n / 12));
    const showVal = (it, i) => (n <= 16 ? true : it.v === max) && it.v > 0 || (n <= 16 && it.v === 0);
    const axis = items.map((it, i) => `<span>${(n - 1 - i) % axisEvery === 0 ? esc(it.lab) : ''}</span>`).join('');
    const last = opt.sel == null ? n - 1 : opt.sel;
    let body;
    if (opt.type === 'line') {
      const x = (i) => (n === 1 ? 50 : ((i + 0.5) / n) * 100);
      const y = (v) => 100 - (v / max) * 100;
      const pts = items.map((it, i) => `${x(i).toFixed(2)},${y(it.v).toFixed(2)}`).join(' ');
      const dots = items.map((it, i) => `<button type="button" class="bar dot${i === last ? ' sel' : ''}" data-i="${i}" style="left:${x(i)}%;bottom:${(it.v / max) * 100}%" aria-label="${esc(it.aria || it.lab)}: ${esc(fmt(it.v))}"><b>${showVal(it, i) ? esc(fmt(it.v)) : ''}</b></button>`).join('');
      body = `<div class="linebox"><svg class="lsvg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="var(--barnow)" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg>${dots}</div>`;
    } else {
      body = `<div class="bars">${items.map((it, i) => `<button type="button" class="bar${i === n - 1 && !opt.noNow ? ' now' : ''}${i === last ? ' sel' : ''}" data-i="${i}" style="height:${Math.max(4, (it.v / max) * 100)}%" aria-label="${esc(it.aria || it.lab)}: ${esc(fmt(it.v))}"><b>${showVal(it, i) ? esc(fmt(it.v)) : ''}</b></button>`).join('')}</div>`;
    }
    return `<div class="chartbox" data-chart="${id}">${body}<div class="axis">${axis}</div><div class="cdetail">${detail(items, last)}</div></div>`;
  }
  function pickBar(bar) {
    const box = bar.closest('.chartbox'), c = charts[box.dataset.chart];
    if (!c) return;
    box.querySelectorAll('.bar').forEach((b) => b.classList.toggle('sel', b === bar));
    box.querySelector('.cdetail').innerHTML = c.detail(c.items, +bar.dataset.i);
  }
  const deltaText = (items, i, unit) => {
    if (i === 0) return '';
    const d = items[i].v - items[i - 1].v;
    return ` · ${d >= 0 ? '+' : '−'}${unit(Math.abs(d))} dari hari sebelumnya`;
  };
  const ctl = (label, inner) => `<div class="ctl-row"><span class="cl">${label}</span>${inner}</div>`;
  const seg = (buttons) => `<div class="seg">${buttons}</div>`;
  const chip = (cls, t) => `<span class="chip ${cls}">${esc(t)}</span>`;
  const tierChip = (t) => (t === 'max' ? chip('bl', 'Max') : t === 'pro' ? chip('gr', 'Pro') : chip('mu', 'Free'));

  // ------------------------------------------------------------------ Ringkasan
  let sumDays = 14;
  async function pgRingkasan() {
    const [o, su, co, pf, sets] = await Promise.all([rpc('admin_overview'), rpc('admin_signups_per_day', { p_days: sumDays }), rpc('admin_ai_cost_per_day', { p_days: sumDays }), rpc('admin_profit_estimate', { p_days: 30 }), rpc('admin_get_settings')]);
    const ot30 = await rpc('admin_one_time_summary', { p_from: new Date(Date.now() - 30 * 86400e3).toISOString() });
    const dbo = await rpc('admin_db_overview').catch(() => null);
    const y = Number(o.ai_cost_idr_yesterday || 0), t = Number(o.ai_cost_idr_today || 0);
    const delta = y > 0 ? Math.round(((t - y) / y) * 100) : null;
    const rel = o.release || {};
    const rangeChips = [14, 30, 90].map((d) => `<button data-act="sum-days" data-v="${d}" class="${sumDays === d ? 'on' : ''}">${d} hari</button>`).join('');
    const setv = Object.fromEntries((sets || []).map((x) => [x.key, Number(x.value)]));
    const lineN = (plan, kind) => ((pf.lines || []).find((l) => l.plan === plan && l.kind === kind) || { n: 0 }).n;
    const calcRows = [];
    for (const plan of ['max', 'pro']) {
      const P = plan === 'max' ? 'Max' : 'Pro';
      for (const [kind, key, label] of [['bulan pertama', 'intro_', 'harga diskon (pelanggan baru)'], ['bulanan', 'price_', 'harga normal (perpanjangan)']]) {
        const n = Number(lineN(plan, kind)), unit = setv[key + plan] || 0;
        calcRows.push(`<tr><td>${P} · ${label}</td><td class="n">${rp(unit)} × ${num(n)} = <b>${rp(unit * n)}</b></td></tr>`);
      }
      const yn = Number(lineN(plan, 'tahunan'));
      if (yn) calcRows.push(`<tr><td>${P} · tahunan</td><td class="n">${rp(setv['yearly_' + plan] || 0)} × ${num(yn)} = <b>${rp((setv['yearly_' + plan] || 0) * yn)}</b></td></tr>`);
    }
    const lines = calcRows.join('');
    const profitCard = `<div class="card" style="margin-bottom:14px"><h3>Estimasi keuntungan ${pf.days} hari terakhir</h3>
      <p class="hint">Perkiraan pendapatan langganan dikurangi potongan Google dan biaya AI. Bukan laporan keuangan.</p>
      <div class="grid g2"><div><div class="kpi"><div class="v ${Number(pf.profit) + Number(ot30.net) < 0 ? 'down' : 'up'}">${Number(pf.profit) + Number(ot30.net) < 0 ? '−' : ''}${rp(Math.abs(Number(pf.profit) + Number(ot30.net)))}</div><div class="l">Estimasi keuntungan</div></div>
        <p class="hint" style="margin-top:10px;line-height:1.5">Rumusnya harga × jumlah pembayaran. Pembayaran pertama pelanggan baru memakai harga diskon. Donasi Traktir Matcha ikut kalau sudah kamu catat di Keuangan; belum termasuk pajak, dan pengembalian dana. Langganan hadiah tidak punya pendapatan. Harga dan potongan bisa diubah di <a href="#rilis">Rilis dan pengaturan</a>. Ringkasan sepanjang waktu ada di <a href="#keuangan">Keuangan</a>.</p></div>
        <div class="tablewrap"><table>${lines}
          <tr><td>Langganan</td><td class="n">${rp(pf.gross)}</td></tr>
          <tr><td>Produk sekali beli (${num(ot30.n)}, yang dicatat di <a href="#keuangan">Keuangan</a>)</td><td class="n">${rp(ot30.gross)}</td></tr>
          <tr><td><b>Pendapatan kotor</b></td><td class="n"><b>${rp(Number(pf.gross) + Number(ot30.gross))}</b></td></tr>
          <tr><td>− Potongan Google ${num(pf.fee_percent)}%</td><td class="n">${rp(Number(pf.fee) + Number(ot30.fee))}</td></tr>
          <tr><td><b>Pendapatan bersih</b></td><td class="n"><b>${rp(Number(pf.net) + Number(ot30.net))}</b></td></tr>
          <tr><td>− Biaya AI (${num(pf.ai_calls)} permintaan)</td><td class="n">${rp(pf.ai_cost)}</td></tr>
          ${Number(pf.gift_accounts) ? `<tr><td class="hint">${chip('am', 'Gratis')} ${num(pf.gift_accounts)} akun hadiah: pendapatan Rp0, biaya AI-nya (${rp(pf.gift_ai_cost)}) tetap ikut dihitung di atas</td><td></td></tr>` : ''}</table></div></div></div>`;
    const mb = (v) => (Number(v || 0) / 1048576).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' MB';
    const dbCard = dbo ? `<div class="card" style="margin-bottom:14px"><h3>Database ${dbo.warn ? chip('red', 'melewati batas') : chip('gr', 'aman')}</h3>
      <div class="grid g2"><div><div class="kpi"><div class="v ${dbo.warn ? 'down' : ''}">${mb(dbo.total_bytes)}</div><div class="l">Ukuran total (peringatan di ${mb(dbo.warn_bytes)})</div></div>
        <p class="hint" style="margin-top:10px;line-height:1.5">Paket Free membatasi database 500 MB. Batas peringatan bisa diubah di <a href="#rilis">Rilis dan pengaturan</a> (db_size_warn_mb, dalam MB).</p></div>
        <div class="tablewrap"><table><tr><th>5 tabel terbesar</th><th class="n">Total</th><th class="n">Tabel + isi besar</th><th class="n">Indeks</th></tr>${(dbo.tables || []).map((t) => `<tr><td>${esc(t.name)}<br><span class="hint">sekitar ${num(t.rows)} baris</span></td><td class="n"><b>${mb(t.total_bytes)}</b></td><td class="n">${mb(Number(t.table_bytes) + Number(t.toast_bytes))}</td><td class="n">${mb(t.index_bytes)}</td></tr>`).join('')}</table></div></div></div>` : '';
    return `<h1>Ringkasan</h1><p class="sub">Angka utama. Hari dihitung WIB. Biaya AI menghitung semua akun, termasuk akun uji dan sistem.</p>
      ${profitCard}
      ${dbCard}
      <div class="grid g4" style="margin-bottom:14px">
        <div class="card kpi"><div class="v">${num(o.signups_total)}</div><div class="l">Pendaftar total</div><div class="d up">+${num(o.signups_today)} hari ini</div></div>
        <div class="card kpi"><div class="v">${num(Number(o.pro) + Number(o.max))}</div><div class="l">Pro / Max aktif</div><div class="d">${num(o.pro)} Pro · ${num(o.max)} Max</div></div>
        <div class="card kpi"><div class="v">${rp(t)}</div><div class="l">Biaya AI hari ini</div><div class="d ${delta != null && delta > 0 ? 'down' : 'up'}">${delta == null ? '—' : (delta > 0 ? '+' : '') + delta + '% dari kemarin'}</div></div>
        <div class="card kpi"><div class="v">${num(o.ai_calls_today)}</div><div class="l">Panggilan AI hari ini</div><div class="d">cache ${o.cache_ratio_today == null ? '—' : Math.round(o.cache_ratio_today * 100) + '%'}</div></div>
      </div>
      <div class="ctl">${ctl('Grafik', seg(rangeChips))}</div>
      <div class="grid g2">
        <div class="card"><h3>Pendaftar per hari</h3><p class="hint">Ketuk batang untuk rinciannya</p>${chart('su', su.map((r) => ({ d: String(r.day).slice(0, 10), lab: dayLabel(r.day), aria: longDay(String(r.day).slice(0, 10)), v: Number(r.n) })), (v) => num(v), (it, i) => `<b>${esc(longDay(it[i].d))}</b>: ${num(it[i].v)} pendaftar${deltaText(it, i, num)}`)}</div>
        <div class="card"><h3>Biaya AI per hari</h3><p class="hint">Ketuk batang untuk rinciannya</p>${chart('co', co.map((r) => ({ d: String(r.day).slice(0, 10), lab: dayLabel(r.day), aria: longDay(String(r.day).slice(0, 10)), v: Number(r.cost_idr), req: Number(r.requests) })), (v) => (v >= 1000 ? (v / 1000).toFixed(1) + 'rb' : String(Math.round(v))), (it, i) => `<b>${esc(longDay(it[i].d))}</b>: ${rp(it[i].v)} · ${num(it[i].req)} permintaan${deltaText(it, i, rp)}`)}</div>
      </div>
      <div class="card" style="margin-top:14px"><h3>Yang sedang aktif</h3><div class="tablewrap"><table>
        <tr><td>Pengumuman berlangsung</td><td>${Number(o.announcements_active) ? chip('red', o.announcements_active + ' aktif') : chip('gr', 'tidak ada')}</td><td class="n"><a href="#pengumuman">Buka</a></td></tr>
        <tr><td>Versi terbaru / minimum</td><td>${chip('gr', (rel.latest_version || '?') + (rel.latest_build ? '+' + rel.latest_build : '') + ' / ' + (rel.minimum_required_version || '?'))}</td><td class="n"><a href="#rilis">Buka</a></td></tr>
        <tr><td>Fitur menyala</td><td>${(o.flags_on || []).map((f) => chip('mu', f)).join(' ')}</td><td class="n"><a href="#rilis">Buka</a></td></tr></table></div></div>`;
  }


  // ------------------------------------------------------------------ Pendaftar

  // ---- "Putar": the whole sign-up story as a growing line (slow at first, faster and faster)
  let afterRender = null;
  const play = { days: [], add: [], cum: [], raf: 0, running: false, u: 0, last: 0, speed: 'normal', fmt: 'vertical', recording: false };
  const PLAY_MS = { santai: 45000, normal: 28000, cepat: 14000 };
  const PL = { x0: 96, x1: 972, y0: 36, y1: 362 };
  function stopPlay() { cancelAnimationFrame(play.raf); play.running = false; }
  const niceMax = (v) => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1)))); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };

  function playCard() {
    const sp = [['santai', 'Santai'], ['normal', 'Normal'], ['cepat', 'Cepat']].map(([v, t]) => `<button data-act="pl-speed" data-v="${v}" class="${play.speed === v ? 'on' : ''}">${t}</button>`).join('');
    const fm = [['vertical', 'Vertikal'], ['wide', 'Lebar']].map(([v, t]) => `<button data-act="pl-fmt" data-v="${v}" class="${play.fmt === v ? 'on' : ''}">${t}</button>`).join('');
    return `<div class="card" style="margin-bottom:14px"><h3>Perjalanan pendaftar</h3>
      <p class="hint">Dari pendaftar pertama sampai hari ini. Garis total pendaftar tumbuh hari demi hari: pelan di awal, makin cepat.</p>
      <div class="play-head"><div><div class="pl-date" id="pl-date">—</div><div class="hint" id="pl-day"></div></div>
        <div class="pl-box"><div class="pl-total" id="pl-total">0</div><div class="hint">total pendaftar</div></div>
        <div class="pl-box"><div class="pl-add" id="pl-add">+0</div><div class="hint">hari ini</div></div></div>
      <svg id="pl-svg" class="plsvg" viewBox="0 0 1000 420" role="img" aria-label="Pertumbuhan total pendaftar"></svg>
      <div class="ctl" style="margin:10px 0 8px">${ctl('Putar', seg('<button class="on" id="pl-btn" data-act="pl-toggle">▶ Putar</button><button data-act="pl-replay">↺ Ulang</button>'))}${ctl('Kecepatan', seg(sp))}${ctl('Video', seg(fm) + '<button class="btn sm" id="pl-save" data-act="pl-save" style="margin-left:6px;white-space:nowrap">⬇ Simpan video</button>')}</div><div class="hint" id="pl-rec" style="min-height:16px;margin:-2px 0 6px"></div>
      <input type="range" id="pl-slider" min="0" max="0" step="0.01" value="0" style="width:100%" aria-label="Geser hari"></div>`;
  }
  function renderPlay(f) {
    const N = play.days.length;
    if (!N) return;
    f = Math.max(0, Math.min(N - 1, f));
    const i = Math.floor(f), fr = f - i, j = Math.min(i + 1, N - 1);
    const total = play.cum[i] + (play.cum[j] - play.cum[i]) * fr;
    const ymax = niceMax(Math.max(4, total * 1.08));
    const X = (k) => PL.x0 + (PL.x1 - PL.x0) * (N === 1 ? 0 : k / (N - 1));
    const Y = (v) => PL.y1 - (PL.y1 - PL.y0) * (v / ymax);
    const pts = [];
    for (let k = 0; k <= i; k++) pts.push(`${X(k).toFixed(1)},${Y(play.cum[k]).toFixed(1)}`);
    pts.push(`${X(f).toFixed(1)},${Y(total).toFixed(1)}`);
    const hx = X(f), hy = Y(total);
    const grid = [0, 0.25, 0.5, 0.75, 1].map((q) => `<line x1="${PL.x0}" x2="${PL.x1}" y1="${Y(ymax * q).toFixed(1)}" y2="${Y(ymax * q).toFixed(1)}" stroke="var(--line)" stroke-width="1"/><text x="${PL.x0 - 12}" y="${(Y(ymax * q) + 8).toFixed(1)}" text-anchor="end" font-size="24" fill="var(--muted)">${num(Math.round(ymax * q))}</text>`).join('');
    const fmtD = (d) => new Date(d + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
    const labelRight = hx > PL.x1 - 130;
    const svg = $('#pl-svg');
    if (!svg) return;
    svg.innerHTML = `${grid}<polygon points="${X(0).toFixed(1)},${PL.y1} ${pts.join(' ')} ${hx.toFixed(1)},${PL.y1}" fill="var(--barnow)" opacity=".13"/>
      <polyline points="${pts.join(' ')}" fill="none" stroke="var(--barnow)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="11" fill="var(--barnow)" stroke="var(--card)" stroke-width="4"/>
      <text x="${(labelRight ? hx - 18 : hx + 18).toFixed(1)}" y="${Math.max(PL.y0 + 10, hy - 14).toFixed(1)}" text-anchor="${labelRight ? 'end' : 'start'}" font-size="34" font-weight="800" fill="var(--ink)">${num(Math.round(total))}</text>
      <text x="${PL.x0}" y="408" font-size="24" fill="var(--muted)">${fmtD(play.days[0])}</text><text x="${PL.x1}" y="408" text-anchor="end" font-size="24" fill="var(--muted)">${fmtD(play.days[N - 1])}</text>`;
    const d = play.days[i];
    $('#pl-date').textContent = new Date(d + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('#pl-day').textContent = `Hari ke-${i + 1} dari ${N}`;
    $('#pl-total').textContent = num(Math.round(total));
    $('#pl-add').textContent = '+' + num(play.add[i]);
    $('#pl-slider').value = String(f);
  }
  function initPlay(series) {
    stopPlay();
    play.days = series.map((r) => String(r.label));
    play.add = series.map((r) => Number(r.n));
    let c = 0; play.cum = play.add.map((v) => (c += v));
    const sl = $('#pl-slider');
    if (!sl) return;
    sl.max = String(Math.max(0, play.days.length - 1));
    play.u = 1;
    renderPlay(play.days.length - 1);
  }
  function setPlayBtn() { const b = $('#pl-btn'); if (b) b.textContent = play.running ? '⏸ Jeda' : (play.u >= 1 ? '▶ Putar lagi' : '▶ Lanjut'); }
  function playFrame(now) {
    if (!play.running) return;
    const total = PLAY_MS[play.speed];
    play.u = Math.min(1, play.u + (now - play.last) / total);
    play.last = now;
    // u squared: the first days take their time, the last ones fly past
    renderPlay((play.days.length - 1) * play.u * play.u);
    if (play.u >= 1) { play.running = false; setPlayBtn(); return; }
    play.raf = requestAnimationFrame(playFrame);
  }
  function playToggle() {
    if (play.running) { stopPlay(); setPlayBtn(); return; }
    if (play.u >= 1) play.u = 0;
    play.running = true; play.last = performance.now(); setPlayBtn();
    play.raf = requestAnimationFrame(playFrame);
  }

  // ---- save the same animation as a video (drawn on a canvas and recorded in the browser)
  function drawPlayCanvas(ctx, W, H, f) {
    const N = play.days.length;
    f = Math.max(0, Math.min(N - 1, f));
    const i = Math.floor(f), fr = f - i, j = Math.min(i + 1, N - 1);
    const total = play.cum[i] + (play.cum[j] - play.cum[i]) * fr;
    const tall = H > W;
    const U = tall ? W : H * 1.25; // one unit that sizes the text in both layouts
    const pad = Math.round(U * 0.07);
    const FONT = '"Plus Jakarta Sans", system-ui, sans-serif';
    const font = (w, k) => `${w} ${Math.round(U * k)}px ${FONT}`;
    ctx.fillStyle = '#F4F7F2'; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.fillStyle = '#538248'; ctx.font = font(800, 0.034);
    ctx.fillText('Artosku · Pendaftar', pad, pad + U * 0.03);
    const d = play.days[i];
    const dateTxt = new Date(d + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    ctx.fillStyle = '#1b2a1a'; ctx.font = font(800, tall ? 0.056 : 0.037);
    ctx.fillText(dateTxt, pad, pad + U * (tall ? 0.15 : 0.13));
    ctx.fillStyle = '#6b7a69'; ctx.font = font(600, 0.026);
    ctx.fillText(`Hari ke-${i + 1} dari ${N}`, pad, pad + U * (tall ? 0.2 : 0.18));
    const bigY = pad + U * (tall ? 0.38 : 0.37);
    ctx.fillStyle = '#1b2a1a'; ctx.font = font(800, tall ? 0.19 : 0.15);
    const totTxt = num(Math.round(total));
    ctx.fillText(totTxt, pad, bigY);
    ctx.fillStyle = '#538248'; ctx.font = font(800, tall ? 0.07 : 0.05);
    if (tall) {
      const tw = (ctx.font = font(800, 0.19), ctx.measureText(totTxt).width);
      ctx.font = font(800, 0.07);
      ctx.fillText('+' + num(play.add[i]) + ' hari ini', pad + tw + U * 0.03, bigY);
    } else {
      ctx.fillText('+' + num(play.add[i]) + ' hari ini', pad, bigY + U * 0.085);
    }
    ctx.fillStyle = '#6b7a69'; ctx.font = font(600, 0.026);
    ctx.fillText('total pendaftar', pad, bigY + U * (tall ? 0.045 : (0.085 + 0.045)));
    // the chart: under the numbers on a tall video, to the right of them on a wide one
    const cx0 = tall ? pad + U * 0.075 : W * 0.5, cx1 = W - pad;
    const cy0 = tall ? bigY + U * 0.1 : pad + U * 0.05, cy1 = H - pad - U * 0.05;
    const ymax = niceMax(Math.max(4, total * 1.08));
    const X = (k) => cx0 + (cx1 - cx0) * (N === 1 ? 0 : k / (N - 1));
    const Y = (v) => cy1 - (cy1 - cy0) * (v / ymax);
    ctx.font = font(600, 0.022); ctx.textAlign = 'right';
    for (const q of [0, 0.25, 0.5, 0.75, 1]) {
      const y = Y(ymax * q);
      ctx.strokeStyle = '#dfe6dc'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx0, y); ctx.lineTo(cx1, y); ctx.stroke();
      ctx.fillStyle = '#6b7a69'; ctx.fillText(num(Math.round(ymax * q)), cx0 - U * 0.012, y + U * 0.008);
    }
    const hx = X(f), hy = Y(total);
    ctx.beginPath(); ctx.moveTo(X(0), cy1);
    for (let k = 0; k <= i; k++) ctx.lineTo(X(k), Y(play.cum[k]));
    ctx.lineTo(hx, hy); ctx.lineTo(hx, cy1); ctx.closePath();
    ctx.fillStyle = 'rgba(83,130,72,0.14)'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(X(0), Y(play.cum[0]));
    for (let k = 1; k <= i; k++) ctx.lineTo(X(k), Y(play.cum[k]));
    ctx.lineTo(hx, hy);
    ctx.strokeStyle = '#538248'; ctx.lineWidth = Math.max(5, U * 0.006); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
    ctx.beginPath(); ctx.arc(hx, hy, U * 0.011, 0, Math.PI * 2); ctx.fillStyle = '#538248'; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = '#F4F7F2'; ctx.stroke();
    const fmtD = (x) => new Date(x + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
    ctx.fillStyle = '#6b7a69'; ctx.font = font(600, 0.022);
    ctx.textAlign = 'left'; ctx.fillText(fmtD(play.days[0]), cx0, cy1 + U * 0.04);
    ctx.textAlign = 'right'; ctx.fillText(fmtD(play.days[N - 1]), cx1, cy1 + U * 0.04);
  }

  async function playSaveVideo() {
    if (play.recording) return;
    if (!play.days.length) return;
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return fail('Browser ini belum bisa merekam video. Coba Chrome atau Safari terbaru.');
    const mime = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) return fail('Browser ini tidak punya format video yang didukung.');
    const W = play.fmt === 'wide' ? 1280 : 1080, H = play.fmt === 'wide' ? 720 : 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    stopPlay(); setPlayBtn();
    const btn = $('#pl-save'), note = $('#pl-rec');
    play.recording = true; if (btn) btn.disabled = true;
    try {
      try { await document.fonts.load('800 40px "Plus Jakarta Sans"'); await document.fonts.load('600 20px "Plus Jakarta Sans"'); } catch (e) { /* the system font is used */ }
      const stream = canvas.captureStream(30);
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      const done = new Promise((res) => { rec.onstop = res; });
      const N = play.days.length, total = PLAY_MS[play.speed], hold = 2200;
      drawPlayCanvas(ctx, W, H, 0);
      rec.start();
      const t0 = performance.now();
      await new Promise((resolve) => {
        const tick = (now) => {
          const el = now - t0;
          const u = Math.min(1, el / total);
          drawPlayCanvas(ctx, W, H, (N - 1) * u * u);
          if (note) note.textContent = `Merekam video… ${Math.round(Math.min(1, el / (total + hold)) * 100)}%. Biarkan tab ini terbuka.`;
          if (el >= total + hold) return resolve();
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      rec.stop();
      await done;
      const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type: mime.split(';')[0] });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `pendaftar-artosku-${play.fmt}.${ext}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 8000);
      if (note) note.textContent = `Video tersimpan (${ext.toUpperCase()}, ${Math.round(blob.size / 1024 / 1024 * 10) / 10} MB).`;
      toast('Video tersimpan.');
    } catch (e) { fail(e); if (note) note.textContent = ''; } finally { play.recording = false; if (btn) btn.disabled = false; }
  }

  function playReplay() { stopPlay(); play.u = 0; renderPlay(0); playToggle(); }

  const SG_KEY = 'admin-signup-prefs';
  const SG_DEFAULT = {
    series: { type: 'bar', range: '14', day: '' },
    weekday: { type: 'bar', range: 'all', metric: 'total' },
    hour: { type: 'bar', range: 'all', metric: 'total', dow: '' },
  };
  let sg = (() => {
    try { const v = JSON.parse(localStorage.getItem(SG_KEY) || 'null'); if (v && v.series && v.weekday && v.hour) return v; } catch (e) { /* none saved */ }
    return JSON.parse(JSON.stringify(SG_DEFAULT));
  })();
  const sgSave = () => { try { localStorage.setItem(SG_KEY, JSON.stringify(sg)); localStorage.setItem(AI_KEY, JSON.stringify(aip)); } catch (e) { /* private window */ } };
  const prefOf = (c) => (String(c).startsWith('ai-') ? aip[String(c).slice(3)] : sg[c]);
  const todayWib = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
  const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const rangeFrom = (r) => (r === 'all' ? null : addDays(todayWib(), -(Number(r) - 1)));
  const DOW_SHORT = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  const DOW_LONG = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
  const avgFmt = (v) => Number(v).toLocaleString('id-ID', { maximumFractionDigits: 1 });

  function sgControls(c, prefs, ranges, opts) {
    const chips = (act, cur, list) => list.map(([v, t]) => `<button data-act="${act}" data-c="${c}" data-v="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${t}</button>`).join('');
    return `<div class="ctl">${ctl('Tampilan', seg(chips('sg-type', prefs.type, [['bar', 'Batang'], ['line', 'Garis']])))}${ctl('Rentang', seg(chips('sg-range', prefs.range, ranges)))}${opts && opts.metric ? ctl('Nilai', seg(chips('sg-metric', prefs.metric, [['total', 'Jumlah'], ['avg', 'Rata-rata/hari']]))) : ''}</div>`;
  }

  async function pgPendaftar() {
    const today = todayWib();
    const oneDay = sg.series.range === 'day';
    const day = sg.series.day || today;
    const sFrom = oneDay ? day : rangeFrom(sg.series.range);
    const [ser, wd, hr, allSer] = await Promise.all([
      rpc('admin_signups_series', { p_from: sFrom, p_to: oneDay ? day : null, p_bucket: oneDay ? 'hour' : 'day' }),
      rpc('admin_signups_by_weekday', { p_from: rangeFrom(sg.weekday.range), p_to: null }),
      rpc('admin_signups_by_hour', { p_from: rangeFrom(sg.hour.range), p_to: null, p_dow: sg.hour.dow ? Number(sg.hour.dow) : null }),
      rpc('admin_signups_series', { p_from: null, p_to: null, p_bucket: 'day' }),
    ]);
    after(() => initPlay(allSer));

    // 1. per day, or per hour of one day
    const sItems = ser.map((r) => oneDay
      ? { lab: r.label, aria: 'Jam ' + r.label, v: Number(r.n), hour: r.label }
      : { lab: dayLabel(r.label), aria: longDay(r.label), v: Number(r.n), d: r.label });
    const sTotal = sItems.reduce((a, i) => a + i.v, 0);
    const sDetail = (it, i) => oneDay
      ? `<b>Jam ${esc(it[i].hour)}.00–${esc(it[i].hour)}.59</b>: ${num(it[i].v)} pendaftar${i > 0 ? ' · ' + (it[i].v - it[i - 1].v >= 0 ? '+' : '−') + num(Math.abs(it[i].v - it[i - 1].v)) + ' dari jam sebelumnya' : ''}`
      : `<b>${esc(longDay(it[i].d))}</b>: ${num(it[i].v)} pendaftar${deltaText(it, i, num)}`;
    const sRanges = [['day', 'Per jam'], ['7', '7 hari'], ['14', '14 hari'], ['30', '30 hari'], ['all', 'Semua']];
    const dayPicker = oneDay ? `<div class="ctl"><div class="ctl-row"><span class="cl">Tanggal</span><input type="date" data-act="sg-day" data-c="series" value="${esc(day)}" max="${esc(today)}"></div></div>` : '';
    const sPeak = sItems.reduce((m, i) => (i.v > m.v ? i : m), sItems[0] || { v: 0, lab: '' });

    // 2. by weekday
    const wMetric = sg.weekday.metric;
    const wItems = wd.map((r) => ({ lab: DOW_SHORT[r.dow - 1], aria: DOW_LONG[r.dow - 1], v: wMetric === 'avg' ? (r.days ? Number(r.n) / r.days : 0) : Number(r.n), n: Number(r.n), days: r.days, name: DOW_LONG[r.dow - 1] }));
    const wTop = wItems.reduce((m, i) => (i.v > m.v ? i : m), wItems[0]);
    const wDetail = (it, i) => `<b>${esc(it[i].name)}</b>: ${num(it[i].n)} pendaftar dari ${num(it[i].days)} hari ${esc(it[i].name)} · rata-rata ${avgFmt(it[i].days ? it[i].n / it[i].days : 0)} per hari`;

    // 3. by hour
    const hMetric = sg.hour.metric;
    const hItems = hr.map((r) => ({ lab: String(r.hour).padStart(2, '0'), aria: 'Jam ' + String(r.hour).padStart(2, '0'), v: hMetric === 'avg' ? (r.days ? Number(r.n) / r.days : 0) : Number(r.n), n: Number(r.n), days: r.days, hour: String(r.hour).padStart(2, '0') }));
    const hTop = hItems.reduce((m, i) => (i.v > m.v ? i : m), hItems[0]);
    const hDetail = (it, i) => `<b>Jam ${esc(it[i].hour)}.00–${esc(it[i].hour)}.59</b>: ${num(it[i].n)} pendaftar${it[i].days ? ` dari ${num(it[i].days)} hari · rata-rata ${avgFmt(it[i].n / it[i].days)} per hari` : ''}`;
    const hRanges = [['7', '7 hari'], ['14', '14 hari'], ['30', '30 hari'], ['90', '90 hari'], ['all', 'Semua']];
    const wRanges = [['14', '14 hari'], ['30', '30 hari'], ['90', '90 hari'], ['all', 'Semua']];
    const fmtVal = (metric) => (metric === 'avg' ? avgFmt : (v) => num(v));

    return `<h1>Pendaftar</h1><p class="sub">Kapan orang mendaftar. Hari dan jam dihitung WIB. Ketuk batang atau titik untuk rinciannya; pengaturan tersimpan di browser ini.</p>
      ${playCard()}
      <div class="card" style="margin-bottom:14px"><h3>Pendaftar ${oneDay ? 'per jam' : 'per hari'}</h3>
        <p class="hint">${oneDay ? 'Jam demi jam pada satu hari' : 'Satu batang per hari'} · total ${num(sTotal)}${sItems.length && sPeak.v ? ` · tertinggi ${esc(oneDay ? 'jam ' + sPeak.lab : longDay(sPeak.d))} (${num(sPeak.v)})` : ''}</p>
        ${sgControls('series', sg.series, sRanges)}${dayPicker}
        ${chart('sgS', sItems, (v) => num(v), sDetail, { type: sg.series.type, noNow: oneDay })}</div>
      <div class="grid g2">
        <div class="card"><h3>Menurut hari dalam seminggu</h3><p class="hint">Semua tanggal digabung${wTop && wTop.v ? ` · paling ramai ${esc(wTop.name)}` : ''}</p>
          ${sgControls('weekday', sg.weekday, wRanges, { metric: true })}
          ${chart('sgW', wItems, fmtVal(wMetric), wDetail, { type: sg.weekday.type, sel: wItems.indexOf(wTop), noNow: true })}</div>
        <div class="card"><h3>Menurut jam</h3><p class="hint">Semua tanggal digabung, jam 00 sampai 23${hTop && hTop.v ? ` · paling ramai jam ${esc(hTop.hour)}.00` : ''}</p>
          ${sgControls('hour', sg.hour, hRanges, { metric: true })}
          <div class="ctl"><div class="ctl-row"><span class="cl">Hari</span><select data-act="sg-dow" data-c="hour"><option value="">Semua hari</option>${DOW_LONG.map((n, i) => `<option value="${i + 1}" ${String(sg.hour.dow) === String(i + 1) ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
          ${chart('sgH', hItems, fmtVal(hMetric), hDetail, { type: sg.hour.type, sel: hItems.indexOf(hTop), noNow: true })}</div>
      </div>`;
  }


  // ------------------------------------------------------------------ Analisis AI
  const AI_KEY = 'admin-ai-prefs';
  const AI_DEFAULT = {
    tab: 'all', metric: 'calls', fn: '', account: '',
    series: { type: 'bar', range: '14', day: '' },
    weekday: { type: 'bar', range: 'all', metric: 'total' },
    hour: { type: 'bar', range: 'all', metric: 'total', dow: '' },
    list: { tier: 'all', range: '30' },
  };
  let aip = (() => {
    try { const v = JSON.parse(localStorage.getItem(AI_KEY) || 'null'); if (v && v.series && v.weekday && v.hour && v.list) return v; } catch (e) { /* none saved */ }
    return JSON.parse(JSON.stringify(AI_DEFAULT));
  })();
  const AI_FUNCTIONS = ['ai-chat', 'quick-add-categorize', 'category-icon-suggest', 'receipt-analyze', 'mutation-pdf-parse', 'scan-categorize', 'business-sale-parse'];
  const rpShort = (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + 'jt' : v >= 1000 ? (v / 1000).toFixed(1) + 'rb' : String(Math.round(v)));

  const tierBadges = (r) => `${tierChip(r.subscription_type)}${r.is_gift ? ' ' + chip('am', 'Gratis') : ''}${r.is_system ? ' ' + chip('mu', 'Uji/sistem') : ''}${isPotential(r) ? ' ' + chip('bl', 'Potensial') : ''}${isLoyal(r) ? ' ' + chip('gr', 'Rajin') : ''}`;
  // keeps coming back: a streak of 7 or more days of AI use (customers only, not test or gifted accounts)
  const isLoyal = (r) => !r.is_system && !r.is_gift && Number(r.longest_streak) >= 7;
  // a free (not gifted, not system) account that uses AI a lot: a likely buyer
  const isPotential = (r) => r.subscription_type === 'free' && !r.is_gift && !r.is_system && ((Number(r.active_days) >= 3 && Number(r.calls) >= 15) || Number(r.max_day_calls) >= 5);

  async function pgAnalisis() {
    const tabs = [['all', 'Semua'], ['user', 'Per pengguna'], ['list', 'Daftar']].map(([k, t]) => `<button data-act="ai-tab" data-v="${k}" class="${aip.tab === k ? 'on' : ''}">${t}</button>`).join('');
    const metricChips = [['calls', 'Hit'], ['cost', 'Biaya']].map(([k, t]) => `<button data-act="ai-metric" data-v="${k}" class="${aip.metric === k ? 'on' : ''}">${t}</button>`).join('');
    const fnSel = `<select data-act="ai-fn"><option value="">Semua fitur</option>${AI_FUNCTIONS.map((f) => `<option ${aip.fn === f ? 'selected' : ''}>${f}</option>`).join('')}</select>`;
    const head = `<h1>Analisis AI</h1><p class="sub">Pemakaian AI: berapa hit, berapa biayanya, kapan, dan siapa yang paling aktif. Semua akun dihitung. Hari dan jam WIB; pengaturan tersimpan di browser ini.</p>
      <div class="ctl">${ctl('Lihat', seg(tabs))}${aip.tab === 'list' ? '' : ctl('Ukuran', seg(metricChips))}${ctl('Fitur', fnSel)}</div>`;
    if (aip.tab === 'list') return head + (await aiList());
    if (aip.tab === 'user') return head + (await aiUser());
    return head + (await aiCharts(null));
  }

  // ---- charts + written summary for one scope (null = everybody)
  async function aiCharts(account) {
    const today = todayWib();
    const oneDay = aip.series.range === 'day';
    const day = aip.series.day || today;
    const fn = aip.fn || null;
    const [ser, wd, hr, sum] = await Promise.all([
      rpc('admin_ai_series', { p_account: account, p_from: oneDay ? day : rangeFrom(aip.series.range), p_to: oneDay ? day : null, p_bucket: oneDay ? 'hour' : 'day', p_function: fn }),
      rpc('admin_ai_by_weekday', { p_account: account, p_from: rangeFrom(aip.weekday.range), p_to: null, p_function: fn }),
      rpc('admin_ai_by_hour', { p_account: account, p_from: rangeFrom(aip.hour.range), p_to: null, p_dow: aip.hour.dow ? Number(aip.hour.dow) : null, p_function: fn }),
      rpc('admin_ai_summary', { p_account: account, p_from: rangeFrom(aip.series.range === 'day' ? '14' : aip.series.range), p_to: null, p_function: fn }),
    ]);
    const isCost = aip.metric === 'cost';
    const fmtV = (v) => (isCost ? rpShort(v) : num(v));
    const fmtAvg = (v) => (isCost ? rpShort(v) : avgFmt(v));
    const both = (calls, cost) => `${num(calls)} hit · ${rp(cost)}`;
    const pick = (calls, cost) => (isCost ? Number(cost) : Number(calls));

    const sItems = ser.map((r) => oneDay
      ? { lab: r.label, aria: 'Jam ' + r.label, v: pick(r.calls, r.cost_idr), calls: Number(r.calls), cost: Number(r.cost_idr), hour: r.label }
      : { lab: dayLabel(r.label), aria: longDay(r.label), v: pick(r.calls, r.cost_idr), calls: Number(r.calls), cost: Number(r.cost_idr), d: r.label });
    const sTotalCalls = sItems.reduce((a, i) => a + i.calls, 0), sTotalCost = sItems.reduce((a, i) => a + i.cost, 0);
    const sDetail = (it, i) => `<b>${oneDay ? 'Jam ' + esc(it[i].hour) + '.00–' + esc(it[i].hour) + '.59' : esc(longDay(it[i].d))}</b>: ${both(it[i].calls, it[i].cost)}${i > 0 ? ' · ' + (it[i].v - it[i - 1].v >= 0 ? '+' : '−') + (isCost ? rp(Math.abs(it[i].v - it[i - 1].v)) : num(Math.abs(it[i].v - it[i - 1].v))) + (oneDay ? ' dari jam sebelumnya' : ' dari hari sebelumnya') : ''}`;
    const sRanges = [['day', 'Per jam'], ['7', '7 hari'], ['14', '14 hari'], ['30', '30 hari'], ['all', 'Semua']];
    const dayPicker = oneDay ? `<div class="ctl"><div class="ctl-row"><span class="cl">Tanggal</span><input type="date" data-act="sg-day" data-c="ai-series" value="${esc(day)}" max="${esc(today)}"></div></div>` : '';

    const wMetric = aip.weekday.metric;
    const wItems = wd.map((r) => ({ lab: DOW_SHORT[r.dow - 1], aria: DOW_LONG[r.dow - 1], v: wMetric === 'avg' ? (r.days ? pick(r.calls, r.cost_idr) / r.days : 0) : pick(r.calls, r.cost_idr), calls: Number(r.calls), cost: Number(r.cost_idr), days: r.days, name: DOW_LONG[r.dow - 1] }));
    const wTop = wItems.reduce((m, i) => (i.v > m.v ? i : m), wItems[0]);
    const wDetail = (it, i) => `<b>${esc(it[i].name)}</b>: ${both(it[i].calls, it[i].cost)} dari ${num(it[i].days)} hari ${esc(it[i].name)} · rata-rata ${avgFmt(it[i].days ? it[i].calls / it[i].days : 0)} hit dan ${rp(it[i].days ? it[i].cost / it[i].days : 0)} per hari`;

    const hMetric = aip.hour.metric;
    const hItems = hr.map((r) => ({ lab: String(r.hour).padStart(2, '0'), aria: 'Jam ' + String(r.hour).padStart(2, '0'), v: hMetric === 'avg' ? (r.days ? pick(r.calls, r.cost_idr) / r.days : 0) : pick(r.calls, r.cost_idr), calls: Number(r.calls), cost: Number(r.cost_idr), days: r.days, hour: String(r.hour).padStart(2, '0') }));
    const hTop = hItems.reduce((m, i) => (i.v > m.v ? i : m), hItems[0]);
    const hDetail = (it, i) => `<b>Jam ${esc(it[i].hour)}.00–${esc(it[i].hour)}.59</b>: ${both(it[i].calls, it[i].cost)}${it[i].days ? ` dari ${num(it[i].days)} hari · rata-rata ${avgFmt(it[i].calls / it[i].days)} hit dan ${rp(it[i].cost / it[i].days)} per hari` : ''}`;
    const wRanges = [['14', '14 hari'], ['30', '30 hari'], ['90', '90 hari'], ['all', 'Semua']];
    const hRanges = [['7', '7 hari'], ['14', '14 hari'], ['30', '30 hari'], ['90', '90 hari'], ['all', 'Semua']];

    return aiSummaryCard(sum, account) + `
      <div class="card" style="margin-bottom:14px"><h3>${isCost ? 'Biaya' : 'Hit'} ${oneDay ? 'per jam' : 'per hari'}</h3>
        <p class="hint">${oneDay ? 'Jam demi jam pada satu hari' : 'Satu batang per hari'} · total ${num(sTotalCalls)} hit, ${rp(sTotalCost)}</p>
        ${sgControls('ai-series', aip.series, sRanges)}${dayPicker}
        ${chart('aiS', sItems, fmtV, sDetail, { type: aip.series.type, noNow: oneDay })}</div>
      <div class="grid g2">
        <div class="card"><h3>Menurut hari dalam seminggu</h3><p class="hint">Semua tanggal digabung${wTop && wTop.v ? ` · paling ${isCost ? 'mahal' : 'ramai'} ${esc(wTop.name)}` : ''}</p>
          ${sgControls('ai-weekday', aip.weekday, wRanges, { metric: true })}
          ${chart('aiW', wItems, wMetric === 'avg' ? fmtAvg : fmtV, wDetail, { type: aip.weekday.type, sel: wItems.indexOf(wTop), noNow: true })}</div>
        <div class="card"><h3>Menurut jam</h3><p class="hint">Semua tanggal digabung, jam 00 sampai 23${hTop && hTop.v ? ` · paling ${isCost ? 'mahal' : 'ramai'} jam ${esc(hTop.hour)}.00` : ''}</p>
          ${sgControls('ai-hour', aip.hour, hRanges, { metric: true })}
          <div class="ctl"><div class="ctl-row"><span class="cl">Hari</span><select data-act="sg-dow" data-c="ai-hour"><option value="">Semua hari</option>${DOW_LONG.map((n, i) => `<option value="${i + 1}" ${String(aip.hour.dow) === String(i + 1) ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
          ${chart('aiH', hItems, hMetric === 'avg' ? fmtAvg : fmtV, hDetail, { type: aip.hour.type, sel: hItems.indexOf(hTop), noNow: true })}</div>
      </div>`;
  }

  function aiSummaryCard(sm, account) {
    const days = Number(sm.days_in_range) || 1, calls = Number(sm.calls), cost = Number(sm.cost_idr), aDays = Number(sm.active_days);
    const users = Number(sm.active_users);
    const kpi = (v, l) => `<div class="card kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`;
    const rows = [
      ['Hit per hari (seluruh rentang)', avgFmt(calls / days)],
      ['Hit per hari aktif', avgFmt(aDays ? calls / aDays : 0)],
      ['Biaya per hari (seluruh rentang)', rp(cost / days)],
      ['Biaya per hari aktif', rp(aDays ? cost / aDays : 0)],
      ['Biaya rata-rata per hit', rp(calls ? cost / calls : 0)],
      ['Hari aktif', `${num(aDays)} dari ${num(days)} hari`],
      ...(account ? [] : [['Pengguna aktif', num(users)], ['Hit rata-rata per pengguna aktif', avgFmt(users ? calls / users : 0)], ['Biaya rata-rata per pengguna aktif', rp(users ? cost / users : 0)]]),
      ['Hit gagal (ada pesan error)', `${num(sm.errors)}${calls ? ' (' + avgFmt((Number(sm.errors) / calls) * 100) + '%)' : ''}`],
    ];
    const pd = sm.peak_day, pc = sm.peak_cost_day, ph = sm.peak_hour, pw = sm.peak_weekday;
    const reads = [];
    if (pd && Number(pd.calls)) reads.push(`Hari paling ramai: <b>${esc(longDay(String(pd.day)))}</b> dengan ${num(pd.calls)} hit${pc && String(pc.day) !== String(pd.day) ? `; hari paling mahal: <b>${esc(longDay(String(pc.day)))}</b> (${rp(pc.cost_idr)})` : ` (${rp(pd.cost_idr)})`}.`);
    if (pw && Number(pw.calls)) reads.push(`Paling sering dipakai pada hari <b>${esc(DOW_LONG[pw.dow - 1])}</b> (${num(pw.calls)} hit di seluruh rentang).`);
    if (ph && Number(ph.calls)) reads.push(`Jam tersibuk: <b>${String(ph.hour).padStart(2, '0')}.00</b> (${num(ph.calls)} hit).`);
    const fns = (sm.functions || []).map((f) => `<tr><td>${esc(f.fn)}</td><td class="n">${num(f.calls)}</td><td class="n">${calls ? avgFmt((Number(f.calls) / calls) * 100) + '%' : '—'}</td><td class="n">${rp(f.cost_idr)}</td><td class="n">${cost ? avgFmt((Number(f.cost_idr) / cost) * 100) + '%' : '—'}</td></tr>`).join('');
    return `<div class="card" style="margin-bottom:14px"><h3>Rangkuman${account ? ' pengguna ini' : ' semua pengguna'}</h3>
      <p class="hint">${esc(String(sm.from))} sampai ${esc(String(sm.to))}${aip.fn ? ' · fitur ' + esc(aip.fn) : ''}. Rentang mengikuti pilihan grafik pertama di bawah (mode sehari dihitung 14 hari).</p>
      <div class="grid g4" style="margin-bottom:12px">${kpi(num(calls), 'Total hit')}${kpi(rp(cost), 'Total biaya')}${kpi(rp(calls ? cost / calls : 0), 'Biaya per hit')}${kpi(account ? num(aDays) + ' hari' : num(users), account ? 'Hari aktif' : 'Pengguna aktif')}</div>
      <div class="grid g2"><div class="tablewrap"><table>${rows.map(([a, b]) => `<tr><td>${a}</td><td class="n"><b>${b}</b></td></tr>`).join('')}</table></div>
        <div><p style="margin:0 0 8px;font-weight:700">Cara membacanya</p>${reads.length ? reads.map((r) => `<p class="hint" style="margin:0 0 6px;line-height:1.5">${r}</p>`).join('') : '<p class="hint">Belum ada pemakaian di rentang ini.</p>'}
          <div class="tablewrap" style="margin-top:8px"><table><tr><th>Fitur</th><th class="n">Hit</th><th class="n">%</th><th class="n">Biaya</th><th class="n">%</th></tr>${fns || '<tr><td colspan="5" class="hint">Kosong.</td></tr>'}</table></div></div></div></div>`;
  }

  // ---- every account with its AI use: server lists, to pick one account and as the tab "Daftar"
  const aiUsersArgs = (range) => ({ p_from: rangeFrom(range), p_to: null, p_tier: 'all', p_q: null, p_sort: 'calls', p_limit: 100000, p_offset: 0, p_function: aip.fn || null });
  const AI_LABEL_FILTER = {
    key: 'label', label: 'Label', options: [
      // "potential" is the rule of isPotential(), written for the server (the "or" of a PostgREST filter)
      ['potensial', 'Potensial', [['eq', 'subscription_type', 'free'], ['is', 'is_gift', false], ['is', 'is_system', false], ['or', 'and(active_days.gte.3,calls.gte.15),max_day_calls.gte.5']]],
      ['rajin', 'Rajin', [['gte', 'longest_streak', 7], ['is', 'is_gift', false], ['is', 'is_system', false]]],
      ['gratis', 'Gratis (hadiah)', [['is', 'is_gift', true]]],
      ['sistem', 'Uji/sistem', [['is', 'is_system', true]]],
      ['asli', 'Tanpa uji/sistem', [['is', 'is_system', false]]],
    ],
  };
  const aiAccountCol = { label: 'Akun', sort: 'account_key', cell: (r) => monoWho(r.account_key) };
  const aiRegCol = { label: 'Daftar', sort: 'registered_at', cls: 'nw', cell: (r) => (r.registered_at ? esc(String(r.registered_at).slice(0, 10)) : '-') };
  const aiLastCol = { label: 'Terakhir pakai', sort: 'last_call', cls: 'nw', cell: (r) => (r.last_call ? when(r.last_call) : '-') };
  const aiPickCol = { label: '', cls: 'n', cell: (r) => `<button class="btn sm sec" data-act="ai-pick" data-email="${esc(r.account_key)}">Analisis</button>` };
  const aiListBase = { unit: 'akun', rpc: 'admin_ai_users', search: ['account_key'], searchPlaceholder: 'cari email', date: 'registered_at', dateLabel: 'Daftar dari', sort: 'calls', desc: true, tie: 'account_key', empty: 'Tidak ada akun yang cocok.' };

  // ---- one chosen account
  async function aiUser() {
    lists().define('aipick', {
      ...aiListBase, args: () => aiUsersArgs('30'),
      columns: [
        aiAccountCol,
        { label: 'Paket', sort: 'subscription_type', cell: (r) => tierBadges(r) },
        aiRegCol,
        { label: 'Hit 30 hari', sort: 'calls', cls: 'n', cell: (r) => num(r.calls) },
        { label: 'Biaya 30 hari', sort: 'cost_idr', cls: 'n', cell: (r) => rp(r.cost_idr) },
        aiLastCol,
        aiPickCol,
      ],
      filters: [{ key: 'paket', label: 'Paket', options: tierOptions('subscription_type') }, AI_LABEL_FILTER],
      tools: unmaskTool,
    });
    const list = await lists().html('aipick');
    const note = 'Semua akun, paling aktif 30 hari terakhir di atas.';
    if (!aip.account) return listCard('Pilih pengguna', note, list, 'margin-bottom:14px') + '<div class="card"><p class="hint">Pilih pengguna di atas untuk melihat grafik pemakaiannya.</p></div>';
    const picker = `<details class="card" style="margin-bottom:14px"><summary style="cursor:pointer;font-weight:700">Pilih pengguna lain</summary><p class="hint" style="margin-top:8px">${note}</p>${list}</details>`;
    const info = (await rpc('admin_ai_users', { p_from: null, p_to: null, p_tier: 'all', p_q: aip.account, p_sort: 'calls', p_limit: 5, p_offset: 0, p_function: null })).find((r) => r.account_key === aip.account.toLowerCase());
    const header = info ? `<div class="card" style="margin-bottom:14px"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b class="mono">${who(info.account_key)}</b>${tierBadges(info)}<span style="flex:1"></span><button class="btn sec sm" data-act="unmask">${unmask ? 'Sembunyikan email' : 'Tampilkan email'}</button><button class="btn sec sm" data-act="ai-clear">Ganti pengguna</button></div>
      <p class="hint" style="margin:8px 0 0">Daftar ${when(info.registered_at)} · terakhir masuk ${when(info.last_sign_in_at)} · terakhir pakai AI ${when(info.last_call)} · sepanjang waktu ${num(info.calls)} hit, ${rp(info.cost_idr)}</p></div>` : `<div class="card" style="margin-bottom:14px"><b class="mono">${who(aip.account)}</b> <button class="btn sec sm" data-act="ai-clear">Ganti pengguna</button></div>`;
    return picker + header + (await aiCharts(aip.account));
  }

  // ---- everybody, with tier labels
  async function aiList() {
    const L = aip.list;
    lists().define('aiusers', {
      ...aiListBase, args: () => ({ ...aiUsersArgs(aip.list.range), p_tier: aip.list.tier }),
      columns: [
        aiAccountCol,
        { label: 'Paket', sort: 'subscription_type', cell: (r) => tierBadges(r) },
        aiRegCol,
        { label: 'Hit', sort: 'calls', cls: 'n', cell: (r) => num(r.calls) },
        { label: 'Biaya', sort: 'cost_idr', cls: 'n', cell: (r) => rp(r.cost_idr) },
        { label: 'Biaya/hit', sort: 'avg_cost_idr', cls: 'n', cell: (r) => (Number(r.calls) ? rp(r.avg_cost_idr) : '-') },
        { label: 'Hari aktif', sort: 'active_days', cls: 'n', cell: (r) => num(r.active_days) },
        { label: 'Maks/hari', sort: 'max_day_calls', cls: 'n', cell: (r) => num(r.max_day_calls) },
        { label: 'Streak AI', sort: 'longest_streak', cls: 'n', title: 'Streak AI terpanjang', cell: (r) => (Number(r.longest_streak) ? `<b>${num(r.longest_streak)}</b> hari` : '-') },
        { label: 'Streak kini', sort: 'current_streak', cls: 'n', title: 'Streak AI yang sedang jalan', cell: (r) => (Number(r.current_streak) ? `${num(r.current_streak)} hari` : '-') },
        aiLastCol,
        { label: 'Porsi biaya', sort: 'share_cost', cls: 'n', cell: (r) => avgFmt(Number(r.share_cost) * 100) + '%' },
        aiPickCol,
      ],
      filters: [AI_LABEL_FILTER],
      rowAttr: (r) => `class="clickrow" data-act="ai-pick" data-email="${esc(r.account_key)}" title="Klik untuk analisis akun ini"`,
      tools: () => `${unmaskTool()}<button class="btn sm sec" data-act="ai-csv">Unduh CSV</button>`,
    });
    const list = await lists().html('aiusers');
    const chips = (act, cur, items) => items.map(([v, t]) => `<button data-act="${act}" data-v="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${t}</button>`).join('');
    return `<div class="card"><h3>Daftar semua pengguna</h3>
      <p class="hint">Semua akun terdaftar dengan pemakaian AI-nya. <b>Potensial</b> = akun Free (bukan hadiah) yang sering memakai AI: aktif di minimal 3 hari dengan minimal 15 hit, atau pernah 5 hit atau lebih dalam sehari. Mereka calon pelanggan berbayar. <b>Rajin</b> = streak AI minimal 7 hari berturut-turut (pelanggan tetap). Streak dihitung dari seluruh riwayat, bukan dari rentang di bawah. Klik baris untuk menganalisis akunnya.</p>
      <div class="ctl">${ctl('Paket', seg(chips('ai-tier', L.tier, [['all', 'Semua'], ['free', 'Free'], ['pro', 'Pro'], ['max', 'Max'], ['gift', 'Gratis']])))}${ctl('Rentang', seg(chips('ai-lrange', L.range, [['7', '7 hari'], ['30', '30 hari'], ['90', '90 hari'], ['all', 'Semua']])))}</div>
      ${list}</div>`;
  }
  async function aiCsv() {
    try {
      // every row that matches the list (search, dates, label), in its order
      const rows = await lists().all('aiusers');
      const head = ['email', 'paket', 'gratis', 'uji_sistem', 'potensial', 'daftar', 'hit', 'biaya_idr', 'biaya_per_hit_idr', 'hari_aktif', 'maks_hit_sehari', 'streak_ai_terpanjang', 'streak_ai_sekarang', 'rajin', 'terakhir_pakai', 'porsi_biaya_persen'];
      const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      const lines = rows.map((r) => [r.account_key, r.subscription_type, r.is_gift ? 'ya' : '', r.is_system ? 'ya' : '', isPotential(r) ? 'ya' : '', String(r.registered_at || '').slice(0, 10), r.calls, Math.round(r.cost_idr), Math.round(r.avg_cost_idr), r.active_days, r.max_day_calls, r.longest_streak, r.current_streak, isLoyal(r) ? 'ya' : '', r.last_call || '', (Number(r.share_cost) * 100).toFixed(2)].map(q).join(','));
      const blob = new Blob([[head.map(q).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'pengguna-ai.csv'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast(`${rows.length} akun diunduh.`);
    } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ Pengumuman
  const KINDS = { gangguan: ['red', 'Gangguan'], info: ['bl', 'Info'], pembaruan: ['gr', 'Pembaruan'] };
  const FEATURES = [['ai', 'AI'], ['scan', 'Scan'], ['sync', 'Sinkron'], ['backup', 'Backup'], ['subscription', 'Langganan']];
  // every announcement: a plain table, so the list pages them in the browser
  async function annAll() {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('announcements').select('*').order('created_at', { ascending: false }).range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
    }
  }
  function annActions(a) {
    const active = a.status === 'active';
    const canPush = active && a.send_push && !a.push_sent_at && !a.min_version && !a.max_version;
    return `<div class="actions">${active ? `<button class="btn sm sec" data-act="ann-update" data-id="${esc(a.id)}">Kabar</button>` : ''}${canPush ? `<button class="btn sm sec" data-act="ann-push" data-id="${esc(a.id)}">Kirim push</button>` : ''}${active ? `<button class="btn sm" data-act="ann-resolve" data-id="${esc(a.id)}">Selesai</button>` : ''}</div>`;
  }
  async function pgPengumuman() {
    lists().define('ann', {
      unit: 'pengumuman', rows: annAll,
      columns: [
        { label: 'Judul', sort: 'title_id', cell: (a) => `<b>${esc(a.title_id)}</b>${sub(`untuk ${esc(a.audience || 'all')}${a.show_modal ? ' · modal' : ''}${(a.features || []).length ? ' · ' + esc(a.features.join(', ')) : ''}${a.push_sent_at ? ' · push terkirim' : ''}`)}` },
        { label: 'Dibuat', sort: 'created_at', cls: 'nw', cell: (a) => when(a.created_at) },
        { label: 'Jenis', sort: 'kind', cell: (a) => { const k = KINDS[a.kind] || ['mu', a.kind]; return chip(k[0], k[1]); } },
        { label: 'Status', sort: 'status', cell: (a) => (a.status === 'active' ? (a.kind === 'gangguan' ? chip('red', 'Berlangsung') : chip('gr', 'Aktif')) : chip('mu', 'Selesai')) },
        { label: '', cls: 'n', cell: annActions },
      ],
      search: ['title_id', 'body_id', 'title_en', 'body_en'], searchPlaceholder: 'cari judul atau isi',
      date: 'created_at',
      filters: [
        { key: 'status', label: 'Status', options: [['active', 'Aktif', [['eq', 'status', 'active']]], ['resolved', 'Selesai', [['eq', 'status', 'resolved']]]] },
        { key: 'jenis', label: 'Jenis', options: Object.entries(KINDS).map(([k, v]) => [k, v[1], [['eq', 'kind', k]]]) },
      ],
      sort: 'created_at', desc: true, empty: 'Belum ada pengumuman yang cocok.',
    });
    const list = await lists().html('ann');
    return `<h1>Pengumuman</h1><p class="sub">Yang tampil ke user: modal, daftar Pengumuman, notifikasi, dan strip di layar fitur yang terdampak.</p>
        <div class="card"><h3>Buat pengumuman</h3><p class="hint">Teks Indonesia dan Inggris wajib diisi.</p>
          <form id="annform">
          <div class="seg" id="annkind" style="margin-bottom:12px"><button type="button" class="on" data-kind="gangguan">Gangguan</button><button type="button" data-kind="info">Info</button><button type="button" data-kind="pembaruan">Pembaruan</button></div>
          <div class="row2"><div class="field"><label>Judul (Indonesia)</label><input name="title_id" required maxlength="120"></div>
          <div class="field"><label>Judul (English)</label><input name="title_en" required maxlength="120"></div></div>
          <div class="row2"><div class="field"><label>Isi (Indonesia)</label><textarea name="body_id" required maxlength="1000"></textarea></div>
          <div class="field"><label>Isi (English)</label><textarea name="body_en" required maxlength="1000"></textarea></div></div>
          <div class="field"><label>Fitur terdampak (muncul strip di layarnya)</label><div class="checks">${FEATURES.map(([k, t]) => `<label><input type="checkbox" name="feat" value="${k}">${t}</label>`).join('')}</div></div>
          <div class="field"><label>Untuk</label><select name="audience"><option value="all">Semua user</option><option value="free">Free</option><option value="pro">Pro</option><option value="max">Max</option><option value="paid">Berbayar (Pro+Max)</option></select></div>
          <div class="row2"><div class="field"><label>Versi app dari (opsional)</label><input name="min_version" placeholder="mis. 1.7.0"></div><div class="field"><label>Sampai (opsional)</label><input name="max_version" placeholder="mis. 1.8.0"></div></div>
          <div class="checks"><label><input type="checkbox" name="show_modal" checked>Tampilkan modal</label><label><input type="checkbox" name="send_push" id="sendpush">Kirim push (hanya tanpa batas versi)</label></div>
          <p class="hint" id="pushcount" hidden></p>
          <button class="btn" type="submit">Terbitkan</button> <button class="btn sec" type="button" data-act="ann-test">Kirim tes ke saya</button>
          <p class="hint" style="margin:8px 0 0">Tes hanya sampai ke HP akun admin ini. Pengumuman tidak terbit.</p></form></div>
        ${listCard('Daftar pengumuman', '', list, 'margin-top:14px')}`;
  }
  async function annSubmit(form) {
    const f = new FormData(form);
    const kind = $('#annkind .on').dataset.kind;
    const row = {
      kind, title_id: f.get('title_id').trim(), body_id: f.get('body_id').trim(),
      title_en: f.get('title_en').trim(), body_en: f.get('body_en').trim(),
      features: f.getAll('feat'), audience: f.get('audience'), show_modal: !!f.get('show_modal'), send_push: !!f.get('send_push'),
      min_version: f.get('min_version').trim() || null, max_version: f.get('max_version').trim() || null,
    };
    if (row.send_push && (row.min_version || row.max_version)) return fail('Push tidak bisa dibatasi versi. Kosongkan versi atau matikan push.');
    let ask = `Terbitkan “${row.title_id}” untuk ${AUDIENCE[row.audience]}?`;
    if (row.send_push) {
      const question = await pushQuestion(row.audience);
      if (!question) return;
      ask = `Terbitkan “${row.title_id}”.\n\n${question}`;
    }
    if (!confirm(ask)) return;
    const { data, error } = await sb.from('announcements').insert(row).select().single();
    if (error) return fail(error);
    toast('Pengumuman terbit.'); route();
    if (row.send_push) await sendPush(data.id);
  }

  // ---- push: audience 'all' goes to the FCM topics, a plan goes phone by phone (the server keeps the lists)
  const AUDIENCE = { all: 'semua user', free: 'akun Free', pro: 'akun Pro', max: 'akun Max', paid: 'akun berbayar (Pro+Max)' };
  const PUSH_NOTE = 'Hitungan hanya HP yang sudah terdaftar. HP yang belum masuk akun atau belum mengizinkan notifikasi bisa tidak menerima.';
  // accounts and phones of an audience; null when the server cannot say
  async function pushAudience(audience) {
    try { return await rpc('admin_push_audience', { p_audience: audience }); } catch (e) { fail('Hitungan penerima gagal: ' + (e.message || e)); return null; }
  }
  // the question before a push; '' when it must not be asked
  async function pushQuestion(audience) {
    const n = await pushAudience(audience);
    if (audience === 'all') {
      const known = n ? ` (terdaftar ${num(n.accounts)} akun, ${num(n.phones)} HP)` : '';
      return `Kirim push ke semua user${known}?\n\nLewat topik, jadi HP tanpa akun ikut menerima. HP yang belum mengizinkan notifikasi tidak menerima.`;
    }
    if (!n) return '';
    if (!Number(n.phones)) { fail(`Belum ada HP terdaftar untuk ${AUDIENCE[audience]}. Matikan “Kirim push”.`); return ''; }
    return `Kirim ke ${num(n.accounts)} ${AUDIENCE[audience]}, ${num(n.phones)} HP?\n\n${PUSH_NOTE}`;
  }
  // the line under the form: how many will get it
  let countSeq = 0;
  async function pushCount() {
    const box = $('#pushcount'), form = $('#annform');
    if (!box || !form) return;
    const seq = ++countSeq;
    const on = form.elements.send_push.checked, audience = form.elements.audience.value;
    box.hidden = !on;
    if (!on) return;
    box.textContent = 'Menghitung penerima…';
    const n = await pushAudience(audience);
    if (seq !== countSeq) return;
    box.textContent = n ? `${audience === 'all' ? 'Semua user; yang terdaftar' : 'Penerima'}: ${num(n.accounts)} akun, ${num(n.phones)} HP. ${PUSH_NOTE}` : 'Jumlah penerima tidak bisa dibaca.';
  }
  async function callPush(body) {
    const { data: s } = await sb.auth.getSession();
    const res = await fetch(cfg.url + '/functions/v1/announce-push', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + s.session.access_token, apikey: cfg.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || res.status);
    return j;
  }
  function pushReport(title, lines) {
    openModal(`<h3 style="margin:0 0 10px">${esc(title)}</h3>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}<div class="actions"><button class="btn" data-act="close">Tutup</button></div>`);
  }
  let pushing = false;
  async function sendPush(id) {
    if (pushing) return fail('Push masih berjalan.');
    pushing = true;
    try {
      let r, before = '';
      // the server sends a part per call: call again while something is waiting and it still moves
      for (;;) {
        r = await callPush({ announcementId: id });
        if (r.done !== false || r.stalled) break;
        const now = [r.pending, r.sent, r.failed, r.gone].join('/');
        if (now === before) break;
        before = now;
        toast(`Mengirim push… ${num(r.total - r.pending)} dari ${num(r.total)} HP`);
      }
      if (r.results) { // audience 'all'
        const ok = Object.values(r.results).every((v) => v >= 200 && v < 300);
        if (!ok) throw new Error('topik ditolak (' + JSON.stringify(r.results) + ')');
        toast('Push terkirim.');
      } else if (r.reason === 'already_sent') {
        toast('Push sudah pernah terkirim.');
      } else if (!r.total) {
        toast('Tidak ada HP penerima.', true);
      } else {
        const lines = [`Terkirim: ${num(r.sent)} dari ${num(r.total)} HP.`];
        if (r.failed) lines.push(`Gagal: ${num(r.failed)}.`);
        if (r.gone) lines.push(`Aplikasi sudah dihapus: ${num(r.gone)}.`);
        if (r.skipped) lines.push(`Sudah keluar akun: ${num(r.skipped)}.`);
        if (r.unknown) lines.push(`Tidak diketahui (tidak dikirim ulang): ${num(r.unknown)}.`);
        if (r.pending) lines.push(`Belum terkirim: ${num(r.pending)}. Tekan “Kirim push” di daftar untuk melanjutkan; yang sudah menerima tidak dikirimi lagi.`);
        pushReport(r.pending ? 'Push belum selesai' : 'Push selesai', lines);
      }
    } catch (e) {
      fail('Push gagal: ' + (e.message || e) + '. Bisa diulang dari daftar; yang sudah menerima tidak dikirimi lagi.');
    } finally {
      pushing = false;
    }
    if (location.hash === '#pengumuman') route();
  }
  async function pushFromList(id) {
    const { data, error } = await sb.from('announcements').select('audience').eq('id', id).single();
    if (error) return fail(error);
    const question = await pushQuestion(data.audience);
    if (question && confirm(question)) await sendPush(id);
  }
  async function annTest() {
    const f = new FormData($('#annform'));
    const test = {};
    for (const k of ['title_id', 'body_id', 'title_en', 'body_en']) test[k] = f.get(k).trim();
    if (!test.title_id || !test.body_id) return fail('Isi judul dan isi (Indonesia) dulu.');
    try {
      const r = await callPush({ test });
      if (!r.total) return fail('Akun admin ini belum punya HP terdaftar. Buka Artosku di HP dengan akun yang sama.');
      toast(`Tes terkirim ke ${num(r.sent)} dari ${num(r.total)} HP.`, !r.sent);
    } catch (e) { fail('Tes gagal: ' + (e.message || e)); }
  }
  async function annResolve(id) {
    if (!confirm('Tandai pengumuman ini selesai? Strip di layar fitur hilang dan user dapat kabar singkat.')) return;
    const { error } = await sb.from('announcements').update({ status: 'resolved' }).eq('id', id);
    if (error) return fail(error);
    toast('Ditandai selesai.'); route();
  }
  function annUpdateModal(id) {
    openModal(`<h3 style="margin:0 0 10px">Kabar baru</h3><p class="hint">Ditambahkan ke linimasa di halaman detail pengumuman.</p>
      <div class="field"><label>Indonesia</label><textarea id="upid" maxlength="500"></textarea></div>
      <div class="field"><label>English</label><textarea id="upen" maxlength="500"></textarea></div>
      <div class="actions"><button class="btn sec" data-act="close">Batal</button><button class="btn" data-act="ann-update-save" data-id="${id}">Simpan</button></div>`);
  }
  async function annUpdateSave(id) {
    const text_id = $('#upid').value.trim(), text_en = $('#upen').value.trim();
    if (!text_id || !text_en) return fail('Isi kedua bahasa.');
    const { data, error } = await sb.from('announcements').select('updates').eq('id', id).single();
    if (error) return fail(error);
    const updates = [...(data.updates || []), { at: new Date().toISOString(), text_id, text_en }];
    const r = await sb.from('announcements').update({ updates }).eq('id', id);
    if (r.error) return fail(r.error);
    closeModal(); toast('Kabar ditambahkan.'); route();
  }

  // ------------------------------------------------------------------ Pengguna (the page itself is js/users.js)
  function pgPengguna() { return window.AdminUsers.page(); } // a declaration: PAGES above already refers to it
  function pgFeedback() { return window.AdminFeedback.page(); } // js/feedback.js
  function tierModal(email, type) {
    openModal(`<h3 style="margin:0 0 6px">Ubah paket</h3><p class="hint">${esc(email)}</p>
      <div class="field"><label>Paket (hadiah)</label><select id="tiersel">${['free', 'pro', 'max'].map((t) => `<option value="${t}" ${t === type ? 'selected' : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select></div>
      <div class="actions"><button class="btn sec" data-act="close">Batal</button><button class="btn" data-act="tier-save" data-email="${esc(email)}">Simpan</button></div>`);
  }
  async function tierSave(email) {
    try { await rpc('admin_set_tier', { p_email: email, p_type: $('#tiersel').value }); closeModal(); toast('Paket diubah.'); route(); } catch (e) { fail(e); }
  }

  // Mode Bisnis: Max, a Pro that keeps it until a date, or closed (from business_max_only_from)
  function bizState(a) {
    const until = a.business_access_until || (a.business_legacy ? a.business_legacy_until : null);
    const limit = a.business_max_only_from ? new Date(a.business_max_only_from) : null;
    const after = limit && new Date() >= limit;
    if (a.tier === 'max') return { chip: chip('gr', 'Max'), text: 'Terbuka (Max).' };
    if (!after) return { chip: chip('gr', 'Terbuka'), text: 'Aturan baru belum berlaku' + (limit ? ' (mulai ' + when(limit) + ')' : '') + '. ' + (a.business_access ? 'Paket ini membuka Mode Bisnis sekarang.' : 'Paket ini tidak membuka Mode Bisnis.') };
    if (a.business_access && until) return { chip: chip('am', 'Pro lama sampai ' + when(until)), text: 'Pro lama: terbuka sampai ' + when(until) + (a.business_manual ? ' (pengecualian manual)' : '') + '.' };
    return { chip: chip('rd', 'Tertutup'), text: 'Tertutup: hanya lihat.' };
  }
  async function bizModal(email) {
    try {
      const a = await rpc('admin_business_access', { p_email: email });
      const st = bizState(a);
      const cur = a.business_legacy_until ? new Date(a.business_legacy_until).toISOString().slice(0, 10) : '';
      openModal(`<h3 style="margin:0 0 6px">Mode Bisnis</h3><p class="hint">${esc(email)}</p>
        <p>${st.chip} ${esc(st.text)}</p>
        <div class="field"><label>Pengecualian manual: terbuka sampai (tanggal, 23:59 WIB)</label><input id="bizuntil" type="date" value="${esc(cur)}"></div>
        <p class="hint">Untuk Pro yang belum sempat update sebelum batas. Kosongkan lalu simpan untuk menghapus pengecualian. Tercatat di log admin.</p>
        <div class="actions"><button class="btn sec" data-act="close">Batal</button><button class="btn" data-act="biz-save" data-email="${esc(email)}">Simpan</button></div>`);
    } catch (e) { fail(e); }
  }
  async function bizSave(email) {
    const v = $('#bizuntil').value;
    const until = v ? new Date(v + 'T23:59:00+07:00').toISOString() : null;
    try { await rpc('admin_set_business_exception', { p_email: email, p_until: until }); closeModal(); toast('Pengecualian disimpan.'); route(); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ Pemakaian AI (per email: AI and Scan, hits and cost)
  const usage = { days: 1, hideSys: true, metric: 'cost', open: '', list: [] };
  const SYS_RE = /demo|test|cache|synth|codex-re|rebecc/i;
  // one row per Pro / Max account: Play state, auto renew, end date, next charge after Google's fee and the AI cost of 30 days
  // (the cards need every row, so the list pages them in the browser)
  let subRows = [];
  const subState = (r) => (r.source === 'gift' ? 'hadiah'
    : r.state === 'ACTIVE' && r.auto_renewing ? 'aktif'
    : r.state === 'CANCELED' && Number(r.days_left) > 0 ? 'berhenti'
    : r.state === 'EXPIRED' ? 'habis' : 'masalah');
  async function pgLangganan() {
    const rows = await rpc('admin_subscriptions', {});
    const play = rows.filter((r) => r.source === 'play');
    const ratio = (() => { const r = play.find((x) => Number(x.next_price) > 0 && Number(x.next_net) > 0); return r ? Number(r.next_net) / Number(r.next_price) : 0.85; })();
    const live = play.filter((r) => ['ACTIVE', 'IN_GRACE_PERIOD', 'CANCELED'].includes(r.state) && Number(r.days_left) > 0);
    const renewing = play.filter((r) => r.renews_in_30);
    const stopping = live.filter((r) => !r.auto_renewing);
    const in30 = live.filter((r) => Number(r.days_left) <= 30);
    const net = renewing.reduce((a, r) => a + Number(r.next_net), 0);
    const netAll = in30.reduce((a, r) => a + Number(r.next_price || 0) * ratio, 0);
    const cost = rows.reduce((a, r) => a + Number(r.ai_cost_30), 0);
    const status = (r) => r.source === 'gift' ? chip('am', 'Hadiah')
      : r.state === 'ACTIVE' && r.auto_renewing ? chip('gr', 'Aktif')
      : r.state === 'CANCELED' && Number(r.days_left) > 0 ? chip('am', 'Berhenti')
      : r.state === 'EXPIRED' ? chip('mu', 'Habis')
      : chip('red', r.state === 'IN_GRACE_PERIOD' ? 'Masa tenggang' : r.state === 'ON_HOLD' ? 'Tertahan' : r.state === 'PAUSED' ? 'Dijeda' : r.state);
    const ends = (r) => r.source === 'gift' ? '<span class="hint">tidak berakhir</span>'
      : `${esc(dayText(r.expires_at))}${sub(Number(r.days_left) > 0 ? 'sisa ' + num(r.days_left) + ' hari' : 'sudah lewat')}`;
    const renew = (r) => r.source === 'gift' ? '-' : r.auto_renewing ? chip('gr', 'Ya') : chip('am', 'Tidak');
    const next = (r) => r.renews_in_30 ? rp(r.next_net) : r.source === 'play' && Number(r.days_left) > 0 && Number(r.days_left) <= 30 ? `<span class="hint">Rp0 · kalau perpanjang ${rp(Number(r.next_price || 0) * ratio)}</span>` : '<span class="hint">-</span>';
    subRows = rows.map((r) => ({ ...r, status_key: subState(r), next_val: r.renews_in_30 ? Number(r.next_net) : 0, ai_cost_30: Number(r.ai_cost_30), est_profit_30: Number(r.est_profit_30) }));
    lists().define('subs', {
      unit: 'akun', rows: () => subRows,
      columns: [
        { label: 'Email', sort: 'account_key', cell: (r) => `${who(r.account_key)}${r.started_at ? sub('sejak ' + esc(dayText(r.started_at))) : ''}` },
        { label: 'Paket', sort: 'plan', cell: (r) => `${tierChip(r.plan)}${r.base_plan === 'tahunan' ? ' ' + chip('mu', 'Tahunan') : ''}` },
        { label: 'Status', sort: 'status_key', cell: status },
        { label: 'Otomatis', sort: 'auto_renewing', title: 'Perpanjang otomatis', cell: renew },
        { label: 'Berakhir', sort: 'expires_at', cls: 'nw', cell: ends },
        { label: 'Masuk 30 hari', sort: 'next_val', cls: 'n', cell: next },
        { label: 'Biaya AI 30 hari', sort: 'ai_cost_30', cls: 'n', cell: (r) => `${rp(r.ai_cost_30)}${sub(num(r.ai_calls_30) + ' hit')}` },
        { label: 'Untung', sort: 'est_profit_30', cls: 'n', cell: (r) => `<span class="${r.est_profit_30 < 0 ? 'down' : 'up'}">${signedRp(r.est_profit_30)}</span>` },
      ],
      search: ['account_key'], searchPlaceholder: 'cari email',
      date: 'expires_at', dateLabel: 'Berakhir dari',
      filters: [
        { key: 'status', label: 'Status', options: [['aktif', 'Aktif'], ['berhenti', 'Berhenti'], ['hadiah', 'Hadiah'], ['habis', 'Habis'], ['masalah', 'Bermasalah']].map(([k, t]) => [k, t, [['eq', 'status_key', k]]]) },
        { key: 'paket', label: 'Paket', options: [['pro', 'Pro', [['eq', 'plan', 'pro']]], ['max', 'Max', [['eq', 'plan', 'max']]]] },
        { key: 'otomatis', label: 'Otomatis', options: [['ya', 'Ya', [['eq', 'auto_renewing', true]]], ['tidak', 'Tidak', [['eq', 'auto_renewing', false]]]] },
      ],
      sort: 'expires_at', desc: false, tools: unmaskTool, empty: rows.length ? 'Tidak ada yang cocok.' : 'Belum ada langganan.',
    });
    const list = await lists().html('subs');
    return `<h1>Langganan</h1><p class="sub">Semua akun Pro dan Max: status dari Google Play, diperpanjang otomatis atau tidak, kapan berakhir, dan perkiraan 30 hari ke depan. Pembelian uji tidak dihitung.</p>
      <div class="grid g4" style="margin-bottom:14px">
        <div class="card kpi"><div class="v">${live.length}</div><div class="l">Langganan berbayar aktif</div><div class="d">${stopping.length} berhenti (tidak diperpanjang)</div></div>
        <div class="card kpi"><div class="v">${renewing.length}</div><div class="l">Diperpanjang dalam 30 hari</div><div class="d">${in30.length} berakhir dalam 30 hari</div></div>
        <div class="card kpi"><div class="v up">${rp(net)}</div><div class="l">Pendapatan bersih 30 hari</div><div class="d">kalau semua perpanjang ${rp(netAll)}</div></div>
        <div class="card kpi"><div class="v ${net - cost < 0 ? 'down' : 'up'}">${net - cost < 0 ? '−' : ''}${rp(Math.abs(net - cost))}</div><div class="l">Estimasi untung 30 hari</div><div class="d">biaya AI ${rp(cost)} (pakai 30 hari terakhir)</div></div>
      </div>
      <div class="card"><h3>Per akun</h3>${list}
      <p class="hint" style="margin:10px 0 0;line-height:1.5">Masuk 30 hari = harga perpanjangan (harga normal, atau tahunan) setelah potongan Google, hanya untuk yang diperpanjang otomatis dan jatuh tempo dalam 30 hari. Yang "Berhenti" tetap Pro/Max sampai tanggal berakhir, lalu jadi Free. Biaya AI memakai 30 hari terakhir sebagai perkiraan bulan depan. Akun hadiah tidak punya pendapatan. Harga dan potongan diatur di <a href="#rilis">Rilis dan pengaturan</a>.</p></div>`;
  }

  async function pgPemakaian() {
    // tier and labels (Gratis, Potensial, Rajin, Uji/sistem) always from all-time data, not the chosen range
    const [rows, info] = await Promise.all([
      rpc('admin_ai_usage', { p_days: usage.days }),
      rpc('admin_ai_users', { p_from: null, p_to: null, p_tier: 'all', p_q: null, p_sort: 'calls', p_limit: 2000, p_offset: 0, p_function: null }),
    ]);
    const acc = new Map(info.map((r) => [String(r.account_key || '').toLowerCase(), r]));
    const badges = (k) => { const r = acc.get(k); return r ? tierBadges(r) : tierChip('free'); };
    const by = new Map();
    for (const r of rows) {
      if (usage.hideSys && SYS_RE.test(r.account_key || '')) continue;
      const k = r.account_key || '(tanpa akun)';
      if (!by.has(k)) by.set(k, { k, aiN: 0, aiC: 0, scN: 0, scC: 0, calls: [] });
      const g = by.get(k), c = Number(r.cost_idr || 0);
      if (r.kind === 'scan') { g.scN++; g.scC += c; } else { g.aiN++; g.aiC += c; }
      g.calls.push(r);
    }
    const list = [...by.values()].sort((a, b) => a.k.localeCompare(b.k));
    for (const g of list) {
      g.calls.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      // the columns the list sorts and filters on
      const r = acc.get(g.k);
      Object.assign(g, {
        total: g.aiC + g.scC, last: g.calls.length ? g.calls[0].created_at : null,
        tier: r ? r.subscription_type : 'free', gift: !!(r && r.is_gift), system: !!(r && r.is_system),
        potential: !!(r && isPotential(r)), loyal: !!(r && isLoyal(r)),
      });
    }
    usage.list = list;
    if (usage.open && !by.has(usage.open)) usage.open = '';
    const T = list.reduce((t, g) => ({ aiN: t.aiN + g.aiN, aiC: t.aiC + g.aiC, scN: t.scN + g.scN, scC: t.scC + g.scC }), { aiN: 0, aiC: 0, scN: 0, scC: 0 });
    const range = usage.days === 1 ? 'Hari ini' : usage.days + ' hari terakhir';
    const chips = [[1, 'Hari ini'], [7, '7 hari'], [14, '14 hari'], [30, '30 hari']].map(([d, t]) => `<button data-act="use-days" data-v="${d}" class="${usage.days === d ? 'on' : ''}">${t}</button>`).join('');
    const mchips = [['cost', 'Biaya'], ['hit', 'Jumlah']].map(([v, t]) => `<button data-act="use-metric" data-v="${v}" class="${usage.metric === v ? 'on' : ''}">${t}</button>`).join('');
    // the chart: one stacked bar per email (AI + Scan), A-Z
    const val = (g) => usage.metric === 'cost' ? [g.aiC, g.scC] : [g.aiN, g.scN];
    const max = Math.max(1, ...list.map((g) => val(g)[0] + val(g)[1]));
    const fmt = (v) => usage.metric === 'cost' ? rp(v) : num(v);
    const bars = list.map((g) => {
      const [a, b] = val(g);
      return `<div style="display:grid;grid-template-columns:minmax(120px,32%) 1fr auto;gap:8px;align-items:center;margin:4px 0">
        <span style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span class="mono">${who(g.k)}</span> ${badges(g.k)}</span>
        <span style="display:flex;height:14px;border-radius:7px;overflow:hidden;background:var(--line)"><i style="display:block;width:${(a / max) * 100}%;background:#1E8A9D"></i><i style="display:block;width:${(b / max) * 100}%;background:#E0A100"></i></span>
        <span style="font-size:12px;font-weight:700;text-align:right">${fmt(a + b)}</span></div>`;
    }).join('');
    const legend = `<p class="hint"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#1E8A9D"></span> AI (catat pakai AI, chat, jualan, ikon) &nbsp; <span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#E0A100"></span> Scan (struk, kategori scan, mutasi)</p>`;
    lists().define('usage', {
      unit: 'akun', rows: () => usage.list,
      columns: [
        { label: 'Email', sort: 'k', cell: (g) => monoWho(g.k) },
        { label: 'Paket', sort: 'tier', cell: (g) => badges(g.k) },
        { label: 'AI hit', sort: 'aiN', cls: 'n', cell: (g) => num(g.aiN) },
        { label: 'AI biaya', sort: 'aiC', cls: 'n', cell: (g) => rp(g.aiC) },
        { label: 'Scan hit', sort: 'scN', cls: 'n', cell: (g) => num(g.scN) },
        { label: 'Scan biaya', sort: 'scC', cls: 'n', cell: (g) => rp(g.scC) },
        { label: 'Total', sort: 'total', cls: 'n', cell: (g) => `<b>${rp(g.total)}</b>` },
        { label: 'Terakhir', sort: 'last', cls: 'nw', cell: (g) => when(g.last) },
        { label: '', cls: 'n', cell: (g) => `<button class="btn sm sec" data-act="use-open" data-k="${esc(g.k)}">${usage.open === g.k ? 'Tutup' : 'Rincian'}</button>` },
      ],
      search: ['k'], searchPlaceholder: 'cari email',
      date: 'last', dateLabel: 'Terakhir dari',
      filters: [
        { key: 'paket', label: 'Paket', options: tierOptions('tier') },
        { key: 'label', label: 'Label', options: [['potential', 'Potensial'], ['loyal', 'Rajin'], ['gift', 'Gratis (hadiah)'], ['system', 'Uji/sistem']].map(([k, t]) => [k, t, [['eq', k, true]]]) },
      ],
      sort: 'k', desc: false, tools: unmaskTool, empty: list.length ? 'Tidak ada yang cocok.' : 'Belum ada pemakaian.',
    });
    const table = await lists().html('usage');
    const detail = await usageDetail();
    return `<h1>Pemakaian AI</h1><p class="sub">${range} (WIB). Per email A–Z; rincian tiap email terbaru di atas. Kurs Rp17.900 per USD. Panggilan pemanas cache tidak dihitung. Paket dan label (Gratis, Potensial, Rajin) selalu dari seluruh riwayat, bukan rentang ini.</p>
      <div class="ctl">${ctl('Rentang', seg(chips))}${ctl('Grafik', seg(mchips))}${ctl('Opsi', seg(`<button data-act="use-sys" class="${usage.hideSys ? 'on' : ''}">Sembunyikan akun uji/sistem</button><button data-act="unmask" class="${unmask ? 'on' : ''}">Tampilkan email</button>`))}</div>
      <div class="grid g3" style="margin-bottom:14px">
        <div class="card kpi"><div class="v">${num(T.aiN)} · ${rp(T.aiC)}</div><div class="l">AI (hit · biaya)</div></div>
        <div class="card kpi"><div class="v">${num(T.scN)} · ${rp(T.scC)}</div><div class="l">Scan (hit · biaya)</div></div>
        <div class="card kpi"><div class="v">${num(list.length)} · ${rp(T.aiC + T.scC)}</div><div class="l">Akun · total biaya</div></div>
      </div>
      <div class="card" style="margin-bottom:14px"><h3>Per email</h3>${table}${rows.length >= 20000 ? '<p class="hint">Dibatasi 20.000 panggilan terbaru.</p>' : ''}</div>
      <div id="use-detail">${detail}</div>
      <div class="card"><h3>${usage.metric === 'cost' ? 'Biaya' : 'Jumlah panggilan'} per email</h3>${legend}${bars || '<p class="hint">Belum ada pemakaian.</p>'}</div>`;
  }

  // the calls of the opened email, as their own list under the table
  async function usageDetail() {
    if (!usage.open) return '';
    lists().define('usagecalls', {
      unit: 'panggilan', rows: () => (usage.list.find((g) => g.k === usage.open) || { calls: [] }).calls,
      columns: [
        { label: 'Waktu', sort: 'created_at', cls: 'nw', cell: (c) => when(c.created_at) },
        { label: 'Fungsi', sort: 'edge_function', cell: (c) => esc(c.edge_function) },
        { label: 'Jenis', sort: 'kind', cell: (c) => (c.kind === 'scan' ? chip('am', 'Scan') : chip('bl', 'AI')) },
        { label: 'Biaya', sort: 'cost_idr', cls: 'n', cell: (c) => rp(c.cost_idr) },
      ],
      search: ['edge_function'], searchPlaceholder: 'cari fungsi',
      date: 'created_at',
      filters: [{ key: 'jenis', label: 'Jenis', options: [['ai', 'AI', [['eq', 'kind', 'ai']]], ['scan', 'Scan', [['eq', 'kind', 'scan']]]] }],
      sort: 'created_at', desc: true,
    });
    const list = await lists().html('usagecalls');
    return listCard(`Rincian <span class="mono">${who(usage.open)}</span>`, '', list, 'margin-bottom:14px');
  }
  async function usageOpen(k) {
    usage.open = usage.open === k ? '' : k;
    const box = $('#use-detail');
    if (!box) return;
    box.innerHTML = '';
    lists().refresh('usage'); // the button label
    if (!usage.open) return;
    if (lists().get('usagecalls')) await lists().set('usagecalls', { q: '', from: '', to: '', f: {} }); // first page for the new email
    box.innerHTML = await usageDetail();
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ------------------------------------------------------------------ Biaya AI
  const cost = { days: 7, fn: '', hideOwn: true, perDay: [] };
  async function pgBiaya() {
    // the per-day rows feed the totals too, so that list is paged in the browser; the others on the server
    const perDay = await rpc('admin_ai_cost_per_day', { p_days: cost.days, p_function: cost.fn || null });
    cost.perDay = perDay;
    lists().define('costday', {
      unit: 'hari', rows: () => cost.perDay,
      columns: [
        { label: 'Tanggal', sort: 'day', cls: 'nw', cell: (r) => esc(String(r.day).slice(0, 10)) },
        { label: 'Permintaan', sort: 'requests', cls: 'n', cell: (r) => num(r.requests) },
        { label: 'USD', sort: 'cost_usd', cls: 'n', cell: (r) => usd(r.cost_usd) },
        { label: 'Rupiah', sort: 'cost_idr', cls: 'n', cell: (r) => rp(r.cost_idr) },
      ],
      search: ['day'], searchPlaceholder: 'cari tanggal, mis. 2026-12',
      date: 'day', dateOnly: true,
      filters: [{ key: 'isi', label: 'Pemakaian', options: [['ada', 'Ada permintaan', [['gt', 'requests', 0]]], ['kosong', 'Tanpa permintaan', [['eq', 'requests', 0]]]] }],
      sort: 'day', desc: true, empty: 'Kosong.',
    });
    // these two come already summed over the range picked above, so they have no date column
    lists().define('costacc', {
      unit: 'akun', rpc: 'admin_ai_cost_per_account', args: () => ({ p_days: cost.days, p_function: cost.fn || null, p_hide_own: cost.hideOwn }),
      columns: [
        { label: 'Akun', sort: 'account_key', cell: (r) => monoWho(r.account_key) },
        { label: 'Panggilan', sort: 'calls', cls: 'n', cell: (r) => num(r.calls) },
        { label: 'Rata-rata USD', sort: 'avg_usd', cls: 'n', cell: (r) => usd(r.avg_usd) },
        { label: 'Rupiah', sort: 'cost_idr', cls: 'n', cell: (r) => rp(r.cost_idr) },
      ],
      search: ['account_key'], searchPlaceholder: 'cari email',
      filters: [{ key: 'biaya', label: 'Biaya', options: [1000, 10000, 50000].map((v) => [v, 'Minimal ' + rp(v), [['gte', 'cost_idr', v]]]) }],
      sort: 'cost_idr', desc: true, tie: 'account_key', tools: unmaskTool, empty: 'Kosong.',
    });
    lists().define('costprofit', {
      unit: 'akun', rpc: 'admin_account_profit', args: () => ({ p_days: cost.days }),
      columns: [
        { label: 'Akun', sort: 'account_key', cell: (r) => `${monoWho(r.account_key)}${r.is_gift ? ' ' + chip('am', 'Gratis') : ''}${r.is_system ? ' ' + chip('mu', 'Uji/sistem') : ''}` },
        { label: 'Paket', sort: 'subscription_type', cell: (r) => tierChip(r.subscription_type) },
        { label: 'Panggilan', sort: 'calls', cls: 'n', cell: (r) => num(r.calls) },
        { label: 'Biaya AI', sort: 'cost_idr', cls: 'n', cell: (r) => rp(r.cost_idr) },
        { label: 'Pendapatan bersih', sort: 'net_idr', cls: 'n', cell: (r) => (r.is_gift ? '-' : rp(r.net_idr)) },
        { label: 'Untung', sort: 'profit_idr', cls: 'n', cell: (r) => (r.is_gift ? 'Rp0' : `<span class="${Number(r.profit_idr) < 0 ? 'down' : 'up'}">${signedRp(r.profit_idr)}</span>`) },
      ],
      search: ['account_key'], searchPlaceholder: 'cari email',
      filters: [
        { key: 'paket', label: 'Paket', options: tierOptions('subscription_type') },
        { key: 'akun', label: 'Jenis akun', options: [['gratis', 'Gratis (hadiah)', [['is', 'is_gift', true]]], ['sistem', 'Uji/sistem', [['is', 'is_system', true]]], ['asli', 'Pelanggan asli', [['is', 'is_gift', false], ['is', 'is_system', false]]]] },
        { key: 'hasil', label: 'Hasil', options: [['rugi', 'Rugi', [['lt', 'profit_idr', 0]]], ['untung', 'Untung', [['gt', 'profit_idr', 0]]]] },
      ],
      sort: 'profit_idr', desc: false, tie: 'account_key', tools: unmaskTool, empty: 'Kosong.',
    });
    lists().define('costexp', {
      unit: 'panggilan', rpc: 'admin_expensive_calls', args: () => ({ p_min_idr: 20, p_limit: 100000 }),
      columns: [
        { label: 'Waktu', sort: 'created_at', cls: 'nw', cell: (r) => when(r.created_at) },
        { label: 'Akun', sort: 'account_key', cell: (r) => monoWho(r.account_key) },
        { label: 'Fungsi', sort: 'edge_function', cell: (r) => esc(r.edge_function) },
        { label: 'Cache', sort: 'cache_hit_ratio', cls: 'n', cell: (r) => (r.cache_hit_ratio == null ? '-' : Math.round(r.cache_hit_ratio * 100) + '%') },
        { label: 'Rupiah', sort: 'cost_idr', cls: 'n', cell: (r) => rp(r.cost_idr) },
      ],
      search: ['account_key', 'edge_function'], searchPlaceholder: 'cari email atau fungsi',
      date: 'created_at',
      filters: [{ key: 'fungsi', label: 'Fungsi', options: AI_FUNCTIONS.map((f) => [f, f, [['eq', 'edge_function', f]]]) }],
      sort: 'created_at', desc: true, tools: unmaskTool, empty: 'Tidak ada.',
    });
    const [dayList, accList, profitList, expList] = await Promise.all(['costday', 'costacc', 'costprofit', 'costexp'].map((id) => lists().html(id)));
    const chips = [[1, 'Hari ini'], [7, '7 hari'], [30, '30 hari'], [90, '90 hari']].map(([d, t]) => `<button data-act="cost-days" data-v="${d}" class="${cost.days === d ? 'on' : ''}">${t}</button>`).join('');
    const total = perDay.reduce((s, r) => s + Number(r.cost_idr), 0), reqs = perDay.reduce((s, r) => s + Number(r.requests), 0);
    const span = cost.days === 1 ? 'Hari ini' : cost.days + ' hari terakhir';
    return `<h1>Biaya AI</h1><p class="sub">Dari tabel panggilan AI. Semua akun dihitung, termasuk akun uji dan sistem. Kurs Rp17.900 per USD.</p>
      <div class="ctl">${ctl('Rentang', seg(chips))}${ctl('Fitur', `<select data-act="cost-fn"><option value="">Semua fitur</option>${['ai-chat', 'receipt-analyze', 'quick-add', 'scan', 'business-sale-parse'].map((f) => `<option ${cost.fn === f ? 'selected' : ''}>${f}</option>`).join('')}</select>`)}${ctl('Opsi', seg(`<button data-act="cost-own" class="${cost.hideOwn ? 'on' : ''}">Sembunyikan akun saya</button><button data-act="unmask" class="${unmask ? 'on' : ''}">Email penuh</button>`))}</div>
      <div class="grid g3" style="margin-bottom:14px"><div class="card kpi"><div class="v">${rp(total)}</div><div class="l">Biaya ${cost.days} hari</div></div><div class="card kpi"><div class="v">${num(reqs)}</div><div class="l">Permintaan</div></div><div class="card kpi"><div class="v">${reqs ? rp(total / reqs) : '-'}</div><div class="l">Rata-rata per permintaan</div></div></div>
      ${listCard('Per hari', span, dayList)}
      ${listCard('Per akun', `${span} (hari ini WIB tidak dipisah)`, accList, 'margin-top:14px')}
      ${listCard('Untung per akun', `${span}. Pendapatan bersih adalah perkiraan setelah potongan Google. Akun hadiah (gratis) tidak punya pendapatan, jadi untungnya Rp0 dan diberi tanda; biayanya tetap dihitung di total.`, profitList, 'margin-top:14px')}
      ${listCard('Panggilan mahal', 'Biaya ≥ Rp20 per panggilan, dari seluruh riwayat', expList, 'margin-top:14px')}`;
  }


  // ------------------------------------------------------------------ Keuangan
  async function aiBalance() {
    try {
      const { data: s2 } = await sb.auth.getSession();
      const res = await fetch(cfg.url + '/functions/v1/admin-ai-balance', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + s2.session.access_token, apikey: cfg.anonKey, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const j = await res.json().catch(() => ({}));
      return res.ok ? j : { error: j.error || String(res.status) };
    } catch (e) { return { error: e.message || String(e) }; }
  }
  async function ledgerList(id, kind) {
    lists().define(id, {
      unit: 'catatan', rpc: 'admin_ledger_list', args: () => ({ p_kind: kind }),
      columns: [
        { label: 'Tanggal', sort: 'at', cls: 'nw', cell: (l) => esc(String(l.at)) },
        { label: 'Catatan', sort: 'note', cell: (l) => esc(l.note || '') },
        { label: 'Jumlah', sort: 'amount_idr', cls: 'n', cell: (l) => rp(l.amount_idr) },
        { label: '', cls: 'n', cell: (l) => `<button class="btn sm sec" data-act="ledger-del" data-id="${esc(l.id)}">Hapus</button>` },
      ],
      search: ['note'], searchPlaceholder: 'cari catatan',
      date: 'at', dateOnly: true,
      filters: [{ key: 'jumlah', label: 'Jumlah', options: [['kecil', 'Di bawah Rp100.000', [['lt', 'amount_idr', 100000]]], ['besar', 'Rp100.000 ke atas', [['gte', 'amount_idr', 100000]]]] }],
      sort: 'at', desc: true, tie: 'id', empty: 'Belum ada catatan.',
    });
    return lists().html(id);
  }
  const ledgerForm = (kind, title, hint) => `<div class="card"><h3>${title}</h3><p class="hint">${hint}</p>
    <div class="row2"><div class="field"><label>Tanggal</label><input type="date" id="ld-${kind}" value="${esc(todayWib())}" max="${esc(todayWib())}"></div><div class="field"><label>Jumlah (Rp)</label><input id="la-${kind}" inputmode="numeric" placeholder="mis. 100000"></div></div>
    <div class="field"><label>Catatan (opsional)</label><input id="ln-${kind}" maxlength="120"></div>
    <button class="btn" data-act="ledger-add" data-kind="${kind}">Catat</button></div>`;

  async function pgKeuangan() {
    // all-time totals for the money rows: the one-time products are counted apart from the subscriptions
    const [f, bal, otAll] = await Promise.all([rpc('admin_finance_summary'), aiBalance(), rpc('admin_one_time_summary')]);
    otUi.fee = Number(otAll.fee_percent);
    const [ot, wdList, tpList] = await Promise.all([otSection(), ledgerList('ledger-wd', 'withdrawal'), ledgerList('ledger-ai', 'ai_topup')]);
    const gross = Number(f.gross) + Number(otAll.gross), fee = Number(f.fee) + Number(otAll.fee), net = Number(f.net) + Number(otAll.net);
    const profitAll = Number(f.profit) + Number(otAll.net), availAll = Number(f.available) + Number(otAll.net);
    const since = f.since ? new Date(f.since + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '—';
    const balCard = bal.error
      ? `<p class="hint">Saldo belum bisa diambil: ${esc(bal.error)}</p>`
      : (bal.balances || []).map((b) => `<div class="kpi"><div class="v">${esc(b.currency)} ${esc(b.total)}</div><div class="l">isi ulang ${esc(b.topped_up)} · bonus ${esc(b.granted)}${b.currency === 'USD' ? ' · sekitar ' + rp(Number(b.total) * 17900) : ''}</div></div>`).join('') + (bal.is_available ? '' : '<p class="warn">DeepSeek menyatakan saldo tidak cukup untuk memanggil API.</p>');
    const profitNeg = profitAll < 0;
    return `<h1>Keuangan</h1><p class="sub">Ringkasan sejak ${esc(since)} dan catatan uang masuk keluar yang kamu isi sendiri. Pendapatan langganan adalah perkiraan dari langganan Play; produk sekali beli ikut dari yang kamu catat.</p>
      <div class="grid g2" style="margin-bottom:14px">
        <div class="card"><h3>Saldo DeepSeek sekarang</h3><p class="hint">Diambil langsung dari DeepSeek lewat server, kunci tidak keluar dari server.</p>${balCard}<button class="btn sec sm" data-act="reload" style="margin-top:10px">Muat ulang</button></div>
        <div class="card"><h3>Modal AI</h3><div class="tablewrap"><table>
          <tr><td>Total modal AI yang kamu tambahkan</td><td class="n"><b>${rp(f.ai_topups)}</b></td></tr>
          <tr><td>Biaya AI terpakai sejak ${esc(since)} (semua akun)</td><td class="n">${rp(f.ai_cost)}</td></tr>
          <tr><td class="hint">Selisih ini hanya pembanding kasar: biaya dihitung dari catatan panggilan, saldo asli ada di kiri.</td><td class="n">${rp(Number(f.ai_topups) - Number(f.ai_cost))}</td></tr></table></div></div>
      </div>
      <div class="card" style="margin-bottom:14px"><h3>Ringkasan sepanjang waktu</h3><div class="tablewrap"><table>
        <tr><td>Langganan (perkiraan)</td><td class="n">${rp(f.gross)}</td></tr>
        <tr><td>Produk sekali beli (yang kamu catat)</td><td class="n">${rp(otAll.gross)}</td></tr>
        <tr><td><b>Pendapatan kotor</b></td><td class="n"><b>${rp(gross)}</b></td></tr>
        <tr><td>− Potongan Google ${num(f.fee_percent)}%</td><td class="n">${rp(fee)}</td></tr>
        <tr><td><b>Pendapatan bersih</b></td><td class="n"><b>${rp(net)}</b></td></tr>
        <tr><td>− Biaya AI semua akun</td><td class="n">${rp(f.ai_cost)}</td></tr>
        <tr><td class="hint">${chip('am', 'Gratis')} termasuk biaya akun hadiah ${rp(f.ai_cost_gift)} (pendapatannya Rp0, biayanya tetap dihitung)</td><td></td></tr>
        <tr><td><b>Estimasi keuntungan total</b></td><td class="n ${profitNeg ? 'down' : 'up'}"><b>${profitNeg ? '−' : ''}${rp(Math.abs(profitAll))}</b></td></tr>
        <tr><td>− Keuntungan yang sudah diambil</td><td class="n">${rp(f.withdrawn)}</td></tr>
        <tr><td><b>Keuntungan yang belum diambil</b></td><td class="n"><b>${availAll < 0 ? '−' : ''}${rp(Math.abs(availAll))}</b></td></tr></table></div></div>
      ${ot}
      <div class="grid g2">
        ${ledgerForm('withdrawal', 'Keuntungan diambil', 'Catat setiap kali kamu menarik keuntungan.')}
        ${ledgerForm('ai_topup', 'Tambah modal AI', 'Catat setiap kali kamu mengisi saldo DeepSeek.')}
      </div>
      ${listCard('Riwayat pengambilan', '', wdList, 'margin-top:14px')}
      ${listCard('Riwayat modal AI', '', tpList, 'margin-top:14px')}`;
  }
  // ------------------------------------------------------------------ Pendapatan per bulan (perkiraan)
  const monthName = (ym) => new Date(ym + '-01T00:00:00').toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
  const monthShort = (ym) => new Date(ym + '-01T00:00:00').toLocaleDateString('id-ID', { month: 'short' });
  async function pgPendapatan() {
    const d = await rpc('admin_revenue');
    const months = d.months || [];
    const subs = d.subs || {};
    const fee = Number(d.fee_percent);
    const cur = months[months.length - 1] || { gross: 0, net: 0, pro: 0, max: 0, matcha: 0, payments: 0 };
    const total = months.reduce((a, m) => a + Number(m.gross), 0);
    const items = months.map((m) => ({ v: Number(m.gross), lab: monthShort(m.month), aria: monthName(m.month) }));
    const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' jt' : n >= 1e3 ? Math.round(n / 1e3) + ' rb' : String(Math.round(n)));
    const detail = (its, i) => {
      const m = months[i];
      return `<b>${esc(monthName(m.month))}</b>: kotor ${rp(m.gross)} · bersih ${rp(m.net)}<br><span class="hint">Pro ${rp(m.pro)} · Max ${rp(m.max)} · Matcha ${rp(m.matcha)} · ${num(m.payments)} pembayaran langganan</span>`;
    };
    const cols = [['pro_baru', 'Pro baru'], ['pro_perpanjangan', 'Pro perpanjangan'], ['pro_tahunan', 'Pro tahunan'],
      ['max_baru', 'Max baru'], ['max_perpanjangan', 'Max perpanjangan'], ['max_tahunan', 'Max tahunan'],
      ['matcha_kecil', 'Matcha kecil'], ['matcha_sedang', 'Matcha sedang'], ['matcha_besar', 'Matcha besar'], ['matcha_lain', 'Matcha lain']];
    const used = cols.filter(([k]) => months.some((m) => m.detail && m.detail[k]));
    const cell = (m, k) => { const x = m.detail && m.detail[k]; return x ? `<td class="n"><b>${num(x.n)}</b>${sub(rp(x.rp))}</td>` : '<td class="n"><span class="hint">-</span></td>'; };
    const rows = months.slice().reverse().map((m) => `<tr><td>${esc(monthName(m.month))}</td>${used.map(([k]) => cell(m, k)).join('')}<td class="n"><b>${rp(m.gross)}</b></td><td class="n">${rp(m.net)}</td></tr>`).join('');
    const all = d.all_time || { gross: 0, net: 0, detail: {}, payments: 0 };
    const totalRow = `<tr><td><b>Total</b></td>${used.map(([k]) => cell({ detail: all.detail }, k)).join('')}<td class="n"><b>${rp(all.gross)}</b></td><td class="n"><b>${rp(all.net)}</b></td></tr>`;
    const head = `<tr><th>Bulan</th>${used.map(([, t]) => `<th class="n">${esc(t)}</th>`).join('')}<th class="n">Total kotor</th><th class="n">Total bersih</th></tr>`;
    const recorded = Number(d.recorded_payments);
    return `<h1>Pendapatan</h1>
      <p class="sub">Perkiraan, bukan laporan Play. Dihitung dari data langganan di Artosku, bukan dari angka resmi Google Play Console.</p>
      <div class="grid g4" style="margin-bottom:14px">
        <div class="card kpi"><div class="v">${rp(cur.gross)}</div><div class="l">Kotor bulan ini</div><div class="d">bersih sekitar ${rp(cur.net)}</div></div>
        <div class="card kpi"><div class="v">${num(subs.active)}</div><div class="l">Pelanggan aktif</div><div class="d">akun dengan langganan berjalan</div></div>
        <div class="card kpi"><div class="v">${num(subs.on_hold)}</div><div class="l">Tertahan (ON_HOLD)</div><div class="d">pembayaran gagal, belum berhenti</div></div>
        <div class="card kpi"><div class="v">${num(subs.canceled)}</div><div class="l">Dibatalkan</div><div class="d">${num(subs.canceled_running)} masih berjalan sampai habis</div></div>
      </div>
      <div class="grid g2" style="margin-bottom:14px">
        <div class="card kpi"><div class="v">${rp(all.gross)}</div><div class="l">Total semua waktu (kotor)</div><div class="d">bersih sekitar ${rp(all.net)} · ${num(all.payments)} pembayaran langganan</div></div>
        <div class="card kpi"><div class="v">${rp(cur.gross)}</div><div class="l">Total bulan ini (kotor)</div><div class="d">bersih sekitar ${rp(cur.net)} · Pro ${rp(cur.pro)} · Max ${rp(cur.max)} · Matcha ${rp(cur.matcha)}</div></div>
      </div>
      <div class="card" style="margin-bottom:14px"><h3>Pendapatan kotor per bulan (12 bulan)</h3>
        <p class="hint">Total 12 bulan terakhir ${rp(total)}. Ketuk batang untuk rincian Pro, Max, dan Matcha.</p>
        ${chart('revenue', items, short, detail)}</div>
      <div class="card" style="margin-bottom:14px"><h3>Per bulan: jumlah pembayaran dan totalnya</h3><p class="hint">Baru = pembayaran pertama langganan bulanan (harga perkenalan untuk pelanggan baru). Perpanjangan = bulan kedua dan seterusnya. Tahunan = satu pembayaran setahun.</p><div class="tablewrap"><table>
        ${head}${rows}${totalRow}</table></div></div>
      <div class="card"><h3>Cara menghitung</h3>
        <p class="hint" style="line-height:1.55">Setiap langganan asli (bukan uji coba) dihitung bayar di tanggal dibuatnya, lalu tiap periode berikutnya (bulanan tiap bulan, tahunan setahun sekali) selama periode itu sudah lewat dan tercakup sampai tanggal berakhir. Langganan yang tertahan atau dalam masa tenggang hanya dihitung pembayaran pertamanya. Pembayaran pertama pelanggan bulanan baru memakai harga perkenalan. Harga Pro dan Max diambil dari pengaturan di <a href="#rilis">Rilis dan pengaturan</a>, bukan dari halaman ini. Traktir Matcha diambil dari yang kamu catat tangan di <a href="#keuangan">Keuangan</a>: aplikasi tidak melaporkan pembelian Matcha ke server, jadi pembelian yang belum kamu catat belum ada di sini. Bersih = kotor dikurangi potongan Google ${num(fee)}% (pengaturan yang sama). Belum termasuk pajak, pengembalian dana, dan perubahan harga di masa lalu. Bulan memakai kalender WIB.</p>
        <p class="hint" style="line-height:1.55;margin-bottom:0">${recorded > 0 ? `Sejak pencatatan dimulai, ${num(recorded)} pembayaran sudah tercatat satu per satu dari Google dan dipakai menggantikan perkiraan untuk pembayaran itu.` : 'Pencatatan tiap pembayaran dari Google sudah aktif; angka di atas masih memakai perkiraan sampai ada perpanjangan yang tercatat.'}</p></div>`;
  }
  async function ledgerAdd(kind) {
    const amount = Number(String($('#la-' + kind).value).replace(/[^0-9]/g, ''));
    if (!amount) return fail('Isi jumlahnya.');
    try {
      await rpc('admin_ledger_add', { p_kind: kind, p_at: $('#ld-' + kind).value || null, p_amount: amount, p_note: $('#ln-' + kind).value });
      toast('Tercatat.'); route();
    } catch (e) { fail(e); }
  }
  async function ledgerDel(id) {
    if (!confirm('Hapus catatan ini?')) return;
    try { await rpc('admin_ledger_delete', { p_id: Number(id) }); toast('Dihapus.'); route(); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ Produk sekali beli (Traktir Matcha, dicatat tangan)
  const OT_PRODUCTS = [['matcha_kecil', 'Matcha kecil'], ['matcha_sedang', 'Matcha sedang'], ['matcha_besar', 'Matcha besar']];
  const otName = (id) => (OT_PRODUCTS.find((p) => p[0] === id) || [id, id])[1];
  const otUi = { rows: {}, fee: 15, turn: 0 };
  const wibLocal = (iso) => (iso ? new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(0, 16) : '');
  const moneyIn = (n, cur) => (cur === 'IDR' ? rp(n) : cur + ' ' + Number(n).toLocaleString('id-ID', { maximumFractionDigits: 2 }));
  // the totals follow what the list shows (search, dates, filters): they add up every matching row
  async function otTotals() {
    try {
      const rows = await lists().all('onetime');
      const gross = rows.reduce((a, p) => a + Number(p.amount_idr || 0), 0);
      const other = rows.filter((p) => p.amount_idr == null).length;
      return `<b>${num(rows.length)}</b> pembelian · kotor <b>${rp(gross)}</b> · bersih setelah potongan ${num(otUi.fee)}% <b>${rp(gross * (1 - otUi.fee / 100))}</b>${other ? ` · ${chip('am', num(other) + ' pembelian mata uang lain tidak dihitung')}` : ''}`;
    } catch (e) { return `<span class="down">Total belum bisa dihitung: ${esc(e.message || e)}</span>`; }
  }
  async function otPaint() {
    const mine = ++otUi.turn;
    const html = await otTotals();
    const box = $('#ot-sum');
    if (box && mine === otUi.turn) box.innerHTML = html;
  }
  async function otSection() {
    lists().define('onetime', {
      unit: 'pembelian', rpc: 'admin_one_time_list', args: () => ({}),
      columns: [
        { label: 'Tanggal', sort: 'purchased_at', cell: (p) => `${when(p.purchased_at)}${p.note ? sub(esc(p.note)) : ''}` },
        { label: 'Produk', sort: 'product_id', cell: (p) => `<b>${esc(otName(p.product_id))}</b>${p.order_id ? sub(`<span class="mono pm">${esc(p.order_id)}</span>`) : ''}` },
        { label: 'Pembeli', sort: 'account_email', cell: (p) => esc(p.account_email || '-') },
        { label: 'Jumlah', sort: 'amount_idr', cls: 'n', title: 'Urutkan menurut nilai rupiah', cell: (p) => esc(moneyIn(p.amount, p.currency)) },
        { label: '', cls: 'n', cell: (p) => `<button class="btn sm sec" data-act="ot-edit" data-id="${esc(p.id)}">Ubah</button> <button class="btn sm sec" data-act="ot-del" data-id="${esc(p.id)}">Hapus</button>` },
      ],
      search: ['product_id', 'account_email', 'order_id', 'note'], searchPlaceholder: 'cari email, order id, catatan',
      date: 'purchased_at',
      filters: [
        { key: 'produk', label: 'Produk', options: [...OT_PRODUCTS.map(([k, t]) => [k, t, [['eq', 'product_id', k]]]), ['lain', 'Lainnya', OT_PRODUCTS.map(([k]) => ['neq', 'product_id', k])]] },
        { key: 'uang', label: 'Mata uang', options: [['IDR', 'IDR', [['eq', 'currency', 'IDR']]], ['USD', 'USD', [['eq', 'currency', 'USD']]], ['lain', 'Lainnya', [['neq', 'currency', 'IDR'], ['neq', 'currency', 'USD']]]] },
      ],
      sort: 'purchased_at', desc: true, tie: 'id', empty: 'Belum ada.',
      tools: '<button class="btn sm" data-act="ot-edit" data-id="">Tambah</button>',
      onRows: (rows) => { for (const p of rows) otUi.rows[p.id] = p; if ($('#ot-sum')) otPaint(); },
    });
    const list = await lists().html('onetime');
    const totals = await otTotals();
    return `<div class="card" style="margin-bottom:14px"><h3>Produk sekali beli</h3>
      <p class="hint">Traktir Matcha dan produk sekali beli lain dari Google Play. Aplikasi belum mengirim pembelian ini ke server, jadi catat sendiri dari daftar pesanan Play Console. Dihitung terpisah dari langganan.</p>
      <p id="ot-sum" style="margin:0 0 10px">${totals}</p>
      ${list}</div>`;
  }
  function otEdit(el) {
    const p = el.dataset.id ? otUi.rows[el.dataset.id] : null;
    const known = p && OT_PRODUCTS.some((x) => x[0] === p.product_id);
    const sel = p ? (known ? p.product_id : 'lain') : 'matcha_kecil';
    const nowWib = wibLocal(new Date().toISOString());
    openModal(`<h3 style="margin:0 0 6px">${p ? 'Ubah pembelian' : 'Tambah pembelian'}</h3>
      <div class="field"><label>Produk</label><select id="ot-prod">${OT_PRODUCTS.map((x) => `<option value="${x[0]}" ${sel === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}<option value="lain" ${sel === 'lain' ? 'selected' : ''}>Lainnya</option></select></div>
      <div class="field"><label>Kalau lainnya: id produk</label><input id="ot-other" value="${esc(p && !known ? p.product_id : '')}" placeholder="mis. matcha_raksasa"></div>
      <div class="field"><label>Tanggal dan jam (WIB)</label><input id="ot-at" type="datetime-local" value="${esc(p ? wibLocal(p.purchased_at) : nowWib)}"></div>
      <div class="row2"><div class="field"><label>Jumlah</label><input id="ot-amt" inputmode="decimal" value="${p ? esc(p.amount) : ''}" placeholder="mis. 1.99"></div>
      <div class="field"><label>Mata uang</label><input id="ot-cur" value="${esc(p ? p.currency : 'USD')}" maxlength="3"></div></div>
      <div class="field"><label>Email pembeli (opsional)</label><input id="ot-email" value="${esc(p ? p.account_email || '' : '')}"></div>
      <div class="field"><label>Order id (opsional, mis. GPA.1234-5678)</label><input id="ot-order" value="${esc(p ? p.order_id || '' : '')}"></div>
      <div class="field"><label>Catatan (opsional)</label><input id="ot-note" value="${esc(p ? p.note || '' : '')}"></div>
      <p class="hint">USD dihitung Rp17.900 per dolar; mata uang selain IDR dan USD dicatat tetapi belum ikut total.</p>
      <div class="actions"><button class="btn sec" data-act="close">Batal</button><button class="btn" data-act="ot-save" data-id="${esc(el.dataset.id || '')}">Simpan</button></div>`);
  }
  async function otSave(id) {
    try {
      const sel = $('#ot-prod').value;
      const product = sel === 'lain' ? $('#ot-other').value.trim() : sel;
      const amount = Number(String($('#ot-amt').value).replace(',', '.'));
      if (!product) throw new Error('Isi produknya.');
      if (!(amount > 0)) throw new Error('Isi jumlahnya.');
      const at = $('#ot-at').value;
      const args = { p_product_id: product, p_purchased_at: at ? new Date(at + ':00+07:00').toISOString() : null, p_amount: amount, p_currency: $('#ot-cur').value.trim() || 'USD', p_email: $('#ot-email').value, p_order_id: $('#ot-order').value, p_note: $('#ot-note').value };
      if (id) await rpc('admin_one_time_update', { p_id: id, ...args }); else await rpc('admin_one_time_add', args);
      closeModal(); toast('Pembelian disimpan.'); route();
    } catch (e) { fail(e); }
  }
  async function otDel(id) {
    if (!confirm('Hapus pembelian ini?')) return;
    try { await rpc('admin_one_time_delete', { p_id: id }); toast('Dihapus.'); route(); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ Kuota AI
  async function pgKuota() {
    return `<h1>Kuota AI</h1><p class="sub">Reset pemakaian harian. Aksi yang mengubah banyak akun minta konfirmasi dan dicatat di riwayat.</p>
      <div class="grid g2">
        <div class="card"><h3>Reset satu akun</h3><p class="hint">Pemakaian harian akun itu jadi 0.</p><div class="field"><label>Akun</label><input id="qemail" placeholder="email lengkap"></div><button class="btn" data-act="quota-one">Reset akun ini</button></div>
        <div class="card"><h3>Reset semua user</h3><p class="hint">Pemakaian akun dan perangkat semua orang jadi 0.</p><div class="warn">Memengaruhi semua akun. Butuh ketik RESET.</div><button class="btn dng" data-act="quota-all">Reset semua…</button></div>
      </div>`;
  }
  async function quotaOne() {
    const email = $('#qemail').value.trim();
    if (!email.includes('@')) return fail('Isi email lengkap.');
    if (!confirm('Reset kuota ' + email + '?')) return;
    try { const n = await rpc('admin_reset_quota_account', { p_email: email }); toast(n ? 'Kuota direset.' : 'Akun tidak ditemukan di tabel kuota.', !n); } catch (e) { fail(e); }
  }
  function quotaAllModal() {
    openModal(`<h3 style="margin:0 0 6px">Reset kuota AI semua user?</h3><p class="hint" style="line-height:1.5">Pemakaian harian SEMUA akun dan perangkat jadi 0. Tidak bisa dibatalkan. Ketik <b>RESET</b> untuk lanjut.</p>
      <input id="qconfirm" style="width:100%;margin-bottom:12px" placeholder="RESET" autocomplete="off">
      <div class="actions"><button class="btn sec" data-act="close">Batal</button><button class="btn dng" data-act="quota-all-do">Reset</button></div>`);
  }
  async function quotaAllDo() {
    try { const r = await rpc('admin_reset_quota_all', { p_confirm: $('#qconfirm').value.trim() }); closeModal(); toast(`Direset: ${r.accounts} akun, ${r.devices} perangkat.`); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ Promo (kuota AI tambahan untuk Free)
  const wibDate = (iso) => (iso ? new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(0, 10) : '');
  const wibEnd = (v) => (v ? new Date(v + 'T23:59:00+07:00').toISOString() : null);
  const wibStart = (v) => (v ? new Date(v + 'T00:00:00+07:00').toISOString() : null);
  async function pgPromo() {
    lists().define('promos', {
      unit: 'promo', rpc: 'admin_user_promos', args: () => ({ p_q: '' }),
      columns: [
        { label: 'Akun', sort: 'account_key', cell: (p) => `<b>${esc(p.account_key)}</b>${p.note ? sub(esc(p.note)) : ''}` },
        { label: 'Tambahan', sort: 'amount', cls: 'n', cell: (p) => '+' + num(p.amount) },
        { label: 'Berakhir', sort: 'expires_at', cls: 'nw', cell: (p) => (p.expires_at ? when(p.expires_at) : 'tanpa batas') },
        { label: 'Dibuat', sort: 'created_at', cls: 'nw', cell: (p) => when(p.created_at) },
        { label: 'Status', sort: 'active', cell: (p) => (p.active ? chip('gr', 'Aktif') : (p.enabled ? chip('am', 'Berakhir') : chip('red', 'Mati'))) },
        { label: '', cls: 'n', cell: (p) => `<button class="btn sm sec" data-act="promo-edit" data-id="${esc(p.id)}" data-email="${esc(p.account_key)}" data-amount="${esc(p.amount)}" data-exp="${esc(wibDate(p.expires_at))}" data-en="${p.enabled ? 1 : 0}" data-note="${esc(p.note || '')}">Ubah</button>` },
      ],
      search: ['account_key', 'note'], searchPlaceholder: 'cari email atau catatan',
      date: 'created_at', dateLabel: 'Dibuat dari',
      filters: [{ key: 'status', label: 'Status', options: [['aktif', 'Aktif', [['is', 'active', true]]], ['berakhir', 'Berakhir', [['is', 'enabled', true], ['is', 'active', false]]], ['mati', 'Mati', [['is', 'enabled', false]]]] }],
      sort: 'created_at', desc: true, tie: 'id', empty: 'Belum ada.',
      tools: '<button class="btn sm" data-act="promo-edit" data-id="">Tambah</button><button class="btn sm sec" data-act="promo-bulk">Ubah banyak</button>',
    });
    const [st, list] = await Promise.all([rpc('admin_promo_settings'), lists().html('promos')]);
    return `<h1>Promo</h1><p class="sub">Kuota AI tambahan untuk akun Free (dasarnya ${st.free_base} per hari). Promo pengguna baru menggantikan promo umum selama berlaku, tidak ditumpuk. Setiap perubahan tercatat di log admin.</p>
      <div class="grid g2">
        <div class="card"><h3>Promo umum</h3><p class="hint">Untuk semua akun Free.</p>
          <div class="row2"><div class="field"><label>Tambahan per hari</label><input id="pg-amt" inputmode="numeric" value="${st.global_amount}"></div>
          <div class="field"><label>Berakhir (tanggal, 23:59 WIB)</label><input id="pg-until" type="date" value="${esc(wibDate(st.global_until))}"></div></div>
          <div class="field"><label>Menyala</label><span class="switch ${st.global_enabled ? 'on' : ''}" id="pg-en" data-act="promo-sw"></span></div>
          <button class="btn" data-act="promo-global">Simpan</button></div>
        <div class="card"><h3>Promo pengguna baru</h3><p class="hint">Akun yang dibuat sejak tanggal di bawah dapat tambahan selama beberapa hari sejak daftar.</p>
          <div class="row2"><div class="field"><label>Tambahan per hari</label><input id="pn-amt" inputmode="numeric" value="${st.new_user_amount}"></div>
          <div class="field"><label>Lama (hari)</label><input id="pn-days" inputmode="numeric" value="${st.new_user_days}"></div></div>
          <div class="field"><label>Berlaku untuk akun sejak (tanggal, 00:00 WIB)</label><input id="pn-since" type="date" value="${esc(wibDate(st.new_user_since))}"></div>
          <button class="btn" data-act="promo-new">Simpan</button></div>
      </div>
      ${listCard('Promo per pengguna', 'Kalau satu akun punya beberapa yang aktif, yang terbesar dipakai.', list, 'margin-top:14px')}`;
  }
  function promoNum(id, max) {
    const n = parseInt($(id).value, 10);
    if (!(n >= 0 && n <= max)) throw new Error('Angka tidak sah.');
    return n;
  }
  async function promoGlobalSave() {
    try {
      const amount = promoNum('#pg-amt', 1000);
      await rpc('admin_set_global_promo', { p_amount: amount, p_until: wibEnd($('#pg-until').value), p_enabled: $('#pg-en').classList.contains('on') });
      toast('Promo umum disimpan.'); route();
    } catch (e) { fail(e); }
  }
  async function promoNewSave() {
    try {
      const amount = promoNum('#pn-amt', 1000), days = promoNum('#pn-days', 365);
      if (days < 1) throw new Error('Lama minimal 1 hari.');
      const since = wibStart($('#pn-since').value);
      if (!since) throw new Error('Isi tanggal mulai.');
      if (!confirm('Simpan promo pengguna baru? Akun yang dibuat sejak tanggal itu langsung ikut.')) return;
      await rpc('admin_set_new_user_promo', { p_amount: amount, p_days: days, p_since: since });
      toast('Promo pengguna baru disimpan.'); route();
    } catch (e) { fail(e); }
  }
  function promoEdit(el) {
    const isNew = !el.dataset.id;
    openModal(`<h3 style="margin:0 0 6px">${isNew ? 'Tambah promo pengguna' : 'Ubah promo pengguna'}</h3>
      <div class="field"><label>Email akun</label><input id="pu-email" value="${esc(el.dataset.email || '')}" ${isNew ? '' : 'disabled'}></div>
      <div class="row2"><div class="field"><label>Tambahan per hari</label><input id="pu-amt" inputmode="numeric" value="${esc(el.dataset.amount || '10')}"></div>
      <div class="field"><label>Berakhir (tanggal, 23:59 WIB)</label><input id="pu-exp" type="date" value="${esc(el.dataset.exp || '')}"></div></div>
      <div class="field"><label>Catatan</label><input id="pu-note" value="${esc(el.dataset.note || '')}"></div>
      <div class="field"><label>Menyala</label><span class="switch ${isNew || el.dataset.en === '1' ? 'on' : ''}" id="pu-en" data-act="promo-sw"></span></div>
      <div class="actions"><button class="btn sec" data-act="close">Batal</button><button class="btn" data-act="promo-user-save" data-id="${esc(el.dataset.id || '')}">Simpan</button></div>`);
  }
  async function promoUserSave(id) {
    try {
      const amount = promoNum('#pu-amt', 1000);
      await rpc('admin_set_user_promo', { p_id: id || null, p_email: $('#pu-email').value.trim(), p_amount: amount, p_expires: wibEnd($('#pu-exp').value), p_enabled: $('#pu-en').classList.contains('on'), p_note: $('#pu-note').value });
      closeModal(); toast('Promo disimpan.'); route();
    } catch (e) { fail(e); }
  }
  function promoBulk() {
    openModal(`<h3 style="margin:0 0 6px">Ubah banyak akun</h3>
      <div class="field"><label>Email (satu per baris, atau dipisah koma)</label><textarea id="pb-list" rows="5"></textarea></div>
      <div class="field"><label>Aksi</label><select id="pb-act"><option value="set">Beri atau ganti promo</option><option value="extend">Perpanjang promo yang aktif</option><option value="disable">Matikan promonya</option></select></div>
      <div class="row2"><div class="field"><label>Tambahan per hari (beri)</label><input id="pb-amt" inputmode="numeric" value="10"></div>
      <div class="field"><label>Berakhir (beri, 23:59 WIB)</label><input id="pb-exp" type="date"></div></div>
      <div class="field"><label>Tambah hari (perpanjang)</label><input id="pb-days" inputmode="numeric" value="7"></div>
      <p class="hint">Tercatat di log admin. Akun yang tidak ada dilewati.</p>
      <div class="actions"><button class="btn sec" data-act="close">Batal</button><button class="btn" data-act="promo-bulk-save">Jalankan</button></div>`);
  }
  async function promoBulkSave() {
    try {
      const emails = $('#pb-list').value.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
      if (!emails.length) throw new Error('Isi minimal satu email.');
      const action = $('#pb-act').value;
      if (!confirm(`Jalankan "${action}" untuk ${emails.length} akun?`)) return;
      const n = await rpc('admin_bulk_user_promo', { p_emails: emails, p_action: action, p_amount: parseInt($('#pb-amt').value, 10) || 0, p_expires: wibEnd($('#pb-exp').value), p_days: parseInt($('#pb-days').value, 10) || 0 });
      closeModal(); toast(`${n} akun diubah.`); route();
    } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ Akses Claude (tier, promo Pro, saklar tulis)
  const wibFromLocal = (v) => (v ? new Date(v + ':00+07:00').toISOString() : null);
  const wibText = (iso) => new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/\./g, ':');
  async function pgClaude() {
    const st = await rpc('admin_mcp_access');
    const has = (t) => st.tiers.includes(t);
    const now = st.promo_active
      ? `Pro boleh sampai ${esc(wibText(st.promo_until))} WIB`
      : (st.promo_until ? `Promo Pro sudah berakhir (${esc(wibText(st.promo_until))} WIB)` : 'Promo tidak aktif');
    const who = st.tiers.map((t) => t[0].toUpperCase() + t.slice(1)).join(' + ');
    return `<h1>Akses Claude</h1><p class="sub">Siapa yang boleh memakai connector Claude, promo Pro, dan saklar tulis. Server memakai jam servernya setiap panggilan. Akun Pro yang sudah tersambung tidak dicabut saat promo berakhir: hanya tool-nya yang ditolak. Setiap perubahan tercatat di log admin.</p>
      <div class="card"><h3>Status sekarang</h3>
        <p>Tier yang boleh: <b>${esc(who)}</b>. ${now}. ${st.write_enabled ? 'Claude boleh menulis.' : '<b>Claude hanya bisa membaca.</b>'}</p></div>
      <div class="card"><h3>Pengaturan</h3>
        <div class="field"><label>Tier yang boleh</label>
          <label style="display:inline-flex;gap:6px;margin-right:16px"><input type="checkbox" id="cl-pro" ${has('pro') ? 'checked' : ''}> Pro</label>
          <label style="display:inline-flex;gap:6px"><input type="checkbox" id="cl-max" ${has('max') ? 'checked' : ''}> Max</label></div>
        <div class="field"><label>Promo Pro berakhir (tanggal dan jam, WIB)</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><input id="cl-until" type="datetime-local" value="${esc(st.promo_active ? wibLocal(st.promo_until) : '')}"><button class="btn sm sec" data-act="claude-clear">Hapus promo</button></div>
          <p class="hint">Selama sebelum waktu ini, Pro boleh walaupun tidak dicentang di atas. Kosong: tidak ada promo.</p></div>
        <div class="field"><label>Claude boleh menulis</label><span class="switch ${st.write_enabled ? 'on' : ''}" id="cl-write" data-act="promo-sw"></span>
          <p class="hint">Mati: Claude hanya membaca. Semua tool tulis ditolak dengan pesan yang jelas.</p></div>
        <button class="btn" data-act="claude-save">Simpan</button></div>`;
  }
  async function claudeSave() {
    try {
      const tiers = [$('#cl-pro').checked && 'pro', $('#cl-max').checked && 'max'].filter(Boolean);
      if (!tiers.length) throw new Error('Pilih minimal satu tier.');
      const until = wibFromLocal($('#cl-until').value);
      if (until && new Date(until) <= new Date()) throw new Error('Akhir promo harus di masa depan (atau kosongkan).');
      const write = $('#cl-write').classList.contains('on');
      if (!confirm(`Simpan? Tier: ${tiers.join(' + ')}. ${until ? 'Promo Pro sampai ' + wibText(until) + ' WIB.' : 'Tanpa promo.'} Claude ${write ? 'boleh menulis' : 'hanya membaca'}.`)) return;
      await rpc('admin_set_mcp_access', { p_tiers: tiers, p_promo_until: until, p_write_enabled: write });
      toast('Akses Claude disimpan.'); route();
    } catch (e) { fail(e); }
  }
  async function claudeClear() {
    try {
      const st = await rpc('admin_mcp_access');
      if (!confirm('Hapus promo Pro? Pro yang tidak dicentang langsung ditolak.')) return;
      await rpc('admin_set_mcp_access', { p_tiers: st.tiers, p_promo_until: null, p_write_enabled: st.write_enabled });
      toast('Promo dihapus.'); route();
    } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ Pengaman sinkron (kuota, batas kecepatan, akun yang kena batas)
  const MB = (b) => (b / 1048576).toFixed(1) + ' MB';
  // these rows arrive inside two JSON answers, so the lists page them in the browser
  let sy = { largest: [], writers: [], hits: [], wallets: [], accounts: [] };
  const hitGroup = (k) => (/^sync_quota/.test(k) ? 'kuota' : /^content_/.test(k) ? 'isi' : /^(push|replace)_/.test(k) ? 'kecepatan' : /^shared_/.test(k) ? 'bersama' : 'lain');
  const fullFilter = { key: 'isi', label: 'Terpakai', options: [['penuh', 'Penuh (100% ke atas)', [['gte', 'percent', 100]]], ['hampir', 'Di bawah 100%', [['lt', 'percent', 100]]]] };
  async function pgSinkron() {
    // 100 is the most these two functions give per list
    const [o, s] = await Promise.all([rpc('admin_sync_overview', { p_limit: 100 }), rpc('admin_shared_wallet_watch', { p_limit: 100 })]);
    sy = { largest: o.largest, writers: o.writers_today, hits: o.hits.map((x) => ({ ...x, group: hitGroup(String(x.kind)) })), wallets: s.wallets, accounts: s.accounts };
    const email = { label: 'Akun', sort: 'email', cell: (x) => `<b>${esc(x.email)}</b>` };
    const count = (label, col) => ({ label, sort: col, cls: 'n', cell: (x) => num(x[col]) });
    const byEmail = { search: ['email'], searchPlaceholder: 'cari email' };
    lists().define('sy-big', {
      unit: 'akun', rows: () => sy.largest, ...byEmail,
      columns: [
        { ...email, cell: (x) => `<b>${esc(x.email)}</b>${sub(esc(x.tier))}` },
        { label: 'Baris hidup', sort: 'live_rows', cls: 'n', cell: (x) => `${num(x.live_rows)} (${num(x.rows_percent)}%)` },
        count('Total (tombstone)', 'total_rows'),
        { label: 'Ukuran', sort: 'bytes', cls: 'n', cell: (x) => `${MB(x.bytes)} (${num(x.bytes_percent)}%)` },
      ],
      filters: [{ key: 'paket', label: 'Paket', options: tierOptions('tier') }],
      sort: 'bytes', desc: true, empty: 'Belum ada.',
      tools: '<button class="btn sm sec" data-act="sync-recount">Hitung ulang semua penghitung</button>',
    });
    lists().define('sy-write', {
      unit: 'akun', rows: () => sy.writers, ...byEmail,
      columns: [email, count('Baris', 'rows'), count('Dorong', 'push_rows'), count('Pindah/pulihkan', 'replace_rows'), count('Claude', 'claude_rows')],
      filters: [{ key: 'jenis', label: 'Jenis', options: [['dorong', 'Ada dorong', [['gt', 'push_rows', 0]]], ['pindah', 'Ada pindah/pulihkan', [['gt', 'replace_rows', 0]]], ['claude', 'Ada Claude', [['gt', 'claude_rows', 0]]]] }],
      sort: 'rows', desc: true, empty: 'Belum ada.',
    });
    lists().define('sy-hit', {
      unit: 'kejadian', rows: () => sy.hits,
      columns: [
        { label: 'Waktu', sort: 'at', cls: 'nw', cell: (x) => when(x.at) },
        email,
        { label: 'Jenis', sort: 'kind', cell: (x) => esc(x.kind) },
        { label: 'Keterangan', sort: 'detail', cell: (x) => `<span class="hint">${esc(x.detail || '')}</span>` },
      ],
      search: ['email', 'kind', 'detail'], searchPlaceholder: 'cari email, jenis, keterangan',
      date: 'at',
      filters: [{ key: 'jenis', label: 'Jenis', options: [['kuota', 'Kuota penuh'], ['isi', 'Isi melanggar batas'], ['kecepatan', 'Kecepatan'], ['bersama', 'Wallet bersama'], ['lain', 'Lainnya']].map(([k, t]) => [k, t, [['eq', 'group', k]]]) }],
      sort: 'at', desc: true, empty: 'Tidak ada.',
    });
    lists().define('sy-wallet', {
      unit: 'wallet', rows: () => sy.wallets,
      columns: [
        { label: 'Pemilik', sort: 'owner', cell: (x) => `<b>${esc(x.owner || '-')}</b>${sub(`<span class="mono">${esc(x.shared_wallet_id)}</span>`)}` },
        count('Anggota', 'members'),
        { label: 'Catatan', sort: 'rows', cls: 'n', cell: (x) => `${num(x.rows)} (${num(x.percent)}%)` },
      ],
      search: ['owner', 'shared_wallet_id'], searchPlaceholder: 'cari pemilik atau id wallet',
      filters: [fullFilter],
      sort: 'rows', desc: true, empty: 'Tidak ada.',
    });
    lists().define('sy-shared', {
      unit: 'akun', rows: () => sy.accounts, ...byEmail,
      columns: [email, { label: 'Catatan di semua wallet bersama', sort: 'rows', cls: 'n', cell: (x) => `${num(x.rows)} (${num(x.percent)}%)` }],
      filters: [fullFilter],
      sort: 'rows', desc: true, empty: 'Tidak ada akun di atas batas pantau.',
    });
    const [big, writers, hits, wallets, shared] = await Promise.all(['sy-big', 'sy-write', 'sy-hit', 'sy-wallet', 'sy-shared'].map((id) => lists().html(id)));
    return `<h1>Pengaman sinkron</h1><p class="sub">Kuota per paket, batas kecepatan, dan batas isi untuk mode online dan Claude. Angkanya ada di Rilis dan pengaturan, Parameter (awalan sync_, shared_ dan mcp_write_rows_per_day), bisa diubah tanpa build. Akun yang kena batas tercatat 30 hari.</p>
      ${listCard('Akun terbesar', '100 akun terbesar.', big)}
      ${listCard('Paling sering menulis hari ini', 'Paling banyak 100 akun.', writers, 'margin-top:14px')}
      ${listCard(`Kena batas (7 hari, ${num(o.hits_7d)} kejadian)`, 'Daftar memuat 100 kejadian terbaru. Jenis: sync_quota_* (kuota penuh), content_* (isi melanggar batas), push_*, replace_* (kecepatan), shared_* (wallet bersama, dilaporkan app 2.0.0 sesudah ditolak; app lama tidak tercatat). Batas harian Claude: lihat kolom Claude di atas.', hits, 'margin-top:14px')}
      ${listCard(`Wallet bersama di atas ${num(s.watch_percent)}% kuota`, `Kuota ${num(s.wallet_limit)} catatan per wallet dan ${num(s.account_limit)} per akun. Wallet terbesar sekarang ${num(s.largest_wallet_rows)} catatan.`, wallets, 'margin-top:14px')}
      ${listCard('Akun di atas batas pantau (semua wallet bersama)', '', shared, 'margin-top:14px')}`;
  }
  async function syncRecount() {
    try {
      if (!confirm('Hitung ulang penghitung semua akun dari barisnya? Aman, hanya membaca baris lalu memperbaiki angka.')) return;
      const r = await rpc('admin_recount_sync_usage', { p_email: null });
      toast(`${r.accounts} akun dihitung ulang.`); route();
    } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ Rilis & pengaturan
  const AUDIT_GROUPS = [
    ['paket', 'Paket', ['set_tier', 'set_business_exception']],
    ['kuota', 'Kuota dan sinkron', ['reset_quota_account', 'reset_quota_all', 'recount_sync_usage']],
    ['promo', 'Promo', ['set_global_promo', 'set_new_user_promo', 'set_user_promo', 'bulk_user_promo']],
    ['uang', 'Keuangan', ['ledger_add', 'ledger_delete', 'one_time_add', 'one_time_update', 'one_time_delete']],
    ['atur', 'Rilis dan pengaturan', ['set_release', 'set_flag', 'set_parameter', 'set_setting', 'set_mcp_access']],
  ];
  async function pgRilis() {
    lists().define('flags', {
      unit: 'fitur', rows: () => rpc('admin_list_flags'),
      columns: [
        { label: 'Fitur', sort: 'key', cell: (f) => `<b>${esc(f.key)}</b>` },
        { label: 'Diubah', sort: 'updated_at', cls: 'nw', cell: (f) => when(f.updated_at) },
        { label: 'Menyala', sort: 'enabled', cls: 'n', cell: (f) => `<span class="switch ${f.enabled ? 'on' : ''}" data-act="flag" data-key="${esc(f.key)}"></span>` },
      ],
      search: ['key'], searchPlaceholder: 'cari fitur',
      date: 'updated_at', dateLabel: 'Diubah dari',
      filters: [{ key: 'status', label: 'Status', options: [['on', 'Menyala', [['eq', 'enabled', true]]], ['off', 'Mati', [['eq', 'enabled', false]]]] }],
      sort: 'key', desc: false,
    });
    lists().define('params', {
      unit: 'parameter', rows: async () => (await rpc('admin_list_parameters')).map((p) => ({ ...p, prefix: String(p.key).split('_')[0] + '_' })),
      columns: [
        { label: 'Parameter', sort: 'key', cell: (p) => `<b>${esc(p.key)}</b>` },
        { label: 'Nilai', sort: 'value', cell: (p) => `<div style="display:flex;gap:8px;min-width:220px"><input class="sm-input" data-pkey="${esc(p.key)}" value="${esc(p.value)}" aria-label="${esc(p.key)}"><button class="btn sm" data-act="param-save" data-key="${esc(p.key)}">Simpan</button></div>` },
        { label: 'Diubah', sort: 'updated_at', cls: 'nw', cell: (p) => when(p.updated_at) },
      ],
      search: ['key', 'value'], searchPlaceholder: 'cari nama atau nilai',
      date: 'updated_at', dateLabel: 'Diubah dari',
      filters: [{ key: 'awalan', label: 'Awalan', options: ['ai_', 'sync_', 'shared_', 'mcp_', 'db_'].map((g) => [g, g, [['eq', 'prefix', g]]]) }],
      sort: 'key', desc: false,
    });
    lists().define('audit', {
      unit: 'aksi', rpc: 'admin_audit_list', args: () => ({ p_limit: 100000 }),
      columns: [
        { label: 'Waktu', sort: 'at', cls: 'nw', cell: (a) => when(a.at) },
        { label: 'Admin', sort: 'admin_email', cell: (a) => esc(a.admin_email) },
        { label: 'Aksi', sort: 'action', cell: (a) => `<b>${esc(a.action)}</b>` },
        { label: 'Rincian', cell: (a) => `<span class="hint mono pm">${esc(JSON.stringify(a.detail))}</span>` },
      ],
      search: ['admin_email', 'action'], searchPlaceholder: 'cari email atau aksi',
      date: 'at',
      filters: [{ key: 'jenis', label: 'Jenis', options: AUDIT_GROUPS.map(([k, t, a]) => [k, t, [['in', 'action', a]]]) }],
      sort: 'at', desc: true, empty: 'Belum ada.',
    });
    const [rel, sets, flags, params, audit] = await Promise.all([rpc('admin_get_release'), rpc('admin_get_settings'), lists().html('flags'), lists().html('params'), lists().html('audit')]);
    const SET_LABEL = { price_pro: 'Harga Pro per bulan', price_max: 'Harga Max per bulan', intro_pro: 'Pro bulan pertama (diskon)', intro_max: 'Max bulan pertama (diskon)', yearly_pro: 'Pro per tahun', yearly_max: 'Max per tahun', google_fee_percent: 'Potongan Google (%)' };
    return `<h1>Rilis dan pengaturan</h1><p class="sub">Versi aplikasi, fitur yang bisa dinyalakan, dan parameter. Setiap perubahan dicatat di riwayat.</p>
      <div class="grid g2">
        <div class="card"><h3>Versi aplikasi</h3><p class="hint">Isi setelah versi baru masuk produksi.</p>
          <div class="row2"><div class="field"><label>Versi terbaru</label><input id="rv" value="${esc(rel.latest_version)}"></div><div class="field"><label>Build terbaru</label><input id="rb" inputmode="numeric" value="${esc(rel.latest_build ?? '')}" placeholder="mis. 55"></div></div>
          <div class="field"><label>Versi minimum (di bawah ini dipaksa update)</label><input id="rm" value="${esc(rel.minimum_required_version)}"></div>
          <div class="field"><label>Pesan (opsional)</label><input id="rmsg" value="${esc(rel.message ?? '')}"></div>
          <div class="warn">Menaikkan versi minimum memblokir app versi lama. Cek dulu.</div><button class="btn" data-act="rel-save">Simpan</button></div>
        <div class="card"><h3>Asumsi estimasi keuntungan</h3><p class="hint">Dipakai di Ringkasan. Samakan dengan harga di Play Console.</p>${sets.map((x) => `<div class="field"><label>${esc(SET_LABEL[x.key] || x.key)}</label><div style="display:flex;gap:8px"><input class="sm-input" inputmode="decimal" data-skey="${esc(x.key)}" value="${esc(x.value)}"><button class="btn sm" data-act="set-save" data-key="${esc(x.key)}">Simpan</button></div></div>`).join('')}</div>
      </div>
      ${listCard('Fitur', 'Tabel app_feature_flags. Ketuk untuk menyalakan atau mematikan.', flags, 'margin-top:14px')}
      ${listCard('Parameter', 'Tabel app_parameters (angka kuota dan harga ada di sini). Catatan pembaruan diubah lewat migrasi.', params, 'margin-top:14px')}
      ${listCard('Riwayat aksi admin', '', audit, 'margin-top:14px')}`;
  }
  async function relSave() {
    const b = $('#rb').value.trim();
    if (!confirm('Simpan versi rilis? Pengguna akan melihat perubahannya.')) return;
    try { await rpc('admin_set_release', { p_latest_version: $('#rv').value.trim(), p_latest_build: b === '' ? null : parseInt(b, 10), p_minimum: $('#rm').value.trim(), p_message: $('#rmsg').value }); toast('Versi disimpan.'); route(); } catch (e) { fail(e); }
  }
  async function flagToggle(el) {
    const on = !el.classList.contains('on');
    try { await rpc('admin_set_flag', { p_key: el.dataset.key, p_enabled: on }); el.classList.toggle('on', on); toast(el.dataset.key + (on ? ' menyala.' : ' mati.')); } catch (e) { fail(e); }
  }
  async function setSave(key) {
    const el = $(`[data-skey="${CSS.escape(key)}"]`);
    try { await rpc('admin_set_setting', { p_key: key, p_value: Number(String(el.value).replace(/[^0-9.]/g, '')) }); toast('Asumsi disimpan.'); } catch (e) { fail(e); }
  }
  async function paramSave(key) {
    const el = $(`[data-pkey="${CSS.escape(key)}"]`);
    if (!confirm('Simpan parameter ' + key + '?')) return;
    try { await rpc('admin_set_parameter', { p_key: key, p_value: el.value }); toast('Parameter disimpan.'); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ events
  document.addEventListener('click', (ev) => {
    const barBtn = ev.target.closest('.chartbox .bar');
    if (barBtn) { pickBar(barBtn); return; }
    const kindBtn = ev.target.closest('#annkind button');
    if (kindBtn) { $$('#annkind button').forEach((b) => b.classList.remove('on')); kindBtn.classList.add('on'); return; }
    if (ev.target.id === 'modal') return closeModal();
    const el = ev.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (el.tagName === 'A') ev.preventDefault();
    const go = {
      login, signout: signOut, close: closeModal, reload: route,
      theme: () => applyTheme(THEMES[(THEMES.indexOf(getTheme()) + 1) % 3]),
      'mfa-verify': () => mfaVerify(el.dataset.factor),
      'ann-resolve': () => annResolve(el.dataset.id), 'ann-update': () => annUpdateModal(el.dataset.id), 'ann-update-save': () => annUpdateSave(el.dataset.id),
      'ann-push': () => pushFromList(el.dataset.id), 'ann-test': annTest,
      unmask: () => { unmask = !unmask; route(); },
      tier: () => tierModal(el.dataset.email, el.dataset.type), 'tier-save': () => tierSave(el.dataset.email),
      'ot-edit': () => otEdit(el), 'ot-save': () => otSave(el.dataset.id), 'ot-del': () => otDel(el.dataset.id),
      'promo-sw': () => el.classList.toggle('on'), 'claude-save': claudeSave, 'sync-recount': syncRecount, 'claude-clear': claudeClear, 'promo-global': promoGlobalSave, 'promo-new': promoNewSave, 'promo-edit': () => promoEdit(el), 'promo-user-save': () => promoUserSave(el.dataset.id), 'promo-bulk': promoBulk, 'promo-bulk-save': promoBulkSave,
      biz: () => bizModal(el.dataset.email), 'biz-save': () => bizSave(el.dataset.email),
      'cost-days': () => { cost.days = +el.dataset.v; route(); },
      'use-days': () => { usage.days = +el.dataset.v; usage.open = ''; route(); }, 'use-metric': () => { usage.metric = el.dataset.v; route(); }, 'use-sys': () => { usage.hideSys = !usage.hideSys; route(); }, 'use-open': () => usageOpen(el.dataset.k), 'cost-own': () => { cost.hideOwn = !cost.hideOwn; route(); },
      'quota-one': quotaOne, 'quota-all': quotaAllModal, 'quota-all-do': quotaAllDo,
      'ai-tab': () => { aip.tab = el.dataset.v; sgSave(); route(); }, 'ai-metric': () => { aip.metric = el.dataset.v; sgSave(); route(); }, 'ai-pick': () => { aip.account = el.dataset.email; aip.tab = 'user'; sgSave(); route(); window.scrollTo(0, 0); }, 'ai-clear': () => { aip.account = ''; sgSave(); route(); }, 'ai-tier': () => { aip.list.tier = el.dataset.v; sgSave(); redraw(); }, 'ai-lrange': () => { aip.list.range = el.dataset.v; sgSave(); redraw(); }, 'ai-csv': aiCsv, 'pl-toggle': playToggle, 'pl-save': playSaveVideo, 'pl-fmt': () => { play.fmt = el.dataset.v; $$('[data-act=pl-fmt]').forEach((b) => b.classList.toggle('on', b.dataset.v === play.fmt)); }, 'pl-replay': playReplay, 'pl-speed': () => { play.speed = el.dataset.v; $$('[data-act=pl-speed]').forEach((b) => b.classList.toggle('on', b.dataset.v === play.speed)); },'rel-save': relSave, 'ledger-add': () => ledgerAdd(el.dataset.kind), 'ledger-del': () => ledgerDel(el.dataset.id), 'sg-type': () => { prefOf(el.dataset.c).type = el.dataset.v; sgSave(); redraw(); }, 'sg-range': () => { prefOf(el.dataset.c).range = el.dataset.v; sgSave(); redraw(); }, 'sg-metric': () => { prefOf(el.dataset.c).metric = el.dataset.v; sgSave(); redraw(); }, 'set-save': () => setSave(el.dataset.key), 'sum-days': () => { sumDays = +el.dataset.v; route(); }, flag: () => flagToggle(el), 'param-save': () => paramSave(el.dataset.key),
    }[act];
    if (go) go();
  });
  document.addEventListener('change', (ev) => {
    if (ev.target.matches('[data-act=cost-fn]')) { cost.fn = ev.target.value; route(); }
    if (ev.target.matches('[data-act=ai-fn]')) { aip.fn = ev.target.value; sgSave(); route(); }
    if (ev.target.matches('[data-act=sg-day]')) { prefOf(ev.target.dataset.c || 'series').day = ev.target.value; sgSave(); redraw(); }
    if (ev.target.matches('[data-act=sg-dow]')) { prefOf(ev.target.dataset.c || 'hour').dow = ev.target.value; sgSave(); redraw(); }
    if (ev.target.name === 'audience' || ev.target.name === 'send_push') pushCount();
  });
  document.addEventListener('submit', (ev) => { if (ev.target.id === 'annform') { ev.preventDefault(); annSubmit(ev.target); } });
  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'pl-slider') { stopPlay(); setPlayBtn(); const f = Number(ev.target.value); play.u = Math.sqrt(f / Math.max(1, play.days.length - 1)); renderPlay(f); }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.id === 'mfacode') { const b = $('[data-act=mfa-verify]'); if (b) b.click(); }
    if (ev.key === 'Escape') closeModal();
  });

  // ------------------------------------------------------------------ what the other files of the console use
  window.AdminList.init(sb);
  window.AdminApp = {
    sb, rpc, $, $$, esc, num, rp, usd, when, mask, who, chip, tierChip, ctl, seg, chart, toast, fail, openModal, closeModal, route,
    isUnmasked: () => unmask, setUnmask: (v) => { unmask = v; },
    // run once the page is in the document
    after,
    // route() that keeps the scroll position
    redraw,
    tierModal, bizModal,
    // the sign-up charts (per day or hour, weekday, hour, the growing line to share), without their own title
    signupsSection: async () => (await pgPendaftar()).replace(/^<h1>[\s\S]*?<\/p>/, ''),
  };

  applyTheme(getTheme());
  boot();
})();
