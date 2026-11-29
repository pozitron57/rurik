// Рюриковичи — the observatory view.
//
// treeengine.js decides where every visible person goes; this file paints
// them and drives the camera. Names and wires are plain DOM/SVG rebuilt on
// every layout change — a fully open tree is about a thousand rows, which is
// well inside what one rebuild can afford, as long as each row carries only
// what is genuinely its own. Colour is not: it goes out as classes, and
// treestyle.css turns them into paint.

import * as eng from './treeengine.js?v=branch-list-2';
import { BranchPicker } from './branchpicker.js?v=branch-list-2';
import { indexViewKeys, readView, restoreCamera, restoreCards, viewURL } from './viewlink.js?v=branch-list-2';

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII',
  'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII', 'XXIV'];

// Shift-click uses the largest step available in the picker.
const MAX_GENS = 20;
const UNDO_LIMIT = 100;
const ZOOM_LEVELS = [0.01, 0.02, 0.03, 0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

const generations = (n) => {
  const ten = n % 10, hundred = n % 100;
  if (ten === 1 && hundred !== 11) return 'колено';
  if (ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14)) return 'колена';
  return 'колен';
};

// Long enough that reading down a column of names never sets it off, short
// enough that resting on one asks a question and gets an answer.
const TIP_DELAY = 850;

// Touch uses an explicit hold; ordinary touches can pan without raising a tip.
const hovers = (e) => e.pointerType !== 'touch';

// The margin the tree keeps from the left of the screen, both when a click
// brings an opening into view and when the page first opens on a phone.
const EDGE = 24;

// On a phone, keep this much already-painted tree beyond every screen edge.
// The camera can travel through the reserve without touching the DOM; only
// crossing it asks for a new crop. Measured in screen pixels so it feels the
// same at every zoom.
const CULL_PAD = 120;

const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ENT[c]);

const span = (cls, text) => {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
};

