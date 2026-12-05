// The page "Pengguna": one row per account, how active the accounts are, and every per-account action in one drawer.
// Data comes from the admin_user_* / admin_activity_* functions; the list itself is the shared AdminList.
// window.AdminApp (app.js) is loaded after this file, so it is only read inside functions.
(function () {
  'use strict';

  const LIST = 'pengguna';
  const RANGES = [30, 90, 365];
  const RANGE_KEY = 'admin-users-range';
  const SIGNUPS_KEY = 'admin-users-signups';
  const A = () => window.AdminApp;

  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private window */ } },
  };
  const getRange = () => { const n = Number(store.get(RANGE_KEY)); return RANGES.includes(n) ? n : 90; };
  const signupsOpen = () => store.get(SIGNUPS_KEY) === '1';
  const onPage = () => location.hash === '#pengguna';

  let keepScroll = null; // app.route() empties <main>, so the position is taken before that and put back after
  let reuse = null; // numbers kept for the one redraw that only opens the sign-up section
  let summaryCache = null;
  let openId = null; // account shown in the drawer
  let detail = null;
  let drawerTurn = 0;

  // ------------------------------------------------------------------ text helpers
  const e = (v) => A().esc(v);
  const num = (n) => A().num(n);
  const pct = (v) => Number(v).toLocaleString('id-ID', { maximumFractionDigits: 1 });
  const TZ = 'Asia/Jakarta';
  const date = (v) => new Date(v).toLocaleDateString('id-ID', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' });
  const short = (v) => new Date(v).toLocaleDateString('id-ID', { timeZone: TZ, day: 'numeric', month: 'short' });
  const full = (v) => new Date(v).toLocaleString('id-ID', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WIB';
  const wibDay = (v) => new Date(v).toLocaleDateString('sv-SE', { timeZone: TZ });
  const daysSince = (v) => Math.max(0, Math.round((Date.parse(wibDay(Date.now())) - Date.parse(wibDay(v))) / 86400e3));
  const daysText = (v) => { const n = daysSince(v); return n === 0 ? 'hari ini' : n === 1 ? 'kemarin' : num(n) + ' hari lalu'; };
  const ago = (v) => `<span title="${e(full(v))}">${daysText(v)}</span>`;
  const chip = (c, t, tip) => `<span class="chip ${c}"${tip ? ` title="${e(tip)}"` : ''}>${e(t)}</span>`;
  const muted = (t, tip) => `<span class="u-unk"${tip ? ` title="${e(tip)}"` : ''}>${e(t)}</span>`;
  const unknown = (why) => muted('tidak diketahui', why);

  const maskName = (n) => (A().isUnmasked() ? n : String(n).split(/\s+/).filter(Boolean).map((w) => w.slice(0, 1) + '••••').slice(0, 2).join(' '));
  const shownName = (r) => (r.nama ? maskName(r.nama) : '(tanpa nama)');
  const shownEmail = (r) => (A().isUnmasked() ? String(r.email || '') : A().mask(r.email));

  const STATUS = {
    active: ['gr', 'Aktif', 'Aktif: ada jejak dalam 3 hari terakhir'],
    rare: ['bl', 'Mulai jarang', 'Mulai jarang: jejak terakhir 4 sampai 14 hari lalu'],
    sleep: ['am', 'Tidur', 'Tidur: jejak terakhir 15 sampai 30 hari lalu'],
    gone: ['red', 'Hilang', 'Hilang: jejak terakhir lebih dari 30 hari lalu'],
    never: ['mu', 'Tidak ada jejak sesudah daftar', 'Server tidak melihat aktivitas sesudah hari daftar. Pengguna offline versi lama yang tidak memakai AI juga masuk sini.'],
  };
  const TIERS = { free: 'Free', pro: 'Pro', max: 'Max' };
  const MODES = { online: ['gr', 'Online', 'Catatan disimpan di server'], offline: ['mu', 'Offline', 'Catatan hanya ada di HP'], old: ['am', 'Versi lama', 'Belum pernah kirim data perangkat'] };
  const statusChip = (s) => { const x = STATUS[s] || ['mu', s, '']; return chip(x[0], x[1], x[2]); };
  const modeChip = (m) => { const x = MODES[m] || ['mu', m, '']; return chip(x[0], x[1], x[2]); };

  const WHY_OPEN = 'Versi lama tidak mengirim kapan app dibuka, dan tidak ada jejak lain sesudah hari daftar.';
  // without a device report the latest trace of another kind stands in, named after where it comes from
  const opened = (r) => {
    if (r.last_seen_at) return ago(r.last_seen_at);
    if (!r.last_active_at) return unknown(WHY_OPEN);
    return `<span title="${e('Dari jejak lain, ' + full(r.last_active_at))}">${e(date(r.last_active_at))}<span class="hint"> · ${e(r.last_active_source || 'jejak lain')}</span></span>`;
  };
  const WHY_STREAK = 'Streak hanya ada di HP. Terisi sesudah app 2.0.3 mengirim ping.';
  const NOTE_TIP = 'Akun online: dari waktu terakhir baris transaksi berubah di server. Akun offline: tanggal yang dikirim HP, mulai app 2.0.3.';
  const whyNote = (r) => (r.mode === 'offline' ? 'Offline: catatan hanya ada di HP. Terisi sesudah HP ini memakai app 2.0.3.' : 'Versi lama: server tidak menerima tanggal mencatat.');
  const has = (v) => v !== null && v !== undefined;
  // online: the time of the last record change on the server; offline: only a date, sent by the phone's ping
  const noteWhen = (r) => (r.mode === 'online' ? full(r.last_note_at) : date(r.last_note_at) + ' (dikirim HP, hanya tanggal)');
  // a voucher perk gives a Free account a higher tier for a while; the plan underneath is still Free
  const isPerk = (r) => r.source_label === 'Perk';
  const isPlay = (r) => r.tier !== 'free' && r.tier_source === 'play' && !isPerk(r);

  // ------------------------------------------------------------------ numbers on top
  // a period to compare with that holds fewer accounts than this gives a percent that says nothing
  const MIN_BASE = 100;
  function delta(now, before, unit) {
    if (Number(before) > 0 && Number(before) < MIN_BASE) return `<div class="d u-unk" title="Periode pembanding hanya ${num(before)} akun, persennya tidak berarti">pembanding hanya ${num(before)} akun</div>`;
    if (!Number(before)) return `<div class="d u-unk" title="Periode sebelumnya masih kosong, jadi persennya tidak bisa dihitung">belum ada pembanding</div>`;
    const v = ((Number(now) - Number(before)) / Number(before)) * 100;
    const flat = Math.abs(v) < 0.05;
    return `<div class="d ${v < 0 && !flat ? 'down' : 'up'}" title="Sebelumnya ${num(before)}">${flat ? '•' : v < 0 ? '▼' : '▲'} ${pct(Math.abs(v))}% ${unit}</div>`;
  }
  // Active users: the older period misses traces that were overwritten, so the arrow compares users of the AI only
  // (complete on both sides). Without those figures there is no arrow.
  function trend(t, unit) {
    if (!t) return '';
    const tip = `Dihitung dari pengguna AI saja: ${num(t.now)} sekarang, ${num(t.before)} sebelumnya. Hanya jejak AI yang lengkap untuk kedua periode.`;
    return `<div title="${e(tip)}">${delta(t.now, t.before, unit).replace(/ title="[^"]*"/, '')}<div class="u-est">perkiraan, dari pemakaian AI</div></div>`;
  }
  // the accounts that came in during the range, as a plain number
  const grown = (sum, days) => `<div class="d up">+${num(Number(sum.total) - Number(sum.total_before))} akun dalam ${days} hari</div>`;
  // sign-ups per day: the last 30 full days against the 30 before them (today is still running, so it is left out)
  function pace(series) {
    const done = series.slice(0, -1), count = (rows) => rows.reduce((a, r) => a + Number(r.signups), 0);
    if (done.length < 60) return '';
    const now = count(done.slice(-30)), before = count(done.slice(-60, -30));
    const each = (n) => (n / 30).toLocaleString('id-ID', { maximumFractionDigits: 1 });
    return `<div title="30 hari penuh terakhir dibanding 30 hari sebelumnya">${delta(now, before, 'per hari').replace(/ title="[^"]*"/, '')}<div class="u-est">${each(now)} per hari, sebelumnya ${each(before)}</div></div>`;
  }
  const kpi = (value, label, d) => `<div class="card kpi"><div class="v">${num(value)}</div><div class="l">${label}</div>${d}</div>`;

  const niceTop = (v) => { if (v <= 2) return 2; const p = Math.pow(10, Math.floor(Math.log10(v))); const m = v / p; return [1, 2, 4, 6, 8, 10].find((x) => m <= x) * p; };

  function mixChart(all, days) {
    const pts = all.map((r, i) => {
      const w = all.slice(Math.max(0, i - 6), i + 1);
      return { d: String(r.day).slice(0, 10) + 'T12:00:00+07:00', dau: Number(r.active), reg: Number(r.signups), est: r.is_estimate, avg: w.reduce((a, x) => a + Number(x.active), 0) / w.length };
    }).slice(-days);
    if (!pts.length) return '<p class="hint">Belum ada data.</p>';
    const W = 900, H = 230, L = 40, R = 40, T = 10, B = 22;
    const maxA = niceTop(Math.max(...pts.map((p) => Math.max(p.dau, p.avg)))), maxR = niceTop(Math.max(...pts.map((p) => p.reg)));
    const step = (W - L - R) / pts.length;
    const x = (i) => L + (i + 0.5) * step, y = (v, m) => T + (1 - v / m) * (H - T - B);
    const line = (f, m) => pts.map((p, i) => `${x(i).toFixed(1)},${y(f(p), m).toFixed(1)}`).join(' ');
    const grid = [0, 0.5, 1].map((g) => { const yy = y(g * maxA, maxA); return `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="var(--line)"/><text x="${L - 6}" y="${yy + 4}" text-anchor="end">${num(g * maxA)}</text><text x="${W - R + 6}" y="${yy + 4}">${num(g * maxR)}</text>`; }).join('');
    const every = Math.ceil(pts.length / 8);
    const axis = pts.map((p, i) => ((pts.length - 1 - i) % every === 0 ? `<text x="${x(i)}" y="${H - 5}" text-anchor="middle">${e(short(p.d))}</text>` : '')).join('');
    const bw = Math.max(1, step * 0.6);
    const today = wibDay(Date.now());
    pts.forEach((p) => { p.today = wibDay(p.d) === today; });
    const bars = pts.map((p, i) => `<rect${p.today ? ' class="u-today"' : ''} x="${(x(i) - bw / 2).toFixed(1)}" y="${y(p.dau, maxA).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - B - y(p.dau, maxA)).toFixed(1)}" fill="var(--bar)" rx="1.5"/>`).join('');
    // one invisible full-height strip per day on top, so the tooltip also works on short bars and on the lines
    const hits = pts.map((p, i) => `<rect class="u-hit" x="${(L + i * step).toFixed(2)}" y="${T}" width="${step.toFixed(2)}" height="${H - T - B}"><title>${e(date(p.d))}${p.today ? ' (hari ini, masih berjalan)' : ''}: ${num(p.dau)} aktif${p.est ? ' (perkiraan)' : ''}, rata-rata 7 hari ${num(Math.round(p.avg))}, ${num(p.reg)} pendaftar</title></rect>`).join('');
    return `<svg class="u-mix" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pengguna aktif dan pendaftar baru per hari">${grid}${bars}<polyline points="${line((p) => p.avg, maxA)}" fill="none" stroke="var(--green)" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/><polyline points="${line((p) => p.reg, maxR)}" fill="none" stroke="var(--blue)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>${axis}${hits}</svg>`;
  }

  function chartCard(sum, series, days) {
    const est = series.slice(-days).some((r) => r.is_estimate);
    const note = !est ? 'Aktif per hari dari ping harian app dan jejak di server.'
      : sum.ping_since ? `Hari sebelum ${e(date(sum.ping_since + 'T12:00:00+07:00'))} diperkirakan dari panggilan AI, catatan online, dan login. Sesudahnya ikut ping harian app 2.0.3.`
        : 'Perkiraan dari panggilan AI, catatan online, dan login. Angka nyata mulai terkumpul sesudah app 2.0.3 mengirim ping harian.';
    return `<div class="card"><h3>Pengguna aktif per hari ${est ? chip('am', 'perkiraan', 'Login, buka app, dan ubah catatan hanya menyimpan waktu terakhir, jadi hari yang lama cenderung lebih rendah dari kenyataan.') : ''}</h3>
      <div class="u-legend"><span><i style="background:var(--bar)"></i>Aktif per hari</span><span><i style="background:var(--green)"></i>Rata-rata 7 hari</span><span><i style="background:var(--blue)"></i>Pendaftar baru (skala kanan)</span><span><i class="u-todaykey"></i>Hari ini, masih berjalan</span></div>
      ${mixChart(series, days)}
      <p class="hint u-note">${note}</p></div>`;
  }

  function retention(rows) {
    const heat = (p, accounts) => (p === null || p === undefined
      ? (Number(accounts) ? muted('belum', 'Minggu itu belum lewat untuk semua pendaftarnya') : muted('kosong', 'Tidak ada pendaftar di minggu itu'))
      : `<span class="u-heat" style="background:color-mix(in srgb,var(--barnow) ${Math.min(100, Math.round(p * 1.1))}%,var(--card));color:${p > 50 ? '#fff' : 'var(--ink)'}">${num(p)}%</span>`);
    const week = (monday) => {
      const a = new Date(monday + 'T12:00:00+07:00'), b = new Date(a.getTime() + 6 * 86400e3);
      return wibDay(a).slice(0, 7) === wibDay(b).slice(0, 7) ? `${Number(wibDay(a).slice(8))}-${short(b)}` : `${short(a)} - ${short(b)}`;
    };
    const body = (rows || []).map((r) => `<tr><td class="nw">${e(week(r.monday))}</td><td class="n">${num(r.accounts)}</td><td class="n">${heat(r.w1, r.accounts)}</td><td class="n">${heat(r.w2, r.accounts)}</td><td class="n">${heat(r.w4, r.accounts)}</td></tr>`).join('');
    return `<div class="tablewrap"><table class="u-ret"><tr><th>Daftar</th><th class="n">Akun</th><th class="n">Mg 1</th><th class="n">Mg 2</th><th class="n">Mg 4</th></tr>${body || '<tr><td colspan="5" class="hint">Belum ada.</td></tr>'}</table></div>`;
  }

  // ---- distribution cards: a click on a bar sets that filter on the list
  function versionEntries(sum) {
    return (sum.version || []).map((x) => (x.v === null
      ? ['none', 'Sebelum 2.0', Number(x.n), 'Belum pernah kirim versi app. Hampir semuanya versi sebelum 2.0.']
      : [String(x.v), String(x.v), Number(x.n), 'Versi ' + x.v]));
  }
  function dist(title, hint, key, entries, total) {
    const f = (window.AdminList.get(LIST) || { f: {} }).f;
    const rows = entries.map(([v, label, n, tip]) => {
      const share = total ? (n / total) * 100 : 0;
      return `<button type="button" class="u-hb${f[key] === v ? ' on' : ''}" data-u-key="${key}" data-u-val="${e(v)}" aria-pressed="${f[key] === v}" title="${e((tip || label) + '. Klik untuk menyaring daftar.')}"><span class="t">${e(label)}</span><span class="tr"><u style="width:${Math.max(n ? 1.5 : 0, share)}%"></u></span><span class="n">${num(n)} · ${pct(share)}%</span></button>`;
    }).join('');
    return `<div class="card"><h3>${title}</h3><p class="hint">${hint}</p>${rows}</div>`;
  }
  function distCards(sum) {
    const total = Number(sum.total);
    const pick = (o, k) => Number((o || {})[k] || 0);
    return `<div class="u-dist u-mb">
      ${dist('Status', 'Dari aktivitas terakhir. Klik untuk menyaring.', 'status', Object.entries(STATUS).map(([v, s]) => [v, s[1], pick(sum.status, v), s[2]]), total)}
      ${dist('Tier', 'Termasuk hadiah dan Pro lama', 'tier', Object.entries(TIERS).map(([v, t]) => [v, t, pick(sum.tier, v)]), total)}
      ${dist('Mode', 'Versi lama: belum pernah kirim data perangkat', 'mode', Object.entries(MODES).map(([v, m]) => [v, m[1], pick(sum.mode, v), m[1] + ': ' + m[2].toLowerCase()]), total)}
      ${dist('Versi app', 'Versi perangkat yang terakhir dipakai', 'version', versionEntries(sum), total)}
    </div>`;
  }
  function syncBars() {
    const s = window.AdminList.get(LIST);
    if (!s) return;
    document.querySelectorAll('[data-u-key]').forEach((b) => {
      const on = s.f[b.dataset.uKey] === b.dataset.uVal;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  // ------------------------------------------------------------------ the list
  function accountCell(r) {
    const n = shownName(r);
    return `<div class="u-acc" title="${e(n + ' · ' + shownEmail(r))}"><b>${e(n)}</b><span class="hint">${A().who(r.email)}</span><span class="hint">daftar ${e(date(r.created_at))} · ${num(r.age_days)} hari</span></div>`;
  }
  function tierCell(r) {
    // the long label takes two lines so the column stays narrow
    const src = r.tier !== 'free' && r.source_label ? String(r.source_label).split(/ (?=\()/).map((t) => `<span class="hint"${isPerk(r) ? ' title="Tier sementara dari voucher"' : ''}>${e(t)}</span>`).join('') : '';
    const until = r.tier !== 'free' && r.expires_at ? `<span class="hint" title="${e(full(r.expires_at))}">s.d. ${e(date(r.expires_at))}</span>` : '';
    const renew = isPlay(r) && has(r.auto_renewing) ? `<span class="hint">${r.auto_renewing ? 'perpanjang otomatis' : 'tidak diperpanjang'}</span>` : '';
    return A().tierChip(r.tier) + src + until + renew;
  }
  function modeCell(r) {
    const dev = Number(r.devices) ? `<span class="hint">${r.app_version ? e(r.app_version) : 'versi ?'} · ${num(r.devices)} perangkat</span>` : '';
    const since = r.online_since ? `<span class="hint" title="${e(full(r.online_since))}">sejak ${e(short(r.online_since))}</span>` : '';
    return modeChip(r.mode) + dev + since;
  }
  function noNote(r) {
    if (r.no_note_days !== null && r.no_note_days !== undefined) return `<span title="${e('Terakhir ada perubahan catatan ' + noteWhen(r))}"><b class="${r.no_note_days > 14 ? 'down' : ''}">${num(r.no_note_days)}</b> hari</span>`;
    if (r.mode === 'online') return muted('belum ada', 'Akun online yang belum punya catatan transaksi');
    return unknown(whyNote(r));
  }
  function aiCell(r) {
    if (Number(r.ai_30)) return `<b>${num(r.ai_7)}</b> / ${num(r.ai_30)}${r.ai_last_at ? `<span class="hint">${ago(r.ai_last_at)}</span>` : ''}`;
    return muted('tidak pakai', r.ai_last_at ? 'Terakhir pakai AI ' + full(r.ai_last_at) : 'Belum pernah pakai AI');
  }
  function claudeCell(r) {
    if (Number(r.claude_30) || r.claude_connected) {
      return `<b>${num(r.claude_30)}</b> aksi<span class="hint">${r.claude_last_at ? ago(r.claude_last_at) : 'belum dipakai'}</span>${r.claude_connected ? '' : '<span class="hint">sudah diputus</span>'}`;
    }
    return muted('tidak', r.claude_last_at ? 'Tidak tersambung. Terakhir dipakai ' + full(r.claude_last_at) : 'Tidak tersambung');
  }
  function noteDateCell(r) {
    if (r.last_note_at) return `<span title="${e(noteWhen(r))}">${e(date(r.last_note_at))}</span>${has(r.records) ? `<span class="hint">${num(r.records)} catatan</span>` : ''}`;
    if (r.mode === 'online') return muted('belum ada', 'Akun online yang belum punya catatan transaksi');
    return unknown(whyNote(r));
  }

  const COLUMNS = [
    { label: 'Akun', sort: 'nama', cell: accountCell },
    { label: 'Status', sort: 'last_active_at', cls: 'nw', title: 'Urutkan menurut aktivitas terakhir', cell: (r) => `${statusChip(r.status)}${r.last_active_at ? `<span class="hint" title="${e('Aktivitas terakhir ' + full(r.last_active_at))}">${daysText(r.last_active_at)}</span>` : ''}` },
    { label: 'Tier', sort: 'tier', cls: 'nw', cell: tierCell },
    { label: 'Mode', sort: 'mode', cls: 'nw', cell: modeCell },
    { label: 'Terakhir buka', sort: 'last_seen_at', cls: 'nw', title: 'Dari laporan perangkat; tanpa itu dari jejak lain, dengan sumbernya. Urut menurut laporan perangkat.', cell: opened },
    { label: 'Tidak nyatat', sort: 'no_note_days', cls: 'n', title: NOTE_TIP + ' Klik untuk mengurutkan.', cell: noNote },
    { label: 'AI 7 / 30 hari', sort: 'ai_30', cls: 'n', title: 'Panggilan AI 7 dan 30 hari terakhir. Urut menurut 30 hari.', cell: aiCell },
    { label: 'Claude 30 hari', sort: 'claude_30', cls: 'n', title: 'Aksi lewat Claude 30 hari terakhir. Klik untuk mengurutkan.', cell: claudeCell },
    { label: 'Terakhir mencatat', sort: 'last_note_at', cls: 'wide nw', title: NOTE_TIP + ' Klik untuk mengurutkan.', cell: noteDateCell },
    { label: 'Login terakhir', sort: 'last_sign_in_at', cls: 'wide nw', cell: (r) => (r.last_sign_in_at ? ago(r.last_sign_in_at) : muted('belum pernah')) },
    { label: 'Biaya AI 30 hari', sort: 'ai_cost_30', cls: 'n wide', cell: (r) => (Number(r.ai_cost_30) ? A().rp(r.ai_cost_30) : muted('Rp0')) },
    { label: 'Kuota hari ini', sort: 'quota_used', cls: 'n wide', title: 'Pemakaian AI hari ini dari batasnya. Klik untuk mengurutkan.', cell: (r) => `${num(r.quota_used)} / ${num(r.quota_limit)}` },
    { label: 'Streak', sort: 'streak', cls: 'n wide', cell: (r) => (r.streak === null || r.streak === undefined ? unknown(WHY_STREAK) : num(r.streak) + ' hari') },
  ];

  function defineList(sum) {
    const eq = (col, entries) => entries.map(([v, t]) => [v, t, [['eq', col, v]]]);
    window.AdminList.define(LIST, {
      unit: 'akun',
      rpc: 'admin_user_directory',
      columns: COLUMNS,
      search: ['email', 'nama'], searchPlaceholder: 'cari email atau nama',
      date: 'created_at', dateLabel: 'Daftar dari',
      filters: [
        { key: 'status', label: 'Status', options: eq('status', Object.entries(STATUS).map(([v, s]) => [v, s[1]])) },
        { key: 'tier', label: 'Tier', options: eq('tier', Object.entries(TIERS)) },
        { key: 'mode', label: 'Mode', options: eq('mode', Object.entries(MODES).map(([v, m]) => [v, m[1]])) },
        { key: 'version', label: 'Versi', options: versionEntries(sum).map(([v, t]) => [v, t, v === 'none' ? [['is', 'app_version', null]] : [['eq', 'app_version', v]]]) },
        { key: 'ai', label: 'Pakai AI', options: [['ya', 'Ya (30 hari)', [['gt', 'ai_30', 0]]], ['tidak', 'Tidak (30 hari)', [['eq', 'ai_30', 0]]]] },
        { key: 'claude', label: 'Pakai Claude', options: [['ya', 'Tersambung', [['eq', 'claude_connected', true]]], ['tidak', 'Tidak tersambung', [['eq', 'claude_connected', false]]]] },
      ],
      sort: 'last_active_at', desc: true, tie: 'user_id',
      empty: 'Tidak ada akun yang cocok.',
      rowAttr: (r) => `class="clickrow" tabindex="0" data-u-user="${e(r.user_id)}"`,
      tools: () => `<button class="btn sm sec" data-act="unmask">${A().isUnmasked() ? 'Sembunyikan email' : 'Tampilkan email'}</button><button class="btn sm sec" data-u-csv title="Semua akun yang cocok dengan saringan, dengan email lengkap">Unduh CSV</button>`,
      onRows: () => setTimeout(syncBars, 0), // a filter may have been changed or reset in the list itself
    });
  }

  async function csv(button) {
    button.disabled = true;
    try {
      const rows = await window.AdminList.all(LIST);
      const cols = [['user_id', 'user_id'], ['email', 'email'], ['nama', 'nama'], ['daftar', 'created_at'], ['status', 'status'], ['aktivitas_terakhir', 'last_active_at'], ['sumber_aktivitas', 'last_active_source'], ['tier', 'tier'], ['sumber', 'source_label'], ['habis', 'expires_at'], ['perpanjang_otomatis', 'auto_renewing'],
        ['mode', 'mode'], ['online_sejak', 'online_since'], ['versi', 'app_version'], ['perangkat', 'devices'], ['terakhir_buka', 'last_seen_at'], ['login_terakhir', 'last_sign_in_at'], ['terakhir_ubah_catatan', 'last_note_at'], ['hari_tidak_nyatat', 'no_note_days'], ['jumlah_catatan', 'records'], ['streak', 'streak'],
        ['ai_terakhir', 'ai_last_at'], ['ai_7', 'ai_7'], ['ai_30', 'ai_30'], ['biaya_ai_30_idr', 'ai_cost_30'], ['kuota_terpakai', 'quota_used'], ['kuota_batas', 'quota_limit'], ['claude_tersambung', 'claude_connected'], ['claude_terakhir', 'claude_last_at'], ['claude_30', 'claude_30'], ['punya_bisnis', 'has_business'], ['wallet_bersama', 'shared_wallets']];
      const cell = (k, v) => {
        if (v === null || v === undefined) v = ''; // unknown stays empty
        else if (typeof v === 'boolean') v = v ? 'ya' : 'tidak';
        else if (k === 'ai_cost_30') v = Math.round(v);
        else if (typeof v === 'string' && /^[=+\-@\t\r]/.test(v)) v = "'" + v; // not a spreadsheet formula
        return '"' + String(v).replace(/"/g, '""') + '"';
      };
      const text = [cols.map((c) => cell('', c[0])).join(','), ...rows.map((r) => cols.map((c) => cell(c[1], r[c[1]])).join(','))].join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' }));
      a.download = `pengguna-artosku-${wibDay(Date.now())}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      A().toast(`${num(rows.length)} akun diunduh.`);
    } catch (err) { A().fail(err); } finally { button.disabled = false; }
  }

  // ------------------------------------------------------------------ the sign-up charts (folded away)
  async function signupsHtml() {
    try { return await A().signupsSection(); } catch (err) { return `<div class="card u-mb"><p class="hint down">Gagal memuat grafik pendaftar: ${e(err.message || err)}</p></div>`; }
  }
  function toggleSignups() {
    const open = !signupsOpen();
    store.set(SIGNUPS_KEY, open ? '1' : '0');
    const box = document.getElementById('u-signups');
    if (open && !box.dataset.loaded) {
      // the growing line only starts from app.js's after-render step, so the page is drawn again with the section in it
      reuse = summaryCache;
      A().route();
      return;
    }
    box.hidden = !open;
    const head = document.querySelector('[data-u-signups]');
    head.setAttribute('aria-expanded', String(open));
    head.querySelector('.ar').textContent = open ? '▾' : '▸';
  }

  // ------------------------------------------------------------------ the page
  async function page() {
    const days = getRange();
    const data = reuse && reuse.days === days ? reuse : await Promise.all([
      A().rpc('admin_activity_summary', { p_days: days }),
      A().rpc('admin_activity_series', { p_days: Math.min(365, Math.max(days + 6, 61)) }), // 6 more days for the first averages, 61 for the pace of sign-ups
    ]).then(([sum, series]) => ({ days, sum, series }));
    reuse = null;
    summaryCache = data;
    const { sum, series } = data;
    defineList(sum);
    const open = signupsOpen();
    const [list, signups] = await Promise.all([window.AdminList.html(LIST), open ? signupsHtml() : Promise.resolve('')]);

    // registered after signupsSection(), which replaces whatever was waiting
    A().after(() => {
      if (!document.querySelector('.u-page')) return;
      if (keepScroll !== null) { window.scrollTo(0, keepScroll); keepScroll = null; }
      syncBars();
      if (openId) openDrawer(openId, true);
    });

    const seg = RANGES.map((d) => `<button data-u-range="${d}" class="${days === d ? 'on' : ''}">${d} hari</button>`).join('');
    return `<div class="u-page">
      <div class="u-head"><div><h1>Pengguna</h1><p class="sub">Satu baris per akun. Hari dihitung WIB. Gabungan halaman Pendaftar dan Pengguna.</p></div><div class="seg">${seg}</div></div>
      <div class="grid u-kpis u-mb">
        ${kpi(sum.total, 'Total akun', grown(sum, days))}
        ${kpi(sum.active7, 'Aktif 7 hari', trend(sum.trend7, 'dari 7 hari sebelumnya'))}
        ${kpi(sum.active30, 'Aktif 30 hari', trend(sum.trend30, 'dari 30 hari sebelumnya'))}
        ${kpi(sum.signups, `Pendaftar ${days} hari`, pace(series))}
      </div>
      <div class="u-top u-mb">
        ${chartCard(sum, series, days)}
        <div class="card"><h3>Retensi</h3><p class="hint">Dari yang daftar minggu itu, berapa persen masih aktif di minggu ke-1, 2, 4 ${chip('am', 'perkiraan')}</p>${retention(sum.retention)}</div>
      </div>
      ${distCards(sum)}
      <button type="button" class="card u-fold u-mb" data-u-signups aria-expanded="${open}" aria-controls="u-signups"><span class="ar">${open ? '▾' : '▸'}</span><span><b>Pendaftar</b><span class="hint">Per jam, per hari dalam seminggu, dan grafik tumbuh untuk dibagikan</span></span></button>
      <div id="u-signups" ${open ? 'data-loaded="1"' : 'hidden'}>${signups}</div>
      <div class="card u-list"><h3>Daftar akun</h3><p class="hint">Klik baris untuk rincian dan aksi.</p>${list}</div>
    </div>`;
  }

  // ------------------------------------------------------------------ the drawer of one account
  function drawerEls() {
    let d = document.getElementById('u-drawer');
    if (!d) {
      const shade = document.createElement('div');
      shade.id = 'u-shade'; shade.className = 'u-shade'; shade.setAttribute('data-u-close', '');
      d = document.createElement('aside');
      d.id = 'u-drawer'; d.className = 'u-drawer'; d.setAttribute('aria-label', 'Detail akun'); d.tabIndex = -1;
      document.body.append(shade, d);
    }
    return d;
  }
  function closeDrawer() {
    openId = null; detail = null; drawerTurn++;
    document.body.classList.remove('u-open');
  }
  async function openDrawer(id, again) {
    const d = drawerEls();
    const mine = ++drawerTurn;
    openId = id;
    document.body.classList.add('u-open');
    if (!again) { detail = null; d.innerHTML = '<div class="u-dhead"><span class="hint">Memuat…</span><button class="btn sm sec" data-u-close>Tutup</button></div>'; d.scrollTop = 0; d.focus(); }
    try {
      const r = await A().rpc('admin_user_detail', { p_user_id: id });
      if (mine !== drawerTurn) return;
      if (!r) throw new Error('Akun tidak ditemukan.');
      detail = r;
      const top = d.scrollTop;
      d.innerHTML = drawerHtml(r);
      d.scrollTop = again ? top : 0;
    } catch (err) {
      if (mine !== drawerTurn) return;
      d.innerHTML = `<div class="u-dhead"><p class="down">Gagal memuat: ${e(err.message || err)}</p><button class="btn sm sec" data-u-close>Tutup</button></div>`;
    }
  }

  function miniChart(series) {
    const rows = (series || []).map((x) => ({ ...x, t: Number(x.ai) + Number(x.note) + Number(x.claude) + Number(x.seen) }));
    if (!rows.length) return '<p class="hint">Belum ada data.</p>';
    const max = Math.max(1, ...rows.map((x) => x.t));
    const day = (x) => short(String(x.day).slice(0, 10) + 'T12:00:00+07:00');
    // square-root heights: one day with a large upload would otherwise flatten every other day
    const bars = rows.map((x) => `<span title="${e(`${day(x)}: AI ${num(x.ai)}, catatan diubah ${num(x.note)}, Claude ${num(x.claude)}, buka atau login ${num(x.seen)}`)}"><i class="${x.t ? '' : 'z'}" style="height:${x.t ? Math.max(8, Math.sqrt(x.t / max) * 100) : 3}%"></i></span>`).join('');
    return `<div class="u-mini">${bars}</div><div class="u-miniaxis"><span>${e(day(rows[0]))}</span><span>${e(day(rows[rows.length - 1]))}</span></div>
      <p class="hint u-note">${rows.some((x) => x.t) ? 'Tinggi batang diperkecil untuk hari yang sangat ramai. Arahkan kursor untuk angkanya.' : 'Tidak ada jejak dalam 30 hari ini.'}</p>`;
  }

  const kv = (rows) => `<dl class="u-kv">${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>`;
  const box = (title, inner) => `<div class="card"><h3>${title}</h3>${inner}</div>`;

  function promoText(r) {
    const live = (r.promos || []).filter((p) => p.enabled && (!p.expires_at || new Date(p.expires_at) > new Date()));
    if (!live.length) return 'tidak ada';
    return live.map((p) => `<span${p.note ? ` title="${e(p.note)}"` : ''}>+${num(p.amount)} ${p.expires_at ? 'sampai ' + e(date(p.expires_at)) : 'tanpa batas'}</span>`).join('<br>');
  }
  function bizText(r) {
    const s = r.subscription || {};
    const has = r.has_business === null || r.has_business === undefined ? unknown('Hanya diketahui untuk akun online') : r.has_business ? 'Punya bisnis' : 'Belum punya bisnis';
    if (s.business_access === undefined || s.business_access === null) return has;
    const why = !s.business_access ? '' : r.tier === 'max' ? ' (Max)' : s.business_access_until ? ' sampai ' + e(date(s.business_access_until)) : '';
    return `${has} · akses ${s.business_access ? 'terbuka' : 'tertutup'}${why}`;
  }

  function drawerHtml(r) {
    const ai = r.ai_status && r.ai_status.ok !== false ? r.ai_status : null;
    const scan = ai && ai.scan;
    const paid = r.tier !== 'free';
    const play = isPlay(r);
    const quota = ai && ai.limit !== undefined ? `${num(ai.used)} dari ${num(ai.limit)}` : `${num(r.quota_used)} dari ${num(r.quota_limit)}`;
    const claude = r.claude_connected
      ? `Tersambung, ${r.claude_last_at ? 'terakhir ' + ago(r.claude_last_at) : 'belum dipakai'}, ${num(r.claude_30)} aksi 30 hari`
      : `Tidak tersambung${r.claude_last_at ? ', terakhir dipakai ' + ago(r.claude_last_at) : ''}`;
    return `<div class="u-dhead"><div><h2>${e(shownName(r))}</h2><p class="sub">${A().who(r.email)}</p><p>${statusChip(r.status)} ${A().tierChip(r.tier)} ${modeChip(r.mode)}</p></div><button class="btn sm sec" data-u-close>Tutup</button></div>
      ${box('Aktivitas 30 hari ' + chip('am', 'perkiraan', 'Login, buka app, dan ubah catatan hanya menyimpan waktu terakhir.'), miniChart(r.series))}
      ${box('Akun', kv([
        ['Daftar', `${e(date(r.created_at))} (${num(r.age_days)} hari)`],
        ['Login terakhir', r.last_sign_in_at ? ago(r.last_sign_in_at) : 'belum pernah'],
        ['Terakhir buka app', opened(r)],
        ['Terakhir ada perubahan catatan', r.last_note_at ? e(noteWhen(r)) : r.mode === 'online' ? 'belum ada catatan' : unknown(whyNote(r))],
        ['Hari tidak nyatat', noNote(r)],
        ['Jumlah catatan', r.records === null || r.records === undefined ? unknown('Hanya akun online') : num(r.records)],
        ['Streak', r.streak === null || r.streak === undefined ? unknown(WHY_STREAK) : num(r.streak) + ' hari'],
      ]))}
      ${box('Paket', kv([
        ['Tier', A().tierChip(r.tier)],
        ['Sumber', paid && r.source_label ? e(r.source_label) : 'tidak ada'],
        ['Habis', paid && r.expires_at ? e(date(r.expires_at)) : 'tidak ada tanggal'],
        ['Perpanjang otomatis', !play ? 'tidak berlaku' : !has(r.auto_renewing) ? unknown('Google Play belum mengirim keterangannya') : r.auto_renewing ? 'Ya' : 'Tidak'],
        ['Promo AI', promoText(r)],
        ['Pembelian sekali bayar', num(r.purchases)],
      ]))}
      ${box('Perangkat dan mode', kv([
        ['Mode', e((MODES[r.mode] || ['', r.mode])[1]) + (r.online_since ? ' sejak ' + e(date(r.online_since)) : '')],
        ['Versi app', r.app_version ? e(r.app_version) : unknown('Belum pernah kirim versi app')],
        ['Perangkat', Number(r.devices) ? num(r.devices) : unknown('Belum pernah kirim data perangkat')],
      ]))}
      ${box('AI, Claude, dan fitur', kv([
        ['AI terakhir', r.ai_last_at ? ago(r.ai_last_at) : 'belum pernah'],
        ['AI 7 / 30 hari', `${num(r.ai_7)} / ${num(r.ai_30)} panggilan`],
        ['Biaya AI 30 hari', A().rp(r.ai_cost_30)],
        ['Kuota hari ini', quota],
        ...(scan && scan.limit !== undefined ? [['Scan hari ini', `${num(scan.used)} dari ${num(scan.limit)}`]] : []),
        ['Claude', claude + '<br><span class="u-unk">Siapa yang boleh memakai diatur untuk semua akun di <a href="#claude">Akses Claude</a>.</span>'],
        ['Mode Bisnis', bizText(r)],
        ['Wallet bersama', num(r.shared_wallets)],
      ]))}
      ${box('Aksi untuk akun ini', `<div class="u-acts">
        <button class="btn sm" data-u-act="tier" ${play ? 'disabled title="Paket dari Google Play tidak bisa diubah di sini"' : ''}>Atur tier</button>
        <button class="btn sm sec" data-u-act="promo">Beri promo AI</button>
        <button class="btn sm sec" data-u-act="quota">Reset kuota hari ini</button>
        <button class="btn sm sec" data-u-act="biz">Pengecualian Mode Bisnis</button>
        <button class="btn sm sec" data-u-analyze data-act="ai-pick" data-email="${e(r.email)}">Analisis AI</button></div>${play ? '<p class="hint u-note">Paket dari Google Play tidak bisa diubah di sini.</p>' : ''}`)}`;
  }

  // ------------------------------------------------------------------ actions on one account
  async function afterChange() {
    await window.AdminList.refresh(LIST);
    if (openId) await openDrawer(openId, true);
  }
  function promoModal(r) {
    A().openModal(`<h3 style="margin:0 0 6px">Beri promo AI</h3><p class="hint">${e(r.email)}</p>
      <div class="u-promo"><div class="row2"><div class="field"><label>Tambahan per hari</label><input id="u-pamt" inputmode="numeric" value="10"></div>
      <div class="field"><label>Berakhir (tanggal, 23:59 WIB)</label><input id="u-pexp" type="date" min="${wibDay(Date.now())}"></div></div>
      <div class="field"><label>Catatan</label><input id="u-pnote" maxlength="120"></div></div>
      <p class="hint">Kuota AI tambahan untuk akun Free. Tanggal kosong berarti tanpa batas. Ubah atau matikan lewat halaman Promo.</p>
      <div class="actions"><button class="btn sec" data-act="close">Batal</button><button class="btn" data-u-promo-save data-u-email="${e(r.email)}">Simpan</button></div>`);
  }
  async function promoSave(button) {
    try {
      const amount = Number(document.getElementById('u-pamt').value);
      if (!(Number.isInteger(amount) && amount >= 1 && amount <= 1000)) throw new Error('Tambahan harus angka 1 sampai 1000.');
      const exp = document.getElementById('u-pexp').value;
      if (exp && exp < wibDay(Date.now())) throw new Error('Tanggal berakhir sudah lewat.');
      button.disabled = true;
      await A().rpc('admin_set_user_promo', { p_id: null, p_email: button.dataset.uEmail, p_amount: amount, p_expires: exp ? new Date(exp + 'T23:59:00+07:00').toISOString() : null, p_enabled: true, p_note: document.getElementById('u-pnote').value });
      A().closeModal(); A().toast('Promo disimpan.');
      await afterChange();
    } catch (err) { button.disabled = false; A().fail(err); }
  }
  async function resetQuota(r) {
    if (!confirm('Reset kuota hari ini untuk ' + shownEmail(r) + '?')) return;
    try {
      const n = await A().rpc('admin_reset_quota_account', { p_email: r.email });
      A().toast(n ? 'Kuota direset.' : 'Akun belum ada di tabel kuota, tidak ada yang direset.', !n);
      await afterChange();
    } catch (err) { A().fail(err); }
  }

  // ------------------------------------------------------------------ events (data-u-* only; data-act belongs to app.js)
  const remember = () => { if (onPage()) keepScroll = window.scrollY; };
  document.addEventListener('click', remember, true);
  document.addEventListener('change', remember, true);

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-u-range],[data-u-key],[data-u-signups],[data-u-csv],[data-u-close],[data-u-act],[data-u-analyze],[data-u-promo-save],[data-u-user]');
    if (!el) return;
    const d = el.dataset;
    if ('uRange' in d) { store.set(RANGE_KEY, d.uRange); A().route(); } else if ('uKey' in d) {
      const f = { ...window.AdminList.get(LIST).f };
      f[d.uKey] = f[d.uKey] === d.uVal ? '' : d.uVal;
      window.AdminList.set(LIST, { f }).then(syncBars);
    } else if ('uSignups' in d) toggleSignups();
    else if ('uCsv' in d) csv(el);
    else if ('uClose' in d) closeDrawer();
    else if ('uAnalyze' in d) {
      // app.js handles data-act="ai-pick" on this same button (picks the account); the page change is done here
      location.hash = 'analisis';
      closeDrawer();
    } else if ('uAct' in d) {
      if (!detail) return;
      if (d.uAct === 'tier') A().tierModal(detail.email, isPerk(detail) ? 'free' : detail.tier);
      else if (d.uAct === 'biz') A().bizModal(detail.email);
      else if (d.uAct === 'promo') promoModal(detail);
      else if (d.uAct === 'quota') resetQuota(detail);
    } else if ('uPromoSave' in d) promoSave(el);
    else if ('uUser' in d) openDrawer(d.uUser);
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.matches && ev.target.matches('tr[data-u-user]')) openDrawer(ev.target.dataset.uUser);
    // this file listens before app.js, so an open modal is still open here and keeps the drawer
    if (ev.key === 'Escape' && openId && !document.querySelector('#modal.on')) closeDrawer();
  });
  window.addEventListener('hashchange', () => { if (!onPage()) { keepScroll = null; closeDrawer(); } });

  window.AdminUsers = { page };
})();
