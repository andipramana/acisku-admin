// Kritik & Saran: the threads people send from the app, and the replies of the team.
// Everything a person wrote (name, email, title, text, device) reaches the page as text nodes only, never as HTML.
(function () {
  'use strict';
  const PAGE = 20;
  const BUCKET = 'feedback-images';
  const IMAGES_MAX = 4;        // of one reply (the server checks it too)
  const IMAGE_BYTES = 524288;  // the bucket takes no bigger file
  const IMAGE_SIDE = 1600;
  const URL_SECONDS = 300; // signed image links are short lived; the picture itself stays in the page once loaded
  const KINDS = { complaint: 'Keluhan', idea: 'Ide fitur', question: 'Pertanyaan', other: 'Lainnya' };
  const STATUSES = { sent: 'Terkirim', read: 'Dibaca', in_progress: 'Dikerjakan', done: 'Selesai' };
  const STATUS_CHIP = { sent: 'mu', read: 'gr', in_progress: 'g2', done: 'dn' };
  const TIERS = { free: 'Free', pro: 'Pro', max: 'Max' };
  const TZ = 'Asia/Jakarta';

  const app = () => window.AdminApp;
  const filter = { kind: '', status: '', tier: '', unanswered: false, search: '' };
  let cursors = [null]; // p_before of every page walked so far; the last one is the page on screen
  let rows = [];
  let more = false;
  let listError = null;
  let selected = '';
  let thread = null;
  const drafts = {}; // thread id -> { body, images: [{ id, blob, url, path }], preparing, messageId, sentKey, sending, phase }
  let listTurn = 0;
  let threadTurn = 0;
  let countTurn = 0;
  let root = null;
  let listBox = null;
  let threadBox = null;
  let userBox = null;

  // ------------------------------------------------------------------ helpers
  // el('div', {class: 'a', onclick: f}, child, 'text'): strings always become text nodes
  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') n[k] = v;
      else n.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
    return n;
  }
  const part = (map, key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : String(key || '—'));
  const date = (v, opt) => new Date(v).toLocaleDateString('id-ID', { timeZone: TZ, ...opt });
  const clock = (v) => new Date(v).toLocaleTimeString('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  const dayKey = (v) => new Date(v).toLocaleDateString('en-CA', { timeZone: TZ });
  const thisYear = (v) => dayKey(v).slice(0, 4) === dayKey(Date.now()).slice(0, 4);
  function listTime(v) {
    if (!v) return '';
    if (dayKey(v) === dayKey(Date.now())) return clock(v);
    if (dayKey(v) === dayKey(Date.now() - 86400e3)) return 'Kemarin';
    return date(v, { day: 'numeric', month: 'short', year: thisYear(v) ? undefined : 'numeric' });
  }
  const stamp = (v) => (v ? `${date(v, { day: 'numeric', month: 'short', year: thisYear(v) ? undefined : 'numeric' })} ${clock(v)}` : '');
  const chip = (cls, text) => el('span', { class: 'chip ' + cls }, text);
  const tierChip = (t) => chip(t === 'max' ? 'bl' : t === 'pro' ? 'gr' : 'mu', part(TIERS, t));

  // ------------------------------------------------------------------ the number of threads still unanswered
  // Read when the page opens, on every change of menu, on "Muat ulang", and after a reply or a status change. No polling.
  async function count() {
    const mine = ++countTurn;
    let n;
    try { n = Number(await app().rpc('admin_feedback_unanswered_count')) || 0; } catch (e) { return; } // keep the last number
    if (mine !== countTurn) return;
    document.querySelectorAll('[data-badge=feedback]').forEach((b) => { b.textContent = n > 99 ? '99+' : String(n); b.hidden = !n; });
    document.title = (n ? `(${n}) ` : '') + 'Artosku Admin';
  }

  // ------------------------------------------------------------------ the list
  async function loadList() {
    const mine = ++listTurn;
    listBox.classList.add('busy');
    let data = [], error = null;
    try {
      data = (await app().rpc('admin_feedback_list', {
        p_kind: filter.kind || null, p_status: filter.status || null, p_tier: filter.tier || null,
        p_unanswered: filter.unanswered ? true : null, p_search: filter.search || null,
        p_limit: PAGE + 1, p_before: cursors[cursors.length - 1],
      })) || [];
    } catch (e) { error = e; }
    if (mine !== listTurn) return;
    listError = error;
    more = data.length > PAGE;
    rows = data.slice(0, PAGE);
    listBox.classList.remove('busy');
    drawList();
  }
  function refilter(patch) {
    Object.assign(filter, patch);
    cursors = [null];
    loadList();
  }

  function row(r) {
    return el('a', { class: 'fb-row' + (r.id === selected ? ' on' : ''), href: '#feedback/' + encodeURIComponent(r.id), 'data-id': r.id },
      el('div', { class: 'fb-a' },
        el('b', null, r.unanswered ? el('i', { class: 'fb-dot', title: 'Belum dibalas' }) : null, r.title || '(tanpa judul)'),
        el('span', null, listTime(r.last_at || r.created_at))),
      el('div', { class: 'fb-p' }, (r.last_author === 'admin' ? 'Tim Artosku: ' : '') + (r.last_preview || '')),
      el('div', { class: 'fb-c' },
        el('span', { class: 'fb-nm' }, `${r.name || r.email || 'Tanpa nama'} · ${part(TIERS, r.tier)}`),
        chip('mu', part(KINDS, r.kind)),
        chip(STATUS_CHIP[r.status] || 'mu', part(STATUSES, r.status))));
  }
  function drawList() {
    const page = cursors.length;
    const body = listError
      ? [el('p', { class: 'down' }, 'Gagal memuat: ' + (listError.message || String(listError)))]
      : rows.length ? rows.map(row) : [el('p', { class: 'hint fb-none' }, 'Tidak ada utas yang cocok.')];
    listBox.replaceChildren(...body, el('div', { class: 'pager' },
      el('span', { class: 'hint' }, `halaman ${page}`),
      el('span', { class: 'sp' }),
      el('button', { type: 'button', disabled: page === 1, onclick: () => { cursors.pop(); loadList(); } }, 'Sebelumnya'),
      el('button', { type: 'button', disabled: !more, onclick: () => { const last = rows[rows.length - 1]; cursors.push(last.last_at); loadList(); } }, 'Berikutnya')));
  }

  function filterCard() {
    const pick = (key, label, map) => el('select', { 'aria-label': label, onchange: (e) => refilter({ [key]: e.target.value }) },
      el('option', { value: '' }, `${label}: semua`),
      Object.entries(map).map(([v, t]) => el('option', { value: v, selected: filter[key] === v ? 'selected' : null }, t)));
    const search = el('input', { type: 'search', class: 'fb-q', 'aria-label': 'Cari', placeholder: 'cari judul, isi, email, atau nama', value: filter.search });
    const run = () => { const q = search.value.trim(); if (q !== filter.search) refilter({ search: q }); };
    search.addEventListener('change', run);
    search.addEventListener('search', run);
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
    listBox = el('div', { class: 'fb-list' }, el('div', { class: 'loading' }, 'Memuat…'));
    return el('div', { class: 'card fb-listcard' },
      el('h3', null, 'Daftar masukan'),
      el('div', { class: 'fb-fl' }, search, pick('kind', 'Jenis', KINDS), pick('status', 'Status', STATUSES), pick('tier', 'Paket', TIERS),
        el('label', { class: 'fb-un' },
          el('input', { type: 'checkbox', checked: filter.unanswered, onchange: (e) => refilter({ unanswered: e.target.checked }) }),
          'Hanya yang belum dibalas')),
      listBox);
  }

  // ------------------------------------------------------------------ one thread
  function mark() {
    listBox.querySelectorAll('.fb-row').forEach((a) => a.classList.toggle('on', a.dataset.id === selected));
    root.classList.toggle('fb-picked', !!selected);
  }
  function notice(text, retry) {
    threadBox.replaceChildren(el('p', { class: 'hint fb-none' }, text),
      retry ? el('button', { type: 'button', class: 'btn sec', onclick: retry }, 'Coba lagi') : '');
    userBox.hidden = true;
  }
  async function open(id) {
    selected = id || '';
    thread = null;
    const mine = ++threadTurn;
    mark();
    if (!selected) return notice('Pilih utas di daftar untuk membacanya.');
    notice('Memuat…');
    await readThread(mine);
  }
  // reads the selected thread; the server turns a "Terkirim" thread into "Dibaca" by itself
  async function readThread(mine) {
    const id = selected;
    let t, urls = {};
    try {
      t = await app().rpc('admin_feedback_get', { p_id: id });
      const paths = ((t && t.messages) || []).flatMap((m) => m.images || []);
      if (paths.length) {
        const res = await app().sb.storage.from('feedback-images').createSignedUrls(paths, URL_SECONDS);
        for (const u of res.data || []) if (u.signedUrl) urls[u.path] = u.signedUrl;
      }
    } catch (e) {
      if (mine !== threadTurn || !root.isConnected) return;
      return notice('Gagal memuat utas: ' + (e.message || String(e)), () => open(id));
    }
    if (mine !== threadTurn || !root.isConnected) return;
    if (!t || !t.id) return notice('Utas tidak ditemukan.');
    thread = { ...t, urls };
    const at = rows.findIndex((r) => r.id === t.id);
    if (at >= 0 && rows[at].status !== t.status) { rows[at] = { ...rows[at], status: t.status, unanswered: t.unanswered }; drawList(); }
    drawThread();
    drawUser();
  }

  function zoom(url) {
    const shade = el('div', { class: 'fb-zoom', onclick: () => shade.remove() }, el('img', { src: url, alt: 'Gambar dari utas' }));
    document.body.append(shade);
  }
  function message(m, name) {
    if (m.author === 'status') {
      return el('div', { class: 'fb-sys' }, 'Status: ', el('b', null, part(STATUSES, m.status)), ' · ' + stamp(m.created_at));
    }
    const mine = m.author === 'admin';
    const images = (m.images || []).map((p) => (thread.urls[p]
      ? el('button', { type: 'button', class: 'fb-img', onclick: () => zoom(thread.urls[p]) }, el('img', { src: thread.urls[p], alt: 'Lampiran' }))
      : el('span', { class: 'hint' }, 'Gambar tidak bisa dibuka.')));
    return el('div', { class: 'fb-m ' + (mine ? 'fb-team' : 'fb-user') },
      el('div', { class: 'fb-bb' }, images.length ? el('div', { class: 'fb-imgs' }, images) : null, m.body || ''),
      el('div', { class: 'fb-w' }, `${mine ? 'Tim Artosku' : name} · ${stamp(m.created_at)}`));
  }

  async function setStatus(status, buttons) {
    if (!thread || thread.status === status) return;
    const id = thread.id;
    buttons.forEach((b) => (b.disabled = true));
    try {
      await app().rpc('admin_feedback_set_status', { p_id: id, p_status: status });
    } catch (e) { app().fail(e); buttons.forEach((b) => (b.disabled = false)); return; }
    app().toast('Status: ' + STATUSES[status] + '.');
    after(id);
  }
  // what a change on the server touches: the thread on screen, the list and the number in the menu
  function after(id) {
    count();
    if (!root.isConnected) return;
    loadList();
    if (selected === id) readThread(++threadTurn);
  }

  const draftOf = (id) => drafts[id] || (drafts[id] = { body: '', images: [], preparing: 0, messageId: '', sentKey: '', status: '', sending: false, phase: '' });
  const ready = (d) => !d.sending && !d.preparing && (!!d.body.trim() || d.images.length > 0);
  const redraw = (id) => { if (thread && thread.id === id && root.isConnected) drawThread(); };

  // ------------------------------------------------------------------ pictures of a reply
  // Drawn again on a canvas: at most IMAGE_SIDE long, a JPEG of at most IMAGE_BYTES, and nothing of the file's metadata.
  async function shrink(file) {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      let side = Math.min(IMAGE_SIDE, Math.max(bitmap.width, bitmap.height));
      for (;;) {
        const k = side / Math.max(bitmap.width, bitmap.height);
        const canvas = el('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * k));
        canvas.height = Math.max(1, Math.round(bitmap.height * k));
        const g = canvas.getContext('2d');
        g.fillStyle = '#fff'; // a transparent PNG would turn black
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.85, 0.7, 0.55]) {
          const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
          if (blob && blob.size <= IMAGE_BYTES) return blob;
        }
        side = Math.floor(side * 0.75);
        if (side < 200) break; // a small picture is tried once, at its own size
      }
      throw new Error('Gambar tidak bisa dikecilkan.');
    } finally { bitmap.close(); }
  }
  async function addImages(id, files) {
    const d = draftOf(id);
    if (d.sending) return;
    const room = IMAGES_MAX - d.images.length - d.preparing;
    const picked = [...files].filter((f) => /^image\//.test(f.type));
    if (picked.length > room) app().toast(`Paling banyak ${IMAGES_MAX} gambar.`);
    const take = picked.slice(0, Math.max(0, room));
    if (!take.length) return;
    d.preparing += take.length;
    redraw(id);
    for (const file of take) {
      try {
        const blob = await shrink(file);
        d.images.push({ id: crypto.randomUUID(), blob, url: URL.createObjectURL(blob), path: '' });
      } catch (e) { app().fail('Gambar tidak bisa dibaca: ' + (e.message || e)); }
      d.preparing -= 1;
      redraw(id);
    }
  }
  function removeImage(id, image) {
    const d = draftOf(id);
    if (d.sending) return;
    d.images = d.images.filter((i) => i !== image);
    URL.revokeObjectURL(image.url);
    // already on the server and in no message: removed now, else the daily cleanup takes it
    if (image.path) app().sb.storage.from(BUCKET).remove([image.path]).catch(() => {});
    redraw(id);
  }
  // uploads what is not on the server yet; a picture that did arrive (answer lost) is not sent again
  async function upload(d, owner, id) {
    for (let n = 0; n < d.images.length; n++) {
      const image = d.images[n];
      if (image.path) continue;
      d.phase = `Mengunggah gambar ${n + 1} dari ${d.images.length}…`;
      redraw(id);
      const path = `${owner}/${id}/${image.id}.jpg`;
      const { error } = await app().sb.storage.from(BUCKET).upload(path, image.blob, { contentType: 'image/jpeg', upsert: false });
      if (error && !/already exists|duplicate/i.test(error.message || '')) throw new Error('Gambar gagal diunggah: ' + error.message);
      image.path = path;
    }
  }

  async function send(id) {
    const d = draftOf(id);
    const body = d.body.trim();
    const owner = thread && thread.id === id ? thread.user_id : '';
    if (!ready(d) || !owner) return;
    // the same reply sent again keeps its id, so one that did arrive is not stored twice
    const key = JSON.stringify([body, d.images.map((i) => i.id)]);
    if (!d.messageId || d.sentKey !== key) { d.messageId = crypto.randomUUID(); d.sentKey = key; }
    d.sending = true;
    d.phase = 'Mengirim…';
    redraw(id);
    try {
      await upload(d, owner, id);
      d.phase = 'Mengirim…';
      redraw(id);
      const args = { p_message_id: d.messageId, p_thread_id: id, p_body: body, p_status: d.status || null };
      if (d.images.length) args.p_images = d.images.map((i) => i.path);
      await app().rpc('admin_feedback_reply', args);
    } catch (e) {
      d.sending = false;
      app().fail(e);
      redraw(id);
      return;
    }
    d.images.forEach((i) => URL.revokeObjectURL(i.url));
    delete drafts[id];
    app().toast(d.status ? `Balasan terkirim. Status: ${STATUSES[d.status]}.` : 'Balasan terkirim.');
    after(id);
  }

  function drawThread() {
    const t = thread;
    const draft = draftOf(t.id);
    const name = (t.user && (t.user.name || t.user.email)) || t.name || t.email || 'Pengguna';
    const buttons = Object.entries(STATUSES).map(([v, label]) => el('button', { type: 'button', class: t.status === v ? 'on' : '', 'data-status': v }, label));
    buttons.forEach((b) => b.addEventListener('click', () => setStatus(b.dataset.status, buttons)));
    const sendBtn = el('button', { type: 'button', class: 'btn fb-send', disabled: !ready(draft), onclick: () => send(t.id) }, draft.sending ? draft.phase || 'Mengirim…' : 'Kirim balasan');
    const box = el('textarea', { maxlength: '2000', rows: '3', 'aria-label': 'Balasan', placeholder: 'Tulis balasan. Pengguna melihatnya sebagai Tim Artosku.', value: draft.body, disabled: draft.sending });
    box.addEventListener('input', () => { draft.body = box.value; sendBtn.disabled = !ready(draft); });
    box.addEventListener('paste', (e) => {
      const files = [...((e.clipboardData && e.clipboardData.files) || [])].filter((f) => /^image\//.test(f.type));
      if (!files.length) return; // text pastes as usual
      e.preventDefault();
      addImages(t.id, files);
    });
    const picker = el('input', { type: 'file', accept: 'image/*', multiple: 'multiple', hidden: true });
    picker.addEventListener('change', () => { addImages(t.id, picker.files); picker.value = ''; });
    const full = draft.images.length + draft.preparing >= IMAGES_MAX;
    const attach = el('button', { type: 'button', class: 'btn sm sec fb-attach', disabled: draft.sending || full, onclick: () => picker.click() }, 'Tambah gambar');
    const previews = draft.images.map((i) => el('div', { class: 'fb-pv' },
      el('button', { type: 'button', class: 'fb-img', onclick: () => zoom(i.url) }, el('img', { src: i.url, alt: 'Gambar yang akan dikirim' })),
      el('button', { type: 'button', class: 'fb-x', 'aria-label': 'Hapus gambar', disabled: draft.sending, onclick: () => removeImage(t.id, i) }, '×')));
    // a status sent along with the reply: the person gets one notification for both
    const along = el('select', { 'aria-label': 'Sekalian ubah status', disabled: draft.sending, onchange: (e) => (draft.status = e.target.value) },
      [['', 'tidak diubah'], ['in_progress', STATUSES.in_progress], ['done', STATUSES.done]].map(([v, label]) => el('option', { value: v, selected: draft.status === v ? 'selected' : null }, label)));
    threadBox.replaceChildren(
      el('a', { class: 'fb-back', href: '#feedback' }, '‹ Daftar masukan'),
      el('h2', null, t.title || '(tanpa judul)'),
      el('div', { class: 'fb-sent' }, chip('mu', part(KINDS, t.kind)), el('span', null, t.created_at ? `dikirim ${date(t.created_at, { day: 'numeric', month: 'short', year: 'numeric' })}, ${clock(t.created_at)} WIB` : '')),
      el('div', { class: 'fb-ctl' }, el('span', { class: 'cl' }, 'Status'), el('div', { class: 'seg' }, buttons)),
      el('div', { class: 'fb-conv' }, (t.messages || []).map((m) => message(m, name))),
      el('div', { class: 'fb-reply' }, box,
        draft.images.length || draft.preparing ? el('div', { class: 'fb-pvs' }, previews, draft.preparing ? el('span', { class: 'hint' }, 'Menyiapkan gambar…') : null) : null,
        el('div', { class: 'fb-ba' }, attach, picker, el('span', { class: 'hint fb-tip' }, 'atau tempel (Ctrl+V)'), el('label', { class: 'fb-along' }, 'Sekalian ubah status', along), sendBtn)));
  }

  function drawUser() {
    const t = thread, u = t.user || {};
    const email = u.email || t.email || '';
    const total = Number(u.thread_count || 0);
    const android = t.android ? (/^android/i.test(t.android) ? t.android : 'Android ' + t.android) : '';
    const mode = t.mode ? String(t.mode).replace(/^./, (c) => c.toUpperCase()) : '—';
    const line = (k, v) => [el('dt', null, k), el('dd', null, v)];
    const others = Math.max(0, total - 1);
    userBox.hidden = false;
    userBox.replaceChildren(
      el('h3', null, 'Pengguna'),
      el('div', { class: 'fb-uname' }, u.name || t.name || 'Tanpa nama'),
      el('div', { class: 'fb-mail' }, email),
      el('dl', { class: 'fb-kv' },
        line('Paket', tierChip(u.tier || t.tier)),
        line('Terdaftar', u.registered_at ? date(u.registered_at, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'),
        line('Versi saat mengirim', t.app_version || '—'),
        line('Jenis HP', [t.device, android].filter(Boolean).join(', ') || '—'),
        line('Mode', mode),
        line('Utas lain', [`${others} utas`, others && email ? el('button', { type: 'button', class: 'fb-all', onclick: () => showAll(email) }, 'Lihat semua') : null])));
  }
  // every thread of this person: the search by email, with the other filters cleared
  function showAll(email) {
    Object.assign(filter, { kind: '', status: '', tier: '', unanswered: false, search: email });
    cursors = [null];
    mount(); // redraws the filters with the new values
    root.classList.remove('fb-picked'); // on a phone the list comes into view
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------------ the page
  function mount() {
    root = document.getElementById('fb-root');
    if (!root) return;
    threadBox = el('div', { class: 'card fb-thread' });
    userBox = el('div', { class: 'card fb-userbox', hidden: true });
    root.replaceChildren(
      el('div', { class: 'fb-head' },
        el('div', null, el('h1', null, 'Kritik & Saran'), el('p', { class: 'sub' }, 'Masukan dari app. Titik hijau berarti belum dibalas.')),
        el('button', { type: 'button', class: 'btn sm sec', onclick: reload }, 'Muat ulang')),
      el('div', { class: 'fb-cols' }, filterCard(), threadBox, userBox));
    loadList();
    open(selected);
  }
  function reload() {
    count();
    loadList();
    if (selected) readThread(++threadTurn);
  }

  const idOf = (hash) => {
    const m = /^#feedback\/(.+)$/.exec(hash);
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return ''; }
  };

  window.AdminFeedback = {
    count,
    page: () => {
      selected = idOf(location.hash);
      cursors = [null];
      app().after(mount);
      return '<div class="fb-page" id="fb-root"></div>';
    },
    // a change of thread while the page is already open: only the middle is read again, the list stays where it is
    moved: () => {
      if (!/^#feedback(\/|$)/.test(location.hash) || !root || !root.isConnected || !threadBox) return false;
      const id = idOf(location.hash);
      if (!id) count();
      if (id !== selected) { open(id); if (window.matchMedia('(max-width:900px)').matches) window.scrollTo(0, 0); }
      return true;
    },
  };
})();