class Observatory {
  constructor() {
    this.stage = document.getElementById('stage');
    this.camEl = document.getElementById('cam');
    this.svgWorld = document.getElementById('svg-world');
    this.bandRects = document.getElementById('band-rects');
    this.grad = document.getElementById('bandFade');
    this.wires = document.getElementById('wires');
    this.cards = document.getElementById('cards');
    this.ruler = document.getElementById('ruler');
    this.zoomSelect = document.getElementById('zoom');
    this.customZoom = this.zoomSelect.options[0];
    this.zoomOut = document.getElementById('btn-zoom-out');
    this.zoomIn = document.getElementById('btn-zoom-in');
    for (const scale of ZOOM_LEVELS) {
      this.zoomSelect.add(new Option(Math.round(scale * 100) + '%', String(scale)));
    }
    this.themeBtn = document.getElementById('btn-theme');
    this.menu = document.getElementById('tree-menu');
    this.menuToggle = document.getElementById('menu-toggle');
    this.undoButton = document.getElementById('btn-undo');
    this.undoViews = [];
    this.undoKeys = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';
    this.undoButton.title = 'Отменить последнее действие (' + this.undoKeys + ')';
    this.nameMode = document.getElementById('name-mode');
    // Earlier shared views can still request the old documentary-gaps filter.
    this.showUnplaced = true;
    this.narrow = window.matchMedia('(max-width: 760px), (pointer: coarse) and (max-height: 600px)');
    this.tip = document.getElementById('tip');
    this.shownN = document.getElementById('shown-n');
    this.shownAll = document.getElementById('shown-all');
    this.tipName = document.getElementById('tip-name');
    this.tipMeta = document.getElementById('tip-meta');
    this.tipYears = document.getElementById('tip-years');
    this.tipNote = document.getElementById('tip-note');
    this.tipRelative = document.getElementById('tip-relative');
    this.tipSources = document.getElementById('tip-sources');

    this.state = { nodes: [], links: [], bands: [], ticks: [], nextParents: [], width: 0, height: 0 };
    this.cam = { x: 120, y: 120, s: 1 };
    this.ROW_BASE = 21;
    this.ROW_MIN = 16;
    this.opts = {
      rowH: 21, gapX: 50, padX: 8, famGap: 1.35, captionH: 12,
      // Every face here is one a card is really drawn in, and the sizes and
      // weights match treestyle.css exactly. That is the whole point: a name
      // measured at 500 and drawn at 600 comes out wider than the column it
      // was measured into. `badgePad` is the flex gap before the badge plus
      // the badge's own padding — everything it costs except its digits.
      badgePad: 14,
      font: '500 12px Helvetica, Arial, sans-serif',
      mainFont: '600 12px Helvetica, Arial, sans-serif',
      captionFont: '400 10px Helvetica, Arial, sans-serif',
      badgeFont: '500 10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    };
    this.hi = [];
    this.shown = new Map();
    // id -> the card element standing for that person right now. Cards survive
    // a relayout, so this is the truth about what is on screen, and it is what
    // everything that needs an element by id reads instead of searching for it.
    this.painted = new Map();
    this.gens = 2;
    this.gensSelect = document.getElementById('gens');
    this.themeName = 'light';
  }

  async start() {
    this.root = await eng.loadTree('tree.json?v=generation-folds-1');
    indexViewKeys(this.root);
    this.branchPicker = new BranchPicker(this.root.branches, (branches, solo) => this.applyBranchFilter(branches, solo));
    // A direct link must also be able to open a person or an entire line
    // whose connection to the main tree is unknown.
    const params = new URL(window.location.href).searchParams;
    const position = Number(params.get('review'));
    const target = Number.isInteger(position) && position > 0
      ? Array.from(this.root.byId.values()).filter(n => n.change)[position - 1]
      : null;
    const branch = this.branchPicker.groups.get(params.get('branch'));
    if (target) this.branchPicker.selected.add(target.branch);
    this.filterBranches();
    eng.expandDepth(this.root, 7);
    // The main dynastic line stays lit at all times: Рюрик → … → Иван IV Грозный.
    const ivan = eng.findByName(this.root, 'Иван IV Грозный');
    this.mainLine = new Set(ivan ? eng.lineage(ivan) : []);
    // The layout has to know who is on it too, to measure them at their weight.
    this.opts.main = this.mainLine;

    // The badge is drawn in the downloaded mono and its width decides how wide
    // the column has to be, so that one face must be here before the first
    // layout. That one, asked for by name — not `fonts.ready`, which is every
    // face on the page. index.html preloads it, so it is usually here already.
    if (document.fonts && document.fonts.load) {
      try { await document.fonts.load('500 10px "JetBrains Mono"'); } catch (e) {}
    }

    let saved = null;
    try { saved = localStorage.getItem('rurik-theme'); } catch (e) {}
    if (saved === 'light' || saved === 'dark') this.themeName = saved;
    let savedGens = null;
    try { savedGens = parseInt(localStorage.getItem('rurik-gens'), 10); } catch (e) {}
    this.buildGens(savedGens);
    try {
      const savedMode = localStorage.getItem('rurik-name-mode');
      if (Array.from(this.nameMode.options).some(option => option.value === savedMode)) this.nameMode.value = savedMode;
    } catch (e) {}
    this.opts.nameMode = this.nameMode.value;
    this.applyTheme();
    this.bind();
    const view = readView(location.hash, this.root.branches);
    if (view) this.openView(view);
    else if (target) this.openPerson(target);
    else if (branch) this.branchPicker.selectOnly(branch.id);
    else this.relayout(null, () => this.openingView());
    this.lastView = this.currentViewURL().hash;
    this.trackView = true;
  }

  openPerson(target) {
    for (let n = target; n.parent; n = n.parent) n.parent.open = true;
    eng.expandDepth(target, 1);
    this.relayout(null, () => {
      const n = this.shown.get(target.id);
      this.cam.s = Math.min(1, (this.viewport().w - 2 * EDGE) / n.w);
      this.centerOn(n);
    });
  }

  filterBranches() {
    eng.setTreeFilter(this.root, this.branchPicker.selected, this.showUnplaced);
    this.branchPicker.update(this.root.branchCounts.all, this.root.matchTotal);
  }

  applyBranchFilter(branches, solo = false) {
    if (branches) this.showUnplaced = true;
    this.filterBranches();
    if (!branches) { this.relayoutAroundView(); return; }
    eng.expandBranches(this.root, branches);
    if (solo) this.setMenu(false);
    this.relayout(null, () => this.fit());
  }

  setMenu(open) {
    if (open === this.menu.open) return;
    this.menuToggle.setAttribute('aria-expanded', String(open));
    if (open) {
      this.hideTip();
      if (this.narrow.matches) this.menu.showModal();
      else this.menu.show();
      this.menu.querySelector('.menu-body').scrollTop = 0;
    } else {
      this.menu.close();
      this.branchPicker.setOpen(false);
      this.menuToggle.focus({preventScroll: true});
    }
  }

  openView(view) {
    this.setMenu(false);
    this.hideTip();
    this.showUnplaced = view.showUnplaced;
    // Lines with no placed members were disabled in a gaps=0 view.
    this.branchPicker.selected = this.showUnplaced ? view.selected :
      new Set([...view.selected].filter(id => this.root.branchCounts.placed.has(id)));
    this.filterBranches();
    restoreCards(this.root, view);
    this.nameMode.value = Array.from(this.nameMode.options).some(o => o.value === view.nameMode) ? view.nameMode : 'full';
    this.opts.nameMode = this.nameMode.value;
    this.setGens(view.gens, true);
    this.themeName = view.theme;
    this.applyTheme();
    this.relayout(null, () => {
      const camera = restoreCamera(view.camera, this.state.nodes, this.viewport(), ZOOM_LEVELS[0], ZOOM_LEVELS.at(-1));
      if (camera) { this.cam = camera; this.applyCam(); }
      else this.openingView();
    });
  }

  currentViewURL() {
    return viewURL(location.href, this.root, {
      selected: this.branchPicker.selected, showUnplaced: this.showUnplaced,
      nameMode: this.nameMode.value, theme: this.themeName, gens: this.gens,
    }, this.state.nodes, this.cam, this.viewport());
  }

  updateViewURL(remember = true) {
    clearTimeout(this.viewTimer);
    this.viewTimer = 0;
    this.pendingUndo = null;
    const url = this.currentViewURL();
    if (remember && this.lastView && this.lastView !== url.hash) {
      this.undoViews.push(this.lastView);
      if (this.undoViews.length > UNDO_LIMIT) this.undoViews.shift();
      this.undoButton.disabled = false;
      this.showUndoHint();
    }
    this.lastView = url.hash;
    if (url.href !== location.href) {
      try { history.replaceState(history.state, '', url); } catch { /* The copy button also works in an embedded page. */ }
    }
    return url.href;
  }

  syncViewURL(defer = false, remember = true) {
    if (!this.trackView) return;
    if (defer) {
      // Coalesce a drag, pinch or wheel burst into one undo step. Resizes
      // use the same URL refresh but do not add a step of their own.
      this.pendingUndo = this.pendingUndo || remember;
      clearTimeout(this.viewTimer);
      if (!this.gestureActive) this.viewTimer = setTimeout(() => this.finishCameraMove(), 350);
    } else this.updateViewURL(remember);
  }

  finishCameraMove() {
    if (this.camFrame) this.applyCam();
    else if (this.pendingUndo != null) this.updateViewURL(this.pendingUndo);
  }

  undo() {
    this.finishCameraMove();
    const hash = this.undoViews.pop();
    if (!hash) return;
    const view = readView(hash, this.root.branches);
    // A shared link may override local preferences for this visit. Write
    // back only a preference the reader actually changed and then undid.
    try {
      if (this.themeName !== view.theme) localStorage.setItem('rurik-theme', view.theme);
      if (this.gens !== view.gens) localStorage.setItem('rurik-gens', String(view.gens));
      if (this.nameMode.value !== view.nameMode) localStorage.setItem('rurik-name-mode', view.nameMode);
    } catch {}
    this.trackView = false;
    this.openView(view);
    this.trackView = true;
    this.updateViewURL(false);
    this.undoButton.disabled = !this.undoViews.length;
  }

  showNotice(message, duration) {
    const notice = document.getElementById('share-notice');
    notice.textContent = message;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => { notice.textContent = ''; }, duration);
  }

  showUndoHint() {
    if (this.undoHintSeen) return;
    this.undoHintSeen = true;
    try {
      if (localStorage.getItem('rurik-undo-hint-seen')) return;
      localStorage.setItem('rurik-undo-hint-seen', '1');
    } catch {}
    this.showNotice('Отменить действие — ' + this.undoKeys, 2400);
  }

  async copyView() {
    const href = this.updateViewURL();
    try {
      await navigator.clipboard.writeText(href);
      if (this.narrow.matches) this.setMenu(false);
      this.showNotice('Ссылка на этот вид скопирована', 2800);
    } catch {
      const field = document.getElementById('share-url');
      field.value = href;
      document.getElementById('share-fallback').showModal();
      field.focus();
      field.select();
    }
  }

  // ---- layout ----------------------------------------------------------

