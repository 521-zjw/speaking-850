(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const state = {
    data: null,
    entriesByCode: new Map(),
    entryIndexByCode: new Map(),
    sections: new Map(),
    categories: [],
    wheatSections: [],
    searchIndex: [],
    wordIndex: [],
    route: { name: 'home' },
    favorites: new Set(),
    done: new Set(),
    audio: { player: null, mode: null, src: null, btn: null, seq: null, idx: 0, loop: false },
    wordFilter: '',
  };

  const els = {};
  const STORAGE = { favs: 's850.favorites.v1', done: 's850.done.v1' };

  // ---------- helpers ----------
  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function toast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => els.toast.classList.remove('show'), 1800);
  }

  function patternNode(text, cls = 'entry-title') {
    const node = h('div', cls);
    const parts = String(text || '').split(/(…|\/)/g);
    for (const p of parts) {
      if (!p) continue;
      if (p === '…' || p === '/') node.appendChild(h('span', 'placeholder', p));
      else node.appendChild(document.createTextNode(p));
    }
    return node;
  }

  function loadLocal() {
    try {
      const f = JSON.parse(localStorage.getItem(STORAGE.favs) || '[]');
      if (Array.isArray(f)) state.favorites = new Set(f);
    } catch (_) {}
    try {
      const d = JSON.parse(localStorage.getItem(STORAGE.done) || '[]');
      if (Array.isArray(d)) state.done = new Set(d);
    } catch (_) {}
  }

  function saveFavs() { try { localStorage.setItem(STORAGE.favs, JSON.stringify([...state.favorites])); } catch (_) {} }
  function saveDone() { try { localStorage.setItem(STORAGE.done, JSON.stringify([...state.done])); } catch (_) {} }

  // ---------- data preparation ----------
  async function loadData() {
    const res = await fetch('data/handbook.json');
    if (!res.ok) throw new Error(`handbook.json 加载失败 (${res.status})`);
    state.data = await res.json();
    state.entriesByCode = new Map(state.data.entries.map(e => [e.code, e]));
    state.wordIndex = state.data.wordIndex || [];
    state.entryIndexByCode = new Map(state.wordIndex.filter(r => r.code).map(r => [r.code, r]));

    // categories & base sections
    const catMap = new Map();
    for (const e of state.data.entries) {
      if (e.code.startsWith('W')) continue;
      if (!catMap.has(e.category)) catMap.set(e.category, { name: e.category, entries: [], sections: [] });
      catMap.get(e.category).entries.push(e);
    }
    state.categories = [...catMap.values()].map((c, idx) => ({ ...c, idx }));
    const catIndexByName = new Map(state.categories.map(c => [c.name, c.idx]));

    const baseSections = new Map();
    for (const e of state.data.entries) {
      if (e.code.startsWith('W')) continue;
      const n = parseInt(e.code, 10);
      const start = Math.floor((n - 1) / 25) * 25 + 1;
      const end = Math.min(start + 24, 850);
      const id = `B${String(start).padStart(3, '0')}`;
      if (!baseSections.has(id)) {
        baseSections.set(id, {
          id, type: 'base', title: `${String(start).padStart(3, '0')}–${String(end).padStart(3, '0')}`,
          category: e.category, categoryIndex: catIndexByName.get(e.category), entries: [],
        });
      }
      baseSections.get(id).entries.push(e);
    }
    for (const sec of baseSections.values()) {
      sec.entries.sort((a, b) => parseInt(a.code, 10) - parseInt(b.code, 10));
      state.sections.set(sec.id, sec);
      state.categories[sec.categoryIndex].sections.push(sec);
    }
    for (const c of state.categories) c.sections.sort((a, b) => parseInt(a.id.slice(1), 10) - parseInt(b.id.slice(1), 10));

    // wheat sections grouped by page (5 entries per page)
    const wheatMap = new Map();
    for (const e of state.data.entries) {
      if (!e.code.startsWith('W')) continue;
      if (!wheatMap.has(e.page)) {
        wheatMap.set(e.page, {
          id: e.code, type: 'wheat', title: e.section || '小麦研究',
          range: String(e.range || '').replace(/\s+/g, ' ').replace(' - ', '–'),
          entries: [],
        });
      }
      wheatMap.get(e.page).entries.push(e);
    }
    state.wheatSections = [...wheatMap.values()].sort((a, b) => a.entries[0].code.localeCompare(b.entries[0].code));
    for (const sec of state.wheatSections) {
      sec.entries.sort((a, b) => a.code.localeCompare(b.code));
      state.sections.set(sec.id, sec);
    }

    // search
    state.searchIndex = state.data.entries.map(e => ({
      entry: e,
      text: [e.code, e.headword, e.pattern, e.meaning, ...e.examples.flatMap(x => [x.label, x.en, x.zh])].join(' ').toLowerCase(),
    }));
  }

  function sectionForEntry(entry) {
    if (entry.code.startsWith('W')) return state.wheatSections.find(s => s.entries.some(e => e.code === entry.code));
    const n = parseInt(entry.code, 10);
    const start = Math.floor((n - 1) / 25) * 25 + 1;
    return state.sections.get(`B${String(start).padStart(3, '0')}`);
  }

  function categoryForEntry(entry) {
    if (entry.code.startsWith('W')) return null;
    return state.categories.find(c => c.name === entry.category) || null;
  }

  // ---------- audio ----------
  function entryPatternUrl(code) { return `audio/${code}-p.mp3`; }
  function entryExampleUrl(code, i) { return `audio/${code}-e${i}.mp3`; }
  function wordUrl(code) { return `audio/word-${code}.mp3`; }

  function setBtnPlaying(btn, playing) {
    if (!btn) return;
    btn.classList.toggle('playing', playing);
    if (btn.dataset.idle) {
      btn.textContent = playing ? (btn.dataset.idle.length > 3 ? '■ 停止' : '■') : btn.dataset.idle;
    }
  }

  function stopAudio() {
    const a = state.audio;
    const p = a.player;
    if (p) {
      p.onended = null;
      p.onerror = null;
      try { p.pause(); p.currentTime = 0; p.removeAttribute('src'); p.load(); } catch (_) {}
    }
    for (const b of $$('.audio-btn.playing')) setBtnPlaying(b, false);
    a.mode = null; a.src = null; a.btn = null; a.seq = null; a.idx = 0; a.loop = false;
  }

  function playSingle(url, btn) {
    const p = state.audio.player;
    if (!p) return;
    if (state.audio.mode === 'single' && state.audio.src === url && !p.paused) { stopAudio(); return; }
    stopAudio();
    state.audio.mode = 'single';
    state.audio.src = url;
    state.audio.btn = btn;
    setBtnPlaying(btn, true);
    p.onended = () => { if (state.audio.mode === 'single' && state.audio.src === url) stopAudio(); };
    p.onerror = () => { toast('音频加载失败：' + url); stopAudio(); };
    p.src = url;
    p.loop = false;
    p.play().catch(() => { toast('无法播放音频，请先点击页面再试'); stopAudio(); });
  }

  function playSequence(urls, btn, loop) {
    const p = state.audio.player;
    if (!p) return;
    stopAudio();
    state.audio.mode = 'seq';
    state.audio.seq = urls;
    state.audio.idx = 0;
    state.audio.loop = !!loop;
    state.audio.btn = btn;
    setBtnPlaying(btn, true);
    const next = () => {
      if (state.audio.mode !== 'seq' || state.audio.btn !== btn) return;
      if (state.audio.idx >= urls.length) {
        if (state.audio.loop) state.audio.idx = 0;
        else { stopAudio(); return; }
      }
      const url = urls[state.audio.idx];
      p.onerror = () => { toast('音频加载失败：' + url); stopAudio(); };
      p.onended = () => { state.audio.idx++; next(); };
      p.src = url;
      p.loop = false;
      p.play().catch(() => { toast('无法播放音频，请先点击页面再试'); stopAudio(); });
    };
    next();
  }

  function audioButton(url, label = '🔊', cls = 'mini-audio') {
    const b = h('button', `audio-btn ${cls}`, label);
    b.type = 'button';
    b.dataset.idle = label;
    b.title = '播放真人语音';
    b.addEventListener('click', (ev) => { ev.stopPropagation(); playSingle(url, b); });
    return b;
  }

  function sequenceButton(urls, label, cls = 'btn', loop = false) {
    const b = h('button', `audio-btn ${cls}`, label);
    b.type = 'button';
    b.dataset.idle = label;
    b.title = '播放真人语音';
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (state.audio.mode === 'seq' && state.audio.btn === b) stopAudio();
      else playSequence(urls, b, loop);
    });
    return b;
  }

  function entryUrls(entry) {
    return [entryPatternUrl(entry.code), ...entry.examples.map((_, i) => entryExampleUrl(entry.code, i + 1))];
  }

  // ---------- nav ----------
  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean);
    if (!parts.length) return { name: 'home' };
    if (parts[0] === 'entry') return { name: 'entry', code: decodeURIComponent(parts[1] || '') };
    if (parts[0] === 'section') return { name: 'section', id: decodeURIComponent(parts[1] || '') };
    if (parts[0] === 'scenario') return { name: 'scenario', id: decodeURIComponent(parts[1] || '') };
    if (parts[0] === 'base') return { name: 'base', idx: parts[1] !== undefined ? parseInt(parts[1], 10) : null };
    return { name: parts[0] };
  }

  function activeKey(route) {
    if (route.name === 'scenario') return `scenario:${route.id}`;
    if (route.name === 'base' && Number.isInteger(route.idx)) return `base:${route.idx}`;
    if (route.name === 'section') {
      const sec = state.sections.get(route.id);
      if (!sec) return '';
      return sec.type === 'wheat' ? 'wheat' : `base:${sec.categoryIndex}`;
    }
    if (route.name === 'entry') {
      const e = state.entriesByCode.get(route.code);
      if (!e) return '';
      if (e.code.startsWith('W')) return 'wheat';
      const c = categoryForEntry(e);
      return c ? `base:${c.idx}` : '';
    }
    if (route.name === 'word-index') return 'word-index';
    if (route.name === 'references') return 'references';
    if (route.name === 'favorites') return 'favorites';
    if (route.name === 'guide') return 'guide';
    return route.name;
  }

  function buildNav() {
    const nav = els.nav;
    nav.innerHTML = '';
    const group = (title, items) => {
      const g = h('div', 'nav-group');
      g.appendChild(h('div', 'nav-group-title', title));
      for (const it of items) g.appendChild(it);
      nav.appendChild(g);
    };
    const link = (label, hash, key, code = '') => {
      const a = h('a', 'nav-item');
      a.href = hash;
      a.dataset.key = key;
      if (code) a.appendChild(h('span', 'code', code));
      a.appendChild(h('span', 'label', label));
      return a;
    };
    group('开始', [
      link('首页', '#/home', 'home', 'HOME'),
      link('练习方法', '#/guide', 'guide', '指南'),
    ]);
    group('场景实战', [
      link('博士面试 · 从麦田到面包', '#/scenario/phd', 'scenario:phd', '01'),
      link('雅思口语 · 一次做面包', '#/scenario/ielts', 'scenario:ielts', '02'),
      link('海外生活 · 预约维修', '#/scenario/life', 'scenario:life', '03'),
    ]);
    group('基础篇 850 词', state.categories.map(c =>
      link(`${c.name}（${c.entries.length}）`, `#/base/${c.idx}`, `base:${c.idx}`, String(c.idx + 1))
    ));
    group('小麦研究', [
      link('小麦研究 · 75 个语块', '#/wheat', 'wheat', '75'),
    ]);
    group('索引与参考', [
      link('A–Z 词索引', '#/word-index', 'word-index', 'A–Z'),
      link('词表与术语参考', '#/references', 'references', '参考'),
      link('待复习语块', '#/favorites', 'favorites', '★'),
    ]);
  }

  function updateNavActive() {
    const key = activeKey(state.route);
    for (const a of $$('.nav-item', els.nav)) a.classList.toggle('active', a.dataset.key === key);
  }

  function refreshProgress() {
    const total = state.data.meta.totalEntries;
    const n = state.done.size;
    els.progressText.textContent = `${n} / ${total}`;
    els.progressBar.style.width = `${total ? (n / total) * 100 : 0}%`;
  }

  function closeNav() { document.body.classList.remove('nav-open'); }

  // ---------- search ----------
  function onSearchInput() {
    const q = els.searchInput.value.trim().toLowerCase();
    if (!q) { hideSearch(); return; }
    const results = [];
    for (const item of state.searchIndex) {
      if (item.text.includes(q)) {
        results.push(item.entry);
        if (results.length >= 30) break;
      }
    }
    const box = els.searchResults;
    box.innerHTML = '';
    box.classList.remove('hidden');
    if (!results.length) {
      box.appendChild(h('div', 'search-empty', '没有找到匹配的语块'));
      return;
    }
    for (const e of results) {
      const b = h('button', 'search-result');
      b.type = 'button';
      const head = h('div', 'sr-head');
      head.appendChild(h('span', 'sr-code', e.headword ? `${e.code} · ${e.headword}` : e.code));
      head.appendChild(document.createTextNode(`${e.pattern} — ${e.meaning}`));
      b.appendChild(head);
      b.appendChild(h('div', 'sr-sub', e.examples[0] ? `${e.examples[0].en} ｜ ${e.examples[0].zh}` : ''));
      b.addEventListener('click', () => {
        hideSearch();
        els.searchInput.value = '';
        goTo(`#/entry/${e.code}`);
      });
      box.appendChild(b);
    }
  }

  function hideSearch() { if (els.searchResults) els.searchResults.classList.add('hidden'); }

  function goTo(hash) {
    if (location.hash === hash) renderCurrentPage();
    else location.hash = hash;
  }

  // ---------- render helpers ----------
  function pageHead(title, subtitle, desc) {
    const head = h('div', 'page-head');
    head.appendChild(h('h2', 'page-title', title));
    if (subtitle) head.appendChild(h('div', 'page-sub', subtitle));
    if (desc) head.appendChild(h('p', 'page-desc', desc));
    return head;
  }

  function crumbs(items) {
    const row = h('div', 'crumbs');
    items.forEach((item, i) => {
      if (i) row.appendChild(h('span', '', '/'));
      if (item.href) {
        const a = h('a', '', item.label);
        a.href = item.href;
        row.appendChild(a);
      } else {
        row.appendChild(h('span', '', item.label));
      }
    });
    return row;
  }

  function categoryCard(c) {
    const a = h('a', 'category-card');
    a.href = `#/base/${c.idx}`;
    a.appendChild(h('div', 'cat-name', c.name));
    a.appendChild(h('div', 'cat-meta', `${c.entries.length} 个基础词 · ${c.sections.length} 个单元`));
    const words = c.entries.slice(0, 12).map(e => e.headword).filter(Boolean).join(' · ');
    a.appendChild(h('div', 'cat-words', words || '—'));
    return a;
  }

  function renderHome() {
    const m = state.data.meta;
    const page = h('article', 'page');
    const hero = h('div', 'hero-card');
    hero.appendChild(h('div', 'eyebrow', 'SPOKEN ENGLISH / 925 CHUNKS'));
    hero.appendChild(h('h2', 'page-title', '开口说英语'));
    hero.appendChild(h('div', 'page-sub', '850 基础词与小麦研究语块 · 博士面试 / 雅思口语 / 海外生活'));
    hero.appendChild(h('p', 'page-desc', '每个语块配三个真实场景与中英例句；每条英文都有自然真人感语音，可反复听、循环听、跟读练。'));
    const acts = h('div', 'hero-actions');
    const a1 = h('a', 'btn primary', '从博士面试场景开始'); a1.href = '#/scenario/phd';
    const a2 = h('a', 'btn', '浏览 850 基础词'); a2.href = '#/base/0';
    const a3 = h('a', 'btn', 'A–Z 词索引'); a3.href = '#/word-index';
    const a4 = h('a', 'btn', '怎么练'); a4.href = '#/guide';
    acts.append(a1, a2, a3, a4);
    hero.appendChild(acts);
    page.appendChild(hero);

    const stats = h('div', 'stats-grid');
    for (const [num, lab] of [[m.totalEntries, '个语块'], [m.baseWords, '基础词'], [m.wheatChunks, '小麦研究语块'], [m.totalExamples, '组中英例句']]) {
      const c = h('div', 'stat-card');
      c.appendChild(h('div', 'num', num));
      c.appendChild(h('div', 'lab', lab));
      stats.appendChild(c);
    }
    page.appendChild(stats);

    const sec1 = h('section', 'home-section');
    const sh1 = h('div', 'home-section-head');
    sh1.appendChild(h('h2', '', '三场景实战'));
    sh1.appendChild(h('span', 'muted small', '先听问题，再自己回答'));
    sec1.appendChild(sh1);
    const sgrid = h('div', 'scenario-grid');
    for (const s of state.data.scenarios) {
      const card = h('a', 'scenario-card');
      card.href = `#/scenario/${s.id}`;
      card.appendChild(h('div', 'sc-sub', s.subtitle));
      card.appendChild(h('div', 'sc-title', s.title));
      card.appendChild(h('div', 'sc-desc', s.intro));
      if (s.questions[0]) card.appendChild(h('div', 'sc-sample', s.questions[0].q));
      sgrid.appendChild(card);
    }
    sec1.appendChild(sgrid);
    page.appendChild(sec1);

    const sec2 = h('section', 'home-section');
    const sh2 = h('div', 'home-section-head');
    sh2.appendChild(h('h2', '', '基础篇 · 850 词'));
    sh2.appendChild(h('a', '', '全部基础词 →')).href = '#/base';
    sec2.appendChild(sh2);
    const cgrid = h('div', 'category-grid');
    for (const c of state.categories) cgrid.appendChild(categoryCard(c));
    sec2.appendChild(cgrid);
    page.appendChild(sec2);

    const sec3 = h('section', 'home-section');
    const wb = h('div', 'wheat-banner');
    const wl = h('div');
    wl.appendChild(h('div', 'wb-title', '小麦研究 · 75 个语块'));
    wl.appendChild(h('div', 'wb-desc', '15 个主题：品种与施氮、生育期、试验设计、氮效率、面粉检测、面筋蛋白、面团流变、面包质构、阿拉伯木聚糖、包埋释放、数据解释。'));
    const wr = h('a', 'btn warm', '打开小麦研究');
    wr.href = '#/wheat';
    wb.append(wl, wr);
    sec3.appendChild(wb);
    page.appendChild(sec3);
    return page;
  }

  function renderGuide() {
    const g = state.data.guide;
    const page = h('article', 'page');
    page.appendChild(pageHead(g.title, g.subtitle, g.intro));
    const ex = h('div', 'hero-guide');
    const row = h('div', 'btn-row');
    row.appendChild(h('span', 'pill accent', g.example.code));
    row.appendChild(audioButton('audio/guide-p.mp3', '▶ 播放语块', 'btn audio-big'));
    ex.appendChild(row);
    ex.appendChild(patternNode(g.example.pattern, 'guide-pattern'));
    ex.appendChild(h('div', 'guide-zh', g.example.meaning));
    ex.appendChild(h('div', 'guide-note', g.example.note));
    const vlist = h('div', 'variant-list');
    g.example.variants.forEach((v, i) => {
      const vc = h('div', 'variant');
      vc.appendChild(h('div', 'v-label', v.label));
      vc.appendChild(h('div', 'v-en', v.en));
      vc.appendChild(audioButton(`audio/guide-v${i + 1}.mp3`, '🔊', 'mini-audio'));
      vlist.appendChild(vc);
    });
    ex.appendChild(vlist);
    page.appendChild(ex);

    const st = h('div', 'section-panel');
    st.appendChild(h('div', 'section-head')).appendChild(h('h3', '', g.stepsTitle));
    const steps = h('div', 'steps');
    for (const s of g.steps) {
      const c = h('div', 'step');
      c.appendChild(h('div', 'st-num', s.n));
      c.appendChild(h('div', 'st-title', s.title));
      c.appendChild(h('div', 'st-text', s.text));
      steps.appendChild(c);
    }
    st.appendChild(steps);
    page.appendChild(st);

    const note = h('div', 'section-panel');
    for (const line of g.notice || []) note.appendChild(h('p', 'notice', line));
    page.appendChild(note);

    const row2 = h('div', 'btn-row');
    const a = h('a', 'btn primary', '看核心语块 010');
    a.href = '#/entry/010';
    const b = h('a', 'btn', '从 P01 基础词开始');
    b.href = '#/entry/001';
    row2.append(a, b);
    page.appendChild(row2);
    return page;
  }

  function renderScenario(id) {
    const s = state.data.scenarios.find(x => x.id === id);
    if (!s) return renderNotFound();
    const page = h('article', 'page');
    page.appendChild(crumbs([{ label: '首页', href: '#/home' }, { label: '场景实战' }, { label: s.title }]));
    page.appendChild(pageHead(s.title, s.subtitle, s.intro));
    s.questions.forEach((q, qi) => {
      const card = h('div', 'scenario-q');
      card.appendChild(h('div', 'sq-num', q.n));
      const qrow = h('div', 'btn-row');
      qrow.appendChild(h('div', 'sq-question', q.q));
      qrow.appendChild(audioButton(`audio/scene-${s.id}-q${q.n}.mp3`, '🔊', 'mini-audio'));
      card.appendChild(qrow);
      card.appendChild(h('div', 'sq-qzh', q.qZh));
      q.answers.forEach((ans, ai) => {
        const block = h('div', 'answer');
        const enRow = h('div', 'btn-row');
        enRow.appendChild(h('div', 'a-en', ans.en));
        enRow.appendChild(audioButton(`audio/scene-${s.id}-a${q.n}-${ai + 1}.mp3`, '🔊', 'mini-audio'));
        block.appendChild(enRow);
        block.appendChild(h('div', 'a-zh', ans.zh));
        card.appendChild(block);
      });
      page.appendChild(card);
    });
    const foot = h('div', 'scenario-foot');
    const tryBox = h('div', 'box');
    tryBox.appendChild(h('strong', '', '换你来说 '));
    tryBox.appendChild(document.createTextNode(s.try));
    const refBox = h('div', 'box');
    refBox.appendChild(h('strong', '', '参考开头 '));
    refBox.appendChild(document.createTextNode(s.reference));
    refBox.appendChild(document.createElement('br'));
    refBox.appendChild(audioButton(`audio/scene-${s.id}-ref.mp3`, '🔊 朗读参考', 'mini-audio'));
    foot.append(tryBox, refBox);
    page.appendChild(foot);

    if (s.links && s.links.length) {
      const linkPanel = h('div', 'section-panel');
      linkPanel.appendChild(h('div', 'section-head')).appendChild(h('h3', '', '回到语块'));
      const chips = h('div', 'chip-list');
      for (const code of s.links) {
        const a = h('a', 'chip', code);
        a.href = `#/entry/${code}`;
        chips.appendChild(a);
      }
      linkPanel.appendChild(chips);
      page.appendChild(linkPanel);
    }
    return page;
  }

  function sectionCards(sections) {
    const grid = h('div', 'range-grid');
    for (const sec of sections) {
      const a = h('a', 'range-card');
      a.href = `#/section/${sec.id}`;
      const top = h('div', 'rc-top');
      top.appendChild(h('span', 'rc-code', sec.type === 'base' ? sec.title : sec.range || sec.id));
      top.appendChild(h('span', 'pill', `${sec.entries.length} 个`));
      a.appendChild(top);
      a.appendChild(h('div', 'rc-title', sec.type === 'base' ? `第 ${sec.title}` : sec.title));
      const words = sec.entries.slice(0, 6).map(e => e.headword || e.pattern).join(' · ');
      a.appendChild(h('div', 'rc-words', words || '—'));
      grid.appendChild(a);
    }
    return grid;
  }

  function renderBase(idx) {
    const page = h('article', 'page');
    if (idx === null || idx === undefined || Number.isNaN(idx)) {
      page.appendChild(pageHead('基础篇 · 850 基础词', '', '按 5 个分类整理的 850 个基础词；每个词都有一个固定语块和三个场景例句。'));
      const grid = h('div', 'category-grid');
      for (const c of state.categories) grid.appendChild(categoryCard(c));
      page.appendChild(grid);
      return page;
    }
    const c = state.categories[idx];
    if (!c) return renderNotFound();
    page.appendChild(crumbs([{ label: '首页', href: '#/home' }, { label: '基础篇', href: '#/base' }, { label: c.name }]));
    page.appendChild(pageHead(c.name, `${c.entries.length} 个基础词`, `共 ${c.sections.length} 个单元，每个单元 25 个语块。`));
    page.appendChild(sectionCards(c.sections));
    return page;
  }

  function renderWheat() {
    const page = h('article', 'page');
    page.appendChild(crumbs([{ label: '首页', href: '#/home' }, { label: '小麦研究' }]));
    page.appendChild(pageHead('小麦研究 · 75 个语块', 'W01–W75', '15 个主题，每个主题 5 个研究表达；三个场景：博士面试 / 实验现场 / 通俗讲解。'));
    page.appendChild(sectionCards(state.wheatSections));
    return page;
  }

  function renderSection(id) {
    const sec = state.sections.get(id);
    if (!sec) return renderNotFound();
    const page = h('article', 'page');
    if (sec.type === 'base') {
      page.appendChild(crumbs([{ label: '首页', href: '#/home' }, { label: '基础篇', href: '#/base' }, { label: sec.category, href: `#/base/${sec.categoryIndex}` }, { label: sec.title }]));
      page.appendChild(pageHead(`基础篇 · ${sec.title}`, sec.category, `${sec.entries.length} 个语块。点击任意一条查看三个场景例句和真人语音。`));
    } else {
      page.appendChild(crumbs([{ label: '首页', href: '#/home' }, { label: '小麦研究', href: '#/wheat' }, { label: sec.title }]));
      page.appendChild(pageHead(sec.title, sec.range || sec.id, `${sec.entries.length} 个研究语块。`));
    }
    const list = h('div', 'entry-list');
    for (const e of sec.entries) {
      const row = h('div', 'entry-row');
      const main = h('div', 'er-main');
      const codeRow = h('div');
      codeRow.appendChild(h('span', 'er-code', e.code));
      if (e.headword) codeRow.appendChild(h('span', 'er-headword', e.headword));
      main.appendChild(codeRow);
      const link = h('a', 'er-pattern', e.pattern);
      link.href = `#/entry/${e.code}`;
      link.style.display = 'block';
      main.appendChild(link);
      main.appendChild(h('div', 'er-meaning', e.meaning));
      row.appendChild(main);
      const acts = h('div', 'er-actions');
      acts.appendChild(audioButton(entryPatternUrl(e.code), '🔊', 'mini-audio'));
      const open = h('a', 'btn small', '打开');
      open.href = `#/entry/${e.code}`;
      acts.appendChild(open);
      row.appendChild(acts);
      list.appendChild(row);
    }
    page.appendChild(list);
    return page;
  }

  function renderEntry(code) {
    const e = state.entriesByCode.get(code);
    if (!e) return renderNotFound();
    const page = h('article', 'page');
    const sec = sectionForEntry(e);
    const cat = categoryForEntry(e);
    const crumbItems = [{ label: '首页', href: '#/home' }];
    if (e.code.startsWith('W')) {
      crumbItems.push({ label: '小麦研究', href: '#/wheat' });
      if (sec) crumbItems.push({ label: sec.title, href: `#/section/${sec.id}` });
    } else if (cat) {
      crumbItems.push({ label: '基础篇', href: '#/base' });
      crumbItems.push({ label: cat.name, href: `#/base/${cat.idx}` });
      if (sec) crumbItems.push({ label: sec.title, href: `#/section/${sec.id}` });
    }
    crumbItems.push({ label: e.code });
    page.appendChild(crumbs(crumbItems));

    const head = h('div', 'entry-head');
    const left = h('div');
    const meta = h('div', 'btn-row');
    meta.appendChild(h('span', 'entry-code-badge', e.code));
    if (e.headword) meta.appendChild(h('span', 'pill accent', `基础词 · ${e.headword}`));
    meta.appendChild(h('span', 'pill wheat', e.category));
    left.appendChild(meta);
    left.appendChild(patternNode(e.pattern, 'entry-title'));
    left.appendChild(h('div', 'entry-meaning', e.meaning));
    if (e.headword) {
      const idx = state.entryIndexByCode.get(e.code);
      const hb = h('div', 'headword-box');
      hb.appendChild(document.createTextNode(`基础义：${idx ? idx.zh : ''} `));
      hb.appendChild(audioButton(wordUrl(e.code), '🔊', 'mini-audio'));
      left.appendChild(hb);
    }
    head.appendChild(left);

    const acts = h('div', 'entry-actions');
    const right = h('div', 'btn-row');
    const fav = h('button', 'btn' + (state.favorites.has(e.code) ? ' active' : ''), state.favorites.has(e.code) ? '★ 已在待复习' : '☆ 待复习');
    fav.type = 'button';
    fav.addEventListener('click', () => {
      if (state.favorites.has(e.code)) state.favorites.delete(e.code); else state.favorites.add(e.code);
      saveFavs();
      fav.textContent = state.favorites.has(e.code) ? '★ 已在待复习' : '☆ 待复习';
      fav.classList.toggle('active', state.favorites.has(e.code));
      toast(state.favorites.has(e.code) ? '已加入待复习' : '已移出待复习');
    });
    const learned = h('button', 'btn' + (state.done.has(e.code) ? ' active' : ''), state.done.has(e.code) ? '✓ 已学' : '标记已学');
    learned.type = 'button';
    learned.addEventListener('click', () => {
      if (state.done.has(e.code)) state.done.delete(e.code); else state.done.add(e.code);
      saveDone();
      learned.textContent = state.done.has(e.code) ? '✓ 已学' : '标记已学';
      learned.classList.toggle('active', state.done.has(e.code));
      refreshProgress();
      toast(state.done.has(e.code) ? '已标记为已学' : '已取消已学');
    });
    right.append(fav, learned);
    acts.appendChild(right);
    head.appendChild(acts);
    page.appendChild(head);

    const audioPanel = h('div', 'section-panel');
    const arow = h('div', 'btn-row');
    arow.appendChild(audioButton(entryPatternUrl(e.code), '▶ 播放语块', 'btn audio-big'));
    arow.appendChild(sequenceButton(entryUrls(e), '▶ 播放本条（语块 + 3 例句）', 'btn'));
    arow.appendChild(sequenceButton(entryUrls(e), '🔁 循环本条', 'btn', true));
    audioPanel.appendChild(arow);
    audioPanel.appendChild(h('p', 'notice', '真人语音：微软神经语音 en-GB-RyanNeural。先听，再模仿语调；循环模式会一直重复本条，直到你按停止。'));
    page.appendChild(audioPanel);

    const exPanel = h('div', 'entry-body');
    const exHead = h('div', 'section-head');
    exHead.appendChild(h('h3', '', '三个场景例句'));
    exHead.appendChild(h('span', 'aside', '点 🔊 听真人发音'));
    exPanel.appendChild(exHead);
    const grid = h('div', 'examples');
    e.examples.forEach((ex, i) => {
      const card = h('div', 'example-card');
      card.appendChild(h('div', 'ex-label', ex.label));
      card.appendChild(h('div', 'ex-en', ex.en));
      card.appendChild(h('div', 'ex-zh', ex.zh));
      const acts2 = h('div', 'ex-actions');
      acts2.appendChild(audioButton(entryExampleUrl(e.code, i + 1), '🔊 听例句', 'mini-audio'));
      card.appendChild(acts2);
      grid.appendChild(card);
    });
    exPanel.appendChild(grid);
    page.appendChild(exPanel);

    // prev / next
    const all = state.data.entries;
    const idx = all.findIndex(x => x.code === e.code);
    const prev = all[idx - 1];
    const next = all[idx + 1];
    const nav = h('div', 'entry-nav');
    if (prev) {
      const a = h('a'); a.href = `#/entry/${prev.code}`;
      a.appendChild(h('small', '', '← 上一个'));
      a.appendChild(h('span', '', `${prev.code} · ${prev.pattern}`));
      nav.appendChild(a);
    }
    if (next) {
      const a = h('a', 'next'); a.href = `#/entry/${next.code}`;
      a.appendChild(h('small', '', '下一个 →'));
      a.appendChild(h('span', '', `${next.code} · ${next.pattern}`));
      nav.appendChild(a);
    }
    page.appendChild(nav);
    return page;
  }

  function renderWordIndex() {
    const page = h('article', 'page');
    page.appendChild(crumbs([{ label: '首页', href: '#/home' }, { label: 'A–Z 词索引' }]));
    page.appendChild(pageHead('A–Z 词索引', `${state.wordIndex.length} 个基础词`, '按字母查找基础词；点单词进入语块，点 🔊 听单词。'));
    const bar = h('div', 'index-filter');
    const input = h('input');
    input.type = 'search';
    input.placeholder = '筛选单词或中文意思…';
    input.value = state.wordFilter;
    const count = h('span', 'muted small', '');
    bar.append(input, count);
    page.appendChild(bar);
    const wrap = h('div', 'table-wrap');
    const table = h('table', 'data');
    const thead = h('thead');
    const trh = h('tr');
    for (const t of ['单词', '基础义', '页码', '听/看']) trh.appendChild(h('th', '', t));
    thead.appendChild(trh);
    table.appendChild(thead);
    const tb = h('tbody');
    const rows = state.wordIndex.map(r => {
      const tr = h('tr');
      const td1 = h('td');
      if (r.code) {
        const a = h('a', 'word-link'); a.href = `#/entry/${r.code}`; a.textContent = r.w; td1.appendChild(a);
      } else td1.textContent = r.w;
      tr.appendChild(td1);
      tr.appendChild(h('td', '', r.zh));
      tr.appendChild(h('td', '', r.page));
      const td4 = h('td');
      const act = h('div', 'word-actions');
      if (r.code) {
        act.appendChild(audioButton(wordUrl(r.code), '🔊', 'mini-audio'));
        const a = h('a', 'btn small', '看语块'); a.href = `#/entry/${r.code}`; act.appendChild(a);
      }
      td4.appendChild(act);
      tr.appendChild(td4);
      tr.dataset.text = `${r.w} ${r.zh}`.toLowerCase();
      tb.appendChild(tr);
      return tr;
    });
    table.appendChild(tb);
    wrap.appendChild(table);
    page.appendChild(wrap);
    const applyFilter = () => {
      const q = input.value.trim().toLowerCase();
      state.wordFilter = input.value;
      let n = 0;
      for (const tr of rows) {
        const show = !q || tr.dataset.text.includes(q);
        tr.style.display = show ? '' : 'none';
        if (show) n++;
      }
      count.textContent = `显示 ${n} / ${rows.length}`;
    };
    input.addEventListener('input', applyFilter);
    applyFilter();
    return page;
  }

  function renderReferences() {
    const d = state.data.references;
    const page = h('article', 'page');
    page.appendChild(crumbs([{ label: '首页', href: '#/home' }, { label: '词表与术语参考' }]));
    page.appendChild(pageHead(d.title, d.subtitle, d.intro));
    const list = h('div', 'reading-list');
    d.reading.forEach(r => {
      const item = h('div', 'reading-item');
      item.appendChild(h('div', 'ri-num', r.n));
      const main = h('div');
      main.appendChild(h('div', 'ri-title', r.title));
      main.appendChild(h('div', 'ri-source', r.source));
      item.appendChild(main);
      list.appendChild(item);
    });
    page.appendChild(list);
    const panel = h('div', 'section-panel');
    panel.appendChild(h('div', 'section-head')).appendChild(h('h3', '', d.abbrTitle));
    const grid = h('div', 'abbr-list');
    for (const a of d.abbrs) {
      const item = h('div', 'abbr-item');
      item.appendChild(h('div', 'ab', a.abbr));
      item.appendChild(h('div', 'af', a.full));
      item.appendChild(h('div', 'az', a.zh));
      grid.appendChild(item);
    }
    panel.appendChild(grid);
    panel.appendChild(h('p', 'notice', d.note));
    page.appendChild(panel);
    return page;
  }

  function renderFavorites() {
    const page = h('article', 'page');
    page.appendChild(crumbs([{ label: '首页', href: '#/home' }, { label: '待复习语块' }]));
    page.appendChild(pageHead('待复习语块', '', '点击语块右上角的 ☆ 收藏；这里集中回听和复习。'));
    const items = state.data.entries.filter(e => state.favorites.has(e.code));
    if (!items.length) {
      page.appendChild(h('div', 'section-panel empty-note', '还没有待复习语块。去场景实战或基础篇里点开一个语块吧。'));
      const row = h('div', 'btn-row');
      const a = h('a', 'btn primary', '从场景实战开始'); a.href = '#/scenario/phd';
      row.appendChild(a);
      page.appendChild(row);
      return page;
    }
    const list = h('div', 'fav-list');
    for (const e of items) {
      const row = h('div', 'fav-row');
      const main = h('div');
      const link = h('a', 'fr-pattern', `${e.code} · ${e.pattern}`);
      link.href = `#/entry/${e.code}`;
      link.style.color = 'var(--ink)';
      main.appendChild(link);
      main.appendChild(h('div', 'fr-meta', `${e.headword ? e.headword + ' · ' : ''}${e.meaning}`));
      row.appendChild(main);
      const acts = h('div', 'btn-row');
      acts.appendChild(audioButton(entryPatternUrl(e.code), '🔊', 'mini-audio'));
      const open = h('a', 'btn small', '打开'); open.href = `#/entry/${e.code}`; acts.appendChild(open);
      const remove = h('button', 'btn small', '移出');
      remove.type = 'button';
      remove.addEventListener('click', () => { state.favorites.delete(e.code); saveFavs(); renderCurrentPage(); });
      acts.appendChild(remove);
      row.appendChild(acts);
      list.appendChild(row);
    }
    page.appendChild(list);
    return page;
  }

  function renderNotFound() {
    const page = h('article', 'page');
    page.appendChild(pageHead('没有找到这个页面', '', '回到首页或使用搜索。'));
    const a = h('a', 'btn primary', '回到首页'); a.href = '#/home'; page.appendChild(a);
    return page;
  }

  function renderCurrentPage() {
    if (!state.data) return;
    stopAudio();
    const route = parseHash();
    state.route = route;
    closeNav();
    hideSearch();
    let page;
    let title = '';
    if (route.name === 'home') { page = renderHome(); title = '首页'; }
    else if (route.name === 'guide') { page = renderGuide(); title = '练习方法'; }
    else if (route.name === 'scenario') { page = renderScenario(route.id); title = '场景实战'; }
    else if (route.name === 'base') { page = renderBase(route.idx); title = '基础篇'; }
    else if (route.name === 'wheat') { page = renderWheat(); title = '小麦研究'; }
    else if (route.name === 'section') { page = renderSection(route.id); title = '单元'; }
    else if (route.name === 'entry') { page = renderEntry(route.code); title = route.code; }
    else if (route.name === 'word-index') { page = renderWordIndex(); title = 'A–Z 词索引'; }
    else if (route.name === 'references') { page = renderReferences(); title = '词表与术语参考'; }
    else if (route.name === 'favorites') { page = renderFavorites(); title = '待复习语块'; }
    else page = renderNotFound();
    els.content.innerHTML = '';
    els.content.appendChild(page);
    updateNavActive();
    els.main.scrollTop = 0;
    document.title = `${title} · 开口说英语`;
  }

  // ---------- events ----------
  function bindEvents() {
    els.menuBtn.addEventListener('click', () => document.body.classList.toggle('nav-open'));
    els.navOverlay.addEventListener('click', closeNav);
    els.nav.addEventListener('click', (ev) => { if (ev.target.closest('a')) closeNav(); });
    els.searchInput.addEventListener('input', onSearchInput);
    els.searchInput.addEventListener('focus', () => { if (els.searchInput.value.trim()) onSearchInput(); });
    els.clearSearch.addEventListener('click', () => { els.searchInput.value = ''; hideSearch(); els.searchInput.focus(); });
    document.addEventListener('click', (ev) => { if (!ev.target.closest('.searchbox')) hideSearch(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { hideSearch(); closeNav(); } });
    window.addEventListener('hashchange', renderCurrentPage);
    window.addEventListener('beforeunload', () => { if (state.audio.player) state.audio.player.pause(); });
  }

  async function init() {
    els.menuBtn = $('#menuBtn');
    els.navOverlay = $('#navOverlay');
    els.nav = $('#nav');
    els.content = $('#content');
    els.main = $('.main');
    els.searchInput = $('#searchInput');
    els.clearSearch = $('#clearSearch');
    els.searchResults = $('#searchResults');
    els.progressText = $('#progressText');
    els.progressBar = $('#progressBar');
    els.toast = $('#toast');
    state.audio.player = new Audio();
    loadLocal();
    bindEvents();
    try {
      await loadData();
      buildNav();
      refreshProgress();
      renderCurrentPage();
    } catch (err) {
      console.error(err);
      els.content.innerHTML = `<div class="section-panel">手册加载失败：${String(err.message || err)}<br>请通过本地 HTTP 服务或 GitHub Pages 打开（不要直接双击 index.html）。</div>`;
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