  // Rows stay at their comfortable step while the tree fits the window at 1:1.
  // Once it doesn't, the step tightens — down to a floor where a 12px name
  // still clears its neighbour — so moderate openings need no zooming out.
  measured() {
    this.opts.rowH = this.ROW_BASE;
    let L = eng.layout(this.root, this.opts);
    const avail = this.viewport().h - 96;
    if (L.height > avail) {
      const want = Math.floor(this.ROW_BASE * (avail / L.height));
      const rowH = Math.max(this.ROW_MIN, Math.min(this.ROW_BASE, want));
      if (rowH !== this.opts.rowH) {
        this.opts.rowH = rowH;
        L = eng.layout(this.root, this.opts);
      }
    }
    return L;
  }

  // Keep a surviving card in the same place as the tree repacks. If the
  // filter removes everything in view, bring the nearest remaining card in.
  relayoutAroundView() {
    const { w, h } = this.viewport();
    const { x, y, s } = this.cam;
    const cx = (w / 2 - x) / s, cy = (h / 2 - y) / s;
    const before = this.state.nodes;
    this.relayout(null, () => {
      let anchor = null, inView = false, nearest = Infinity;
      for (const n of before) {
        if (!this.shown.has(n.id)) continue;
        const dx = Math.max(n.x - cx, cx - (n.x + n.w), 0);
        const dy = Math.abs(n.y - cy);
        const visible = dx * s <= w / 2 && dy * s <= h / 2;
        const distance = dx * dx + dy * dy;
        if (inView && !visible || visible === inView && distance >= nearest) continue;
        anchor = n;
        inView = visible;
        nearest = distance;
      }
      if (!anchor && this.state.nodes.length) {
        this.centerOn(this.state.nodes.find(n => !n.node.context) || this.state.nodes[0]);
        return;
      }
      if (anchor) {
        const now = this.shown.get(anchor.id);
        if (!inView) { this.centerOn(now); return; }
        this.cam.x += (anchor.x - now.x) * s;
        this.cam.y += (anchor.y - now.y) * s;
      }
      this.applyCam();
    });
  }

  relayout(anchorId, then) {
    // Cards are rebuilt below, so anything mid-flash is about to be detached.
    this.clearFlash();
    if (this.touchTip) this.hideTip();
    const prev = this.shown.get(anchorId);
    const L = this.measured();
    this.shown = new Map(L.nodes.map((n) => [n.id, n]));
    const main = this.mainLine || new Set();

    // The layout hands back fresh objects every time and nobody else holds
    // them, so the two things the painting still needs are written straight
    // onto them rather than into a thousand copies. Everything else a card
    // used to carry was a colour, and colours are the stylesheet's business.
    for (const n of L.nodes) {
      n.ty = n.y - 8;              // a card is 16px tall; hang it on its row
      n.royal = main.has(n.id);
    }
    for (const l of L.links) l.royal = main.has(l.id);
    // Ordinary branches first, the main line painted last so it sits on top.
    L.links.sort((a, b) => (a.royal === b.royal ? 0 : a.royal ? 1 : -1));

    // Only every other column is washed; the ones in between are the page's
    // own ground and need no rect at all.
    const g = this.opts.gapX;
    const bands = [];
    (L.colX || []).forEach((x, i) => {
      if (i % 2) bands.push({ x: x - g / 2, w: (L.colW[i] || 0) + g, h: L.height + 56 });
    });
    const linkedDepths = new Set(L.nodes.filter(n => !n.node.uncertainDepth).map(n => n.depth));
    const ticks = L.colX.flatMap((x, i) => ({
      depth: i + 1, x: x + (L.colW[i] || 0) / 2,
      label: (ROMAN[i + 1] || String(i + 1)) + (linkedDepths.has(i + 1) ? '' : '?'),
    }));

    this.state = {
      nodes: L.nodes, links: L.links, bands, ticks, nextParents: L.nextParents, width: L.width, height: L.height,
    };
    this.render();

    if (prev) {
      const now = this.shown.get(anchorId);
      if (now) {
        this.cam.x += (prev.x - now.x) * this.cam.s;
        this.cam.y += (prev.y - now.y) * this.cam.s;
      }
    }
    this.tickEls = [...this.ruler.querySelectorAll('.tick')];
    this.tickScale = null;
    if (then) then(); else this.applyCam();
    // Only once the camera has settled, because it decides who is under the
    // pointer now.
    this.resettleHover();
  }

  // The cards the pointer was over have just been thrown away and built again,
  // and a detached element never gets its pointerout — so nothing would ever
  // put the tooltip out. Work the hover out again from where the pointer
  // actually is. A click that opens a branch usually slides the clicked person
  // out from under the cursor; when it does, their card of dates goes with
  // them instead of trailing the cursor for the rest of the visit.
  resettleHover() {
    const p = this.tipPos;
    const under = p ? document.elementFromPoint(p.x, p.y) : null;
    const card = under && under.closest ? under.closest('[data-id]') : null;
    const staying = card && this.tipId === +card.dataset.id && this.tip.style.opacity === '1';

    clearTimeout(this.tipT);
    this.clearHi();
    this.hoverEl = card;

    if (!card) { this.hideTip(); return; }
    this.setHi(+card.dataset.id);
    // Still the same person under the pointer: they keep the card they already
    // earned. Anyone else has to be asked for it, the same as on a first hover.
    if (staying) this.showTip(card);
    else {
      this.hideTip();
      this.tipT = setTimeout(() => this.showTip(card), TIP_DELAY);
    }
  }

  render() {
    const s = this.state;

    this.grad.setAttribute('y2', s.height);
    // Build the logical scene once per layout. Mobile viewport culling only
    // changes display afterwards, so cards keep their identity for flashes,
    // long presses and incremental relayouts.
    this.paintBands(s.bands);
    this.paintWires(s.links);
    this.paintCards(s.nodes);
    this.sceneMode = null;
    this.cullBounds = null;
    this.cullScale = null;

    this.ruler.innerHTML = s.ticks.map((t, i) => {
      const last = i === s.ticks.length - 1;
      const expand = last && s.nextParents.length > 0;
      let label = 'Свернуть все колена после ' + t.label;
      if (expand) label = 'Раскрыть ' + (ROMAN[t.depth + 1] || t.depth + 1) + ' колено у показанных князей ' + t.label + ' колена';
      else if (last) label = 'Колено ' + t.label + ' — нет доступных потомков';
      return `<button type="button" class="tick" style="left:${t.x}px" data-depth="${t.depth}"
        aria-label="${label}" title="${label}" aria-disabled="${last && !expand}">${t.label}${expand ? '<sup aria-hidden="true">+</sup>' : ''}</button>`;
    }).join('');

    const context = s.nodes.filter(n => n.node.context).length;
    this.shownN.textContent = s.nodes.length - context;
    this.shownAll.textContent = this.root.matchTotal;
    document.getElementById('shown-context').textContent = context ? ' · предков ' + context : '';
    document.getElementById('context-key').hidden = !s.links.some(l => l.context);
    document.getElementById('btn-expand').textContent = this.branchPicker.all.checked ? 'Раскрыть всё' : 'Раскрыть выбранное';
    document.getElementById('empty-tree').hidden = this.root.matchTotal > 0;
  }

  // A fully-open tree is more than five thousand tree-pixels wide. At fit it
  // rasterises into a tiny picture and is cheap; at a readable phone zoom the
  // same promoted layer becomes a large tiled surface. The fixed SVG root
  // clips vectors at the screen, just like the old implementation did. At
  // every larger phone zoom, cull the HTML cards to the viewport plus
  // CULL_PAD as well. The crop moves only after the screen consumes its
  // reserve, so ordinary pointer frames still do transform writes and no
  // scene rebuild.
  paintViewport() {
    const s = this.state;
    if (!s.nodes.length) return;

    const r = this.cullViewport || (this.cullViewport = this.viewport());
    const phone = this.narrow.matches;
    const wholeIsSmall = phone &&
      s.width * this.cam.s <= r.w + CULL_PAD * 2 &&
      s.height * this.cam.s <= r.h + CULL_PAD * 2;

    if (!phone || wholeIsSmall) {
      if (this.sceneMode === 'all') return;
      for (const n of s.nodes) this.setCulled(this.painted.get(n.id), false);
      this.sceneMode = 'all';
      this.cullBounds = null;
      this.cullScale = this.cam.s;
      return;
    }

    const scale = this.cam.s || 1;
    const view = {
      left: -this.cam.x / scale,
      top: -this.cam.y / scale,
      right: (r.w - this.cam.x) / scale,
      bottom: (r.h - this.cam.y) / scale,
    };
    // Zooming in keeps the old crop safe, but makes its layer larger on screen;
    // prune after one ordinary zoom step. Zooming out is already covered by
    // the containment test as the viewport expands.
    const scaleMoved = !this.cullScale || scale / this.cullScale > 1.25;
    const inside = this.cullBounds &&
      view.left >= this.cullBounds.left && view.top >= this.cullBounds.top &&
      view.right <= this.cullBounds.right && view.bottom <= this.cullBounds.bottom;
    if (this.sceneMode === 'crop' && !scaleMoved && inside) return;

    const pad = CULL_PAD / scale;
    const bounds = {
      left: Math.floor(view.left - pad),
      top: Math.floor(view.top - pad),
      right: Math.ceil(view.right + pad),
      bottom: Math.ceil(view.bottom + pad),
    };
    for (const n of s.nodes) {
      const visible = n.x + n.w + 20 >= bounds.left && n.x - 20 <= bounds.right &&
        n.ty + (n.caption ? 46 : 38) >= bounds.top && n.ty - 20 <= bounds.bottom;
      this.setCulled(this.painted.get(n.id), !visible);
    }

    this.sceneMode = 'crop';
    this.cullBounds = bounds;
    this.cullScale = scale;
  }

  setCulled(el, off) {
    if (!el || el._culled === off) return;
    el._culled = off;
    el.style.display = off ? 'none' : '';
  }

  paintBands(bands) {
    this.bandRects.innerHTML = bands.map((b) =>
      `<rect x="${b.x}" y="-44" width="${b.w}" height="${b.h}"></rect>`).join('');
  }

  paintWires(links) {
    this.wires.innerHTML = links.map((l) =>
      `<path d="${l.d}" data-link="${l.id}" data-branch="${esc(l.branch)}" class="${l.royal ? 'royal' : ''}${l.context ? ' context' : ''}"></path>`).join('');
  }

  // ---- cards -----------------------------------------------------------

  // Opening a branch usually changes a handful of people and moves everybody
  // below them. Rebuilding all thousand cards to show three costs the same as
  // building the tree from nothing, which is what it used to do. So whoever
  // stays, stays: they are moved, and told only what actually changed about
  // them. Only genuinely new people are parsed — all of them in one string,
  // because for building many elements at once nothing beats the parser.
  //
  // Nobody overlaps, so the order the cards sit in the document says nothing
  // and new ones can simply go on the end.
  paintCards(nodes) {
    const live = this.painted;
    const fresh = [];
    for (const n of nodes) {
      const el = live.get(n.id);
      if (el) this.recard(el, n);
      else fresh.push(n);
    }

    if (fresh.length) {
      const tpl = document.createElement('template');
      tpl.innerHTML = fresh.map((n) => this.cardHTML(n)).join('');
      let i = 0;
      for (const el of tpl.content.children) {
        const n = fresh[i++];
        el._was = n;
        el._badge = n.badge ? el.querySelector('.badge') : null;
        el._caption = n.caption ? el.lastElementChild : null;
        live.set(n.id, el);
      }
      this.cards.appendChild(tpl.content);
    }

    if (live.size > nodes.length) {
      const on = new Set(nodes.map((n) => n.id));
      for (const [id, el] of live) {
        if (!on.has(id)) { el.remove(); live.delete(id); }
      }
    }
  }

  // What a card carries is what is its own: where it sits, and the four things
  // about it the stylesheet needs to know. Everything else is colour, and
  // colour is treestyle.css's business.
  cardHTML(n) {
    return `<div class="node${n.royal ? ' royal' : ''}${(n.depth - 1) % 2 ? ' band-b' : ''}` +
      `${n.solid ? ' solid' : ''}${n.partial ? ' partial' : ''}${n.node.context ? ' context' : ''}" data-id="${n.id}" data-branch="${esc(n.node.branch)}"` +
      ` aria-label="${esc(n.node.name)}"` +
      ` style="left:${n.x}px;top:${n.ty}px">` +
      `<span class="dot"></span>` +
      `<span class="name">${esc(n.name)}</span>` +
      (n.badge ? `<span class="badge">${n.count}</span>` : '') +
      (n.caption ? `<span class="caption">${esc(n.caption)}</span>` : '') +
    `</div>`;
  }

  // Somebody who was already on screen. A name never changes and neither does
  // the column or the main line, so the only things that can have moved are
  // the position and what the mark has to say.
  recard(el, n) {
    const was = el._was;
    el.classList.toggle('context', n.node.context);
    if (was.solid !== n.solid) el.classList.toggle('solid', n.solid);
    if (was.name !== n.name) el.querySelector('.name').textContent = n.name;
    if (was.x !== n.x || was.ty !== n.ty) {
      el.style.left = n.x + 'px';
      el.style.top = n.ty + 'px';
    }
    if (was.badge !== n.badge) {
      if (n.badge) el._badge = el.insertBefore(span('badge', n.count), el._caption);
      else if (el._badge) { el._badge.remove(); el._badge = null; }
    } else if (n.badge && was.count !== n.count) {
      el._badge.textContent = n.count;
    }
    if (was.partial !== n.partial) el.classList.toggle('partial', n.partial);
    if (was.caption !== n.caption) {
      if (!n.caption) { el._caption.remove(); el._caption = null; }
      else if (el._caption) el._caption.textContent = n.caption;
      else el._caption = el.appendChild(span('caption', n.caption));
    }
    el._was = n;
  }

  // ---- camera ----------------------------------------------------------

  applyCam(deferViewURL = false, remember = true) {
    if (this.camFrame) {
      cancelAnimationFrame(this.camFrame);
      this.camFrame = 0;
    }
    const c = this.cam;
    this.syncViewURL(deferViewURL, remember);
    this.paintViewport();
    this.svgWorld.setAttribute('transform',
      'translate(' + c.x + ' ' + c.y + ') scale(' + c.s + ')');
    this.camEl.style.transform = 'translate3d(' + c.x + 'px,' + c.y + 'px,0) scale(' + c.s + ')';
    this.ruler.style.transform = 'translateX(' + c.x + 'px) scale(' + c.s + ',1)';
    if (this.tickScale === c.s) return;
    this.tickScale = c.s;
    if (ZOOM_LEVELS.includes(c.s)) this.zoomSelect.value = String(c.s);
    else {
      this.customZoom.textContent = Math.round(c.s * 100) + '%';
      this.zoomSelect.value = '';
    }
    this.zoomOut.disabled = c.s <= ZOOM_LEVELS[0];
    this.zoomIn.disabled = c.s >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
    this.ruler.style.setProperty('--tick-inverse', 1 / c.s);
    this.thinTicks();
  }

  // Touchmove can arrive more often than the display can paint. Keep the
  // newest camera coordinates, but write them only once for the next frame.
  queueCam() {
    if (this.camFrame) return;
    this.camFrame = requestAnimationFrame(() => {
      this.camFrame = 0;
      this.applyCam(true);
    });
  }

  // Keep the last two numbers reachable even at overview zoom: one opens
  // the next generation, the other folds the one just opened.
  thinTicks() {
    if (!this.tickEls || !this.tickEls.length) return;
    const s = this.cam.s, gap = 54;
    const xs = this.state.ticks.map(t => t.x * s);
    const end = xs.length - 1;
    if (end > 0 && xs[end] - xs[end - 1] < gap) {
      const middle = (xs[end] + xs[end - 1]) / 2;
      xs[end - 1] = middle - gap / 2;
      xs[end] = middle + gap / 2;
    }
    let last = -Infinity;
    this.tickEls.forEach((tick, i) => {
      const tail = i >= end - 1;
      const show = tail || (xs[i] - last >= gap && xs[end - 1] - xs[i] >= gap);
      if (show) last = xs[i];
      tick.style.display = show ? '' : 'none';
      if (tail) tick.style.left = (xs[i] / s) + 'px';
    });
  }

  // The stage is only measurable once the stylesheet has been applied; until
  // then fall back to the window, which a `position:fixed; inset:0` stage
  // matches exactly. Waiting for a frame instead would hang the whole page in
  // a background tab, where rAF never fires.
  viewport() {
    return {
      w: this.stage.clientWidth || window.innerWidth,
      h: this.stage.clientHeight || window.innerHeight,
    };
  }

  centerOn(node) {
    const { w, h } = this.viewport();
    this.cam.x = w / 2 - (node.x + node.w / 2) * this.cam.s;
    this.cam.y = h / 2 - node.y * this.cam.s;
    this.applyCam();
  }

  fit() {
    const r = this.viewport();
    const w = this.state.width || 1, h = this.state.height || 1;
    // The margin the fit leaves around the tree is a fixed frame on a desktop
    // window and a share of the window on a phone, where 200px of padding
    // would leave almost nothing to fit into.
    const track = this.ruler.parentElement.getBoundingClientRect();
    const top = track.bottom;
    const room = Math.max(1, r.h - top);
    const padW = Math.min(200, r.w * 0.18), padH = Math.min(160, room * 0.18);
    const usableWidth = Math.min(r.w - padW, track.width - 2 * EDGE);
    const s = Math.max(ZOOM_LEVELS[0], Math.min(1.15, usableWidth / w, (room - padH) / h));
    this.cam.s = s;
    this.cam.x = Math.min((r.w - w * s) / 2, track.width - EDGE - w * s);
    this.cam.y = top + (room - h * s) / 2;
    this.applyCam();
  }

  // Keep names at reading size on phones and fit the opening tree on desktop.
  openingView() {
    if (!this.narrow.matches) { this.fit(); return; }
    const r = this.viewport();
    const h = this.state.height || 1;
    this.cam.s = 1;
    this.cam.x = EDGE;
    const track = this.ruler.parentElement.getBoundingClientRect();
    if (this.state.ticks.length === 2) {
      this.cam.x = Math.max(8, Math.min(EDGE, track.width - EDGE - this.state.ticks[1].x));
    }
    // Centred while the opening generations fit; otherwise from the top down.
    const top = track.bottom + 8;
    this.cam.y = top + Math.max(0, (r.h - top - h) / 2);
    this.applyCam();
  }

  // Slides the camera sideways — never zooms, the scale is the reader's to
  // set — so that what a click just opened is on screen. When the new
  // generations are too wide for that, the clicked one goes to the left edge
  // and the rest runs off to the right, which is the way the tree reads.
  revealRange(left, right, width = this.viewport().w) {
    const minX = EDGE - left * this.cam.s;
    const maxX = width - EDGE - right * this.cam.s;
    this.cam.x = Math.max(minX, Math.min(this.cam.x, maxX));
  }

  expandLastGeneration() {
    const parents = this.state.nextParents;
    const middleY = (this.viewport().h / 2 - this.cam.y) / this.cam.s;
    const anchor = parents.reduce((nearest, parent) =>
      Math.abs(parent.y - middleY) < Math.abs(nearest.y - middleY) ? parent : nearest);
    eng.expandNextGeneration(parents);
    this.relayout(anchor.id, () => {
      const [previous, last] = this.state.ticks.slice(-2);
      this.revealRange(previous.x, this.state.width);
      this.revealRange(last.x, last.x, this.ruler.parentElement.clientWidth);
      this.applyCam();
    });
  }

  zoomTo(scale, cx, cy, queued) {
    const r = this.stage.getBoundingClientRect();
    const px = cx == null ? r.width / 2 : cx - r.left;
    const py = cy == null ? r.height / 2 : cy - r.top;
    const c = this.cam;
    const ns = Math.max(ZOOM_LEVELS[0], Math.min(ZOOM_LEVELS[ZOOM_LEVELS.length - 1], scale));
    c.x = px - (px - c.x) * (ns / c.s);
    c.y = py - (py - c.y) * (ns / c.s);
    c.s = ns;
    if (queued) this.queueCam(); else this.applyCam();
  }

  // ---- theme -----------------------------------------------------------

  // One attribute, and the stylesheet repaints the lot: marks, names, wires,
  // the wash behind the columns, the word on the button. Nothing is measured
  // and nothing is rebuilt — a colour cannot move anybody.
  setTheme(name) {
    this.themeName = name;
    try { localStorage.setItem('rurik-theme', name); } catch (e) {}
    this.applyTheme();
    this.syncViewURL();
  }

  applyTheme() {
    document.documentElement.setAttribute('data-theme', this.themeName);
  }

  // ---- how many generations a click opens ------------------------------

  buildGens(saved) {
    for (let i = 1; i <= MAX_GENS; i++) {
      this.gensSelect.add(new Option(i + ' ' + generations(i), String(i)));
    }
    this.setGens(saved >= 1 && saved <= MAX_GENS ? saved : this.gens, true);
  }

  setGens(n, quiet) {
    this.gens = Math.max(1, Math.min(MAX_GENS, n | 0));
    this.gensSelect.value = String(this.gens);
    if (quiet) return;
    try { localStorage.setItem('rurik-gens', String(this.gens)); } catch (e) {}
    this.syncViewURL();
  }

  // ---- input -----------------------------------------------------------

  bind() {
    const st = this.stage;

    this.ruler.addEventListener('click', e => {
      const tick = e.target.closest('[data-depth]');
      if (!tick || tick.getAttribute('aria-disabled') === 'true') return;
      const depth = Number(tick.dataset.depth);
      if (depth === this.state.ticks.at(-1).depth) this.expandLastGeneration();
      else {
        eng.foldAfterGeneration(this.root, depth);
        this.relayoutAroundView();
      }
      if (e.detail === 0) this.ruler.querySelector('[data-depth="' + depth + '"]')?.focus({preventScroll: true});
    });
    this.undoButton.addEventListener('click', () => this.undo());
    this.menuToggle.addEventListener('click', () => this.setMenu(!this.menu.open));
    document.getElementById('menu-close').addEventListener('click', () => this.setMenu(false));
    this.menu.addEventListener('cancel', e => {
      e.preventDefault();
      this.setMenu(false);
    });
    this.menu.addEventListener('click', e => {
      // A tap on the modal backdrop targets the dialog itself.
      if (e.target === this.menu) this.setMenu(false);
    });
    const helpButton = document.getElementById('btn-help');
    const help = document.getElementById('tree-help');
    helpButton.addEventListener('click', () => {
      help.hidden = !help.hidden;
      helpButton.setAttribute('aria-expanded', String(!help.hidden));
    });
    document.getElementById('btn-share').addEventListener('click', () => this.copyView());
    window.addEventListener('hashchange', e => {
      clearTimeout(this.viewTimer);
      this.viewTimer = 0;
      this.pendingUndo = null;
      const view = readView(location.hash, this.root.branches);
      if (view) {
        this.trackView = false;
        this.openView(view);
        this.lastView = this.currentViewURL().hash;
        this.undoViews.length = 0;
        this.undoButton.disabled = true;
        this.trackView = true;
      } else if (new URLSearchParams(new URL(e.oldURL).hash.slice(1)).has('view')) {
        location.reload();
      }
    });
    window.addEventListener('blur', () => this.finishCameraMove());
    this.nameMode.addEventListener('change', () => {
      this.opts.nameMode = this.nameMode.value;
      try { localStorage.setItem('rurik-name-mode', this.nameMode.value); } catch (e) {}
      this.relayoutAroundView();
    });
    document.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.isComposing || document.getElementById('share-fallback').open) return;
      this.finishCameraMove();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey &&
          (e.code === 'KeyZ' || e.key.toLowerCase() === 'z') &&
          !e.target.closest('input:not([type="checkbox"]), textarea, [contenteditable]:not([contenteditable="false"])') &&
          this.undoViews.length) {
        e.preventDefault();
        this.undo();
        return;
      }
      if (e.key !== 'Escape') return;
      if (this.menu.open) {
        e.preventDefault();
        if (!this.narrow.matches && !this.branchPicker.panel.hidden) this.branchPicker.setOpen(false, true);
        else this.setMenu(false);
      } else if (this.tipId) this.hideTip();
    });
    const fitFromMenu = () => {
      if (this.narrow.matches) this.setMenu(false);
      this.fit();
    };
    document.getElementById('btn-collapse').addEventListener('click', () => {
      eng.collapseAll(this.root); this.root.open = true; this.relayout(null, fitFromMenu);
    });
    document.getElementById('btn-expand').addEventListener('click', () => {
      eng.expandAll(this.root); this.relayout(null, fitFromMenu);
    });
    document.getElementById('btn-fit').addEventListener('click', fitFromMenu);
    this.themeBtn.addEventListener('click', () => {
      this.setTheme(this.themeName === 'dark' ? 'light' : 'dark');
    });
    this.zoomSelect.addEventListener('change', () => this.zoomTo(Number(this.zoomSelect.value)));
    this.zoomIn.addEventListener('click', () => this.zoomTo(ZOOM_LEVELS.find(s => s > this.cam.s) ?? this.cam.s));
    this.zoomOut.addEventListener('click', () => this.zoomTo(ZOOM_LEVELS.findLast(s => s < this.cam.s) ?? this.cam.s));

    this.gensSelect.addEventListener('change', () => this.setGens(Number(this.gensSelect.value)));
    this.gensSelect.addEventListener('wheel', (e) => {
      if (this.narrow.matches) return;
      e.preventDefault();
      this.gensAcc = (this.gensAcc || 0) + e.deltaY * (e.deltaMode === 1 ? 18 : 1);
      if (Math.abs(this.gensAcc) < 24) return;
      const step = this.gensAcc > 0 ? 1 : -1;
      this.gensAcc = 0;
      this.setGens(this.gens + step);
    }, { passive: false });
    document.addEventListener('pointerdown', (e) => {
      if (!this.gestureActive) this.finishCameraMove();
      if (e.target.closest('#share-fallback')) return;
      if (this.touchTip && !this.tip.contains(e.target)) this.hideTip();
      if (this.menu.open && !this.narrow.matches && !e.target.closest('#tree-menu, #menu-toggle')) this.setMenu(false);
    }, true);

    st.addEventListener('wheel', (e) => {
      if (e.target.closest('#strip, #tip, #empty-tree')) return;
      e.preventDefault();
      const factor = Math.pow(0.9988, e.deltaY * (e.deltaMode === 1 ? 18 : 1));
      this.zoomTo(this.cam.s * factor, e.clientX, e.clientY, true);
    }, { passive: false });

    let drag = null, moved = 0;
    const pts = new Map();
    st.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#strip, #tip, #empty-tree')) return;
      this.holdTriggered = false;
      this.lastInput = e.pointerType;
      if (e.button !== 0) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.gestureActive = true;
      if (pts.size === 2) {
        this.cancelLongPress();
        moved = Infinity;
        drag = null; this.pinch = this.pinchState(pts); return;
      }
      drag = { x: e.clientX, y: e.clientY, cx: this.cam.x, cy: this.cam.y };
      moved = 0;
      st.classList.add('grabbing');
      const card = e.target.closest && e.target.closest('[data-id]');
      if (e.pointerType === 'touch') {
        this.hideTip();
        this.tipPos = null;
        if (card) this.startLongPress(card, {x: e.clientX, y: e.clientY});
      }
    });
    st.addEventListener('pointermove', (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (hovers(e) && !this.touchTip) this.tipPos = { x: e.clientX, y: e.clientY };
      if (pts.size === 2 && this.pinch) { this.doPinch(pts); return; }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      const wasMoved = moved > 4;
      moved = Math.max(moved, Math.abs(dx) + Math.abs(dy));
      if (moved <= 4) return;
      if (!wasMoved && moved > 4) {
        this.cancelLongPress(); this.hideTip();
        // Once this is certainly a drag, keep its stream on the stage instead
        // of hit-testing hundreds of cards as they pass under the finger.
        if (st.setPointerCapture && (!st.hasPointerCapture || !st.hasPointerCapture(e.pointerId))) {
          try { st.setPointerCapture(e.pointerId); } catch (err) {}
        }
      }
      this.cam.x = drag.cx + dx; this.cam.y = drag.cy + dy;
      this.queueCam();
    });
    const up = (e) => {
      if (!pts.delete(e.pointerId)) return;
      if (pts.size < 2) this.pinch = null;
      drag = null; st.classList.remove('grabbing');
      this.cancelLongPress();
      this.gestureActive = pts.size > 0;
      if (!this.gestureActive) this.finishCameraMove();
    };
    st.addEventListener('pointerup', up);
    st.addEventListener('pointercancel', e => { up(e); if (this.touchTip) this.hideTip(); });
    st.addEventListener('pointerleave', up);

    this.camEl.addEventListener('click', (e) => {
      if (moved > 4 || this.holdTriggered) return;
      const card = e.target.closest('[data-id]');
      if (!card) return;
      const n = this.find(+card.dataset.id);
      if (!n) return;
      const before = new Set(this.state.nodes.map((v) => v.id));
      eng.toggle(n, e.altKey || e.shiftKey ? MAX_GENS : this.gens);
      this.relayout(n.id, () => {
        // A fold leaves nothing new to look at; only an opening moves the
        // camera and lights anything up.
        const fresh = this.state.nodes.filter((v) => !before.has(v.id));
        if (fresh.length) {
          const right = fresh.reduce((x, v) => Math.max(x, v.x + v.w), 0);
          this.revealRange(this.shown.get(n.id).x, right);
        }
        this.applyCam();
        // Only the generation that answers the click is lit, not everything
        // under it. A twenty-generation opening puts a thousand glowing nodes
        // on screen, none of which the compositor can help with, and the row
        // of children already says where the new growth hangs from. The camera
        // still takes the whole opening into account.
        const kids = fresh.filter((v) => v.node && v.node.parent === n);
        if (kids.length) this.flash(kids.map((v) => v.id), true);
      });
    });
    st.addEventListener('contextmenu', (e) => {
      const card = e.target.closest && e.target.closest('[data-id]');
      if (!card) return;
      e.preventDefault();
      if (this.lastInput === 'touch' || e.pointerType === 'touch') return;
      const n = this.find(+card.dataset.id);
      if (n) this.hideAnimated(n, card);
    });
    this.camEl.addEventListener('pointerover', (e) => {
      if (!hovers(e)) return;
      const card = e.target.closest('[data-id]');
      if (!card) return;
      clearTimeout(this.tipLeave);
      if (card === this.hoverEl && this.tipId) return;
      this.hideTip();
      this.hoverEl = card;
      this.setHi(+card.dataset.id);
      // The line back to Рюрик lights at once — that is the answer to moving
      // the pointer. The card of dates is a second question, and waits to be
      // asked properly.
      clearTimeout(this.tipT);
      this.tipT = setTimeout(() => this.showTip(card), TIP_DELAY);
    });
    this.camEl.addEventListener('pointerout', (e) => {
      if (!hovers(e)) return;
      const card = e.target.closest('[data-id]');
      if (!card) return;
      if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[data-id]') === card) return;
      this.hoverEl = null;
      clearTimeout(this.tipT);
      this.clearHi();
      if (!this.tip.contains(e.relatedTarget)) this.tipLeave = setTimeout(() => this.hideTip(), 180);
    });
    this.tip.addEventListener('pointerenter', () => clearTimeout(this.tipLeave));
    this.tip.addEventListener('pointerleave', e => { if (hovers(e) && !this.touchTip) this.hideTip(); });
    this.narrow.addEventListener('change', () => {
      this.setMenu(false); this.hideTip();
      this.cullViewport = null; this.sceneMode = null; this.tickScale = null;
      this.applyCam(true, false);
    });
    window.addEventListener('resize', () => {
      this.cullViewport = null; this.sceneMode = null; this.tickScale = null;
      this.applyCam(true, false);
    });
  }

  pinchState(pts) {
    const a = [...pts.values()];
    return { d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), s: this.cam.s };
  }
  doPinch(pts) {
    const a = [...pts.values()];
    const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
    if (!this.pinch.d) return;
    this.zoomTo(this.pinch.s * d / this.pinch.d, (a[0].x + a[1].x) / 2, (a[0].y + a[1].y) / 2, true);
  }

  startLongPress(card, pos) {
    this.cancelLongPress();
    this.lp = setTimeout(() => {
      this.lp = null;
      this.holdTriggered = true;
      this.tipPos = pos;
      this.touchTip = true;
      this.setHi(+card.dataset.id);
      this.showTip(card);
    }, 550);
  }
  cancelLongPress() { if (this.lp) { clearTimeout(this.lp); this.lp = null; } }

  hideAnimated(node, card) {
    if (!eng.hide(node)) return;
    const stage = this.stage.getBoundingClientRect();
    const from = card.getBoundingClientRect();
    this.clearHi();
    this.hideTip();
    this.relayout(null, () => {
      const target = this.shown.get(node.parent.id);
      this.centerOn(target);
      this.flash(target.id);

      // The pulse is a round, non-scaling SVG stroke. Even when the whole
      // dynasty fits on screen, its destination shows up at screen size.
      const targetX = target.x + target.w / 2;
      const pulse = document.createElementNS(this.wires.namespaceURI, 'path');
      pulse.setAttribute('d', 'M' + targetX + ',' + target.y + 'h0');
      pulse.classList.add('fold-pulse');
      pulse.addEventListener('animationend', () => pulse.remove(), { once: true });
      this.wires.appendChild(pulse);

      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const ghost = card.cloneNode(true);
      ghost.removeAttribute('data-id');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.classList.add('fold-ghost');
      const left = from.left - stage.left, top = from.top - stage.top;
      ghost.style.left = left + 'px';
      ghost.style.top = top + 'px';
      this.stage.appendChild(ghost);

      const s = this.cam.s, shrink = 0.2;
      const dx = this.cam.x + targetX * s - left - from.width * shrink / 2;
      const dy = this.cam.y + target.y * s - top - from.height * shrink / 2;
      const flight = ghost.animate([
        { transform: 'translate(0,0) scale(' + s + ')', opacity: 1 },
        { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + s * shrink + ')', opacity: 0 },
      ], { duration: 430, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' });
      flight.onfinish = flight.oncancel = () => ghost.remove();
    });
  }

  // Lights a node, or a whole crop of them, in the flash colour: after a fold,
  // the parent that swallowed the branch; after an opening, everything that
  // just appeared. Classes rather than inline styles, so opening a
  // thousand-node branch costs two class writes per node, not a stylesheet.
  flash(ids, withWires) {
    this.clearFlash();
    const els = [];
    for (const id of (Array.isArray(ids) ? ids : [ids])) {
      const card = this.painted.get(id);
      if (card) els.push(card);
      // A wire is named after the node it carries, so it is new exactly when
      // that node is. After a fold nothing new arrived, and the parent's own
      // wire has no business lighting up.
      if (!withWires) continue;
      const wire = this.wires.querySelector('[data-link="' + id + '"]');
      if (wire) els.push(wire);
    }
    if (!els.length) return;
    for (const el of els) el.classList.add('flashing', 'flash');
    this.flashEls = els;
    this.flashTimers = [setTimeout(() => {
      for (const el of els) el.classList.remove('flash');
      this.flashTimers.push(setTimeout(() => this.clearFlash(), 880));
    }, 520)];
  }

  // A second flash must not cancel the first one mid-way and strand it lit.
  clearFlash() {
    (this.flashTimers || []).forEach(clearTimeout);
    this.flashTimers = [];
    for (const el of this.flashEls || []) el.classList.remove('flash', 'flashing');
    this.flashEls = null;
  }

  // Everyone in the dynasty, whether they are on screen or not — as against
  // `shown`, which is only what the last layout put there. The engine builds
  // this once at load; walking the tree for it on every hover was the old way.
  find(id) { return this.root.byId.get(id); }

  // ---- hover -----------------------------------------------------------

  setHi(id) {
    const n = this.find(id);
    if (!n) return;
    // Clearing first rather than dropping the list: a trace that is never put
    // out stays lit for the life of the card.
    this.clearHi();
    for (const i of eng.lineage(n)) {
      const card = this.painted.get(i);
      if (card) { card.classList.add('lit'); this.hi.push(card); }
      const path = this.wires.querySelector('[data-link="' + i + '"]');
      if (path) { path.classList.add('lit'); this.hi.push(path); }
    }
  }
  clearHi() { for (const el of this.hi) el.classList.remove('lit'); this.hi = []; }

  showTip(card) {
    const n = this.shown.get(+card.dataset.id);
    if (!n) { this.hideTip(); return; }
    this.tipId = n.id;
    this.tipName.textContent = n.node.name;
    this.tipYears.textContent = n.years;
    const src = n.node;
    document.getElementById('tip-branch').textContent = [
      this.branchPicker.groups.get(src.branch)?.label, src.context && 'Предок выбранной ветви',
    ].filter(Boolean).join(' · ');
    const reasons = [];
    const byFilter = n.children.filtered.filter(k => !k.hidden);
    const byBoth = n.children.filtered.filter(k => k.hidden);
    for (const [label, children] of [
      ['Скрыто фильтром', byFilter], ['Скрыто вручную', n.children.manual], ['Скрыто и фильтром, и вручную', byBoth],
    ]) {
      if (!children.length) continue;
      const names = children.slice(0, 3).map(child => child.name).join(', ');
      const more = children.length > 3 ? ' и ещё ' + (children.length - 3) : '';
      reasons.push(label + ' (' + children.length + ') — ' + names + more + '.');
    }
    if (byBoth.length) reasons.push('Чтобы вернуть скрытых обоими способами, включите ветвь и щёлкните по имени родителя.');
    else if (n.children.manual.length) reasons.push('Щелчок по имени родителя вернёт скрытых вручную.');
    document.getElementById('tip-children').textContent = reasons.join('\n');
    const bits = [src.uncertainDepth ? 'колено от Рюрика не установлено' : 'колено ' + n.depth];
    if (src.descendants) bits.push('потомков ' + src.descendants);
    this.tipMeta.textContent = bits.join('  ·  ');
    this.tipNote.textContent = src.note;
    this.tipRelative.textContent = eng.relativeDate(src);
    this.tipSources.replaceChildren(...src.sources.map((url, i) => {
      const link = document.createElement('a');
      link.textContent = src.sources.length === 1 ? 'Источник' : 'Источник ' + (i + 1);
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return link;
    }));
    card.setAttribute('aria-describedby', 'tip');
    this.tip.setAttribute('aria-hidden', 'false');
    this.tip.style.opacity = '1';
    this.moveTip();
  }
  moveTip() {
    if (this.tip.style.opacity !== '1' || !this.tipPos) return;
    const r = this.stage.getBoundingClientRect();
    const w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    let x = this.tipPos.x - r.left + 14, y = this.tipPos.y - r.top - h - 12;
    if (x + w > r.width - 8) x = this.tipPos.x - r.left - w - 14;
    if (y < 36) y = this.tipPos.y - r.top + 18;
    x = Math.max(8, Math.min(x, r.width - w - 8));
    y = Math.max(8, Math.min(y, r.height - h - 8));
    this.tip.style.transform = 'translate(' + x + 'px,' + y + 'px)';
  }
  hideTip() {
    clearTimeout(this.tipT);
    clearTimeout(this.tipLeave);
    this.painted.get(this.tipId)?.removeAttribute('aria-describedby');
    if (this.touchTip) {
      this.touchTip = false;
      this.tipPos = null;
      this.clearHi();
    }
    this.tipId = null;
    this.tip.setAttribute('aria-hidden', 'true');
    this.tip.style.opacity = '0';
    this.tip.style.transform = 'translate(-9999px,-9999px)';
  }
}

new Observatory().start();
