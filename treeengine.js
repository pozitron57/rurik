// Layout engine for the Rurikid tree.
// Guarantees: within a column, cards are separated by at least rowH (mean-of-extremes
// tidy layout over disjoint leaf ranges), and column width equals the widest label in
// that column, so labels can never collide vertically or horizontally.

let _ctx = null;
function measurer(font) {
  if (!_ctx) _ctx = document.createElement('canvas').getContext('2d');
  _ctx.font = font;
  return _ctx;
}

// A name never changes and neither do the two faces the layout is set in, so
// a width is worth exactly one measurement for the life of the page. It earns
// its keep on a tree that does not fit the window: that is laid out twice,
// once to discover it and once at the tighter row, and the widths cannot have
// moved between the two. Keys are bounded by the data — a name, a descendant
// count, a caption — so the map cannot grow without end.
const _widths = new Map();

function measure(text, font) {
  const key = font + '\u0000' + text;
  let w = _widths.get(key);
  if (w === undefined) _widths.set(key, w = measurer(font).measureText(text).width);
  return w;
}

let _uid = 0;

// Most patronymics have a regular ending. A few older forms do not;
// Бабич and Путятич also occur as family names and are kept.
const patronymic = /\s+\(?[А-ЯЁ][а-яё]*(?:ович|евич|ёвич|лавич|вна|ична|ьич|полчич|итич|кулич|зьмич)(?:\(\?\)|\??\)?)?(?=[\s,.?]|$)/g;

function shortNames(name) {
  const without = name.replace(patronymic, word => word.trim() === 'Гориславич' ? word : '');
  const bare = name.replace(/^(?:св\.|кн\.|Царевич|Вещий)\s+/, '');
  // Keep genuinely alternative given names, question marks and unnamed entries.
  const match = bare.match(/^[А-ЯЁа-яё-]+\??(?: или [А-ЯЁ][а-яё-]+| \((?:Василько|Михаил|Андриан|Дмитрий|Кир|Святослав|Георгий)\??\)\??)?/);
  const given = /^(Четвёртый сын|Кто-то|Дети|Сын$|кн\.)/.test(name) ? name : match?.[0] || name;
  return {full: name, 'no-patronymic': without, given};
}

const dateText = value => (value || '').trim().replace(/^\?$/, '')
  .replace(/^>\s*/, 'после ').replace(/^<\s*/, 'до ');

function lifeDates(b, d) {
  if (/^(?:не |до |после )/.test(b) && /^(?:не |до |после )/.test(d)) {
    return 'Рождение — ' + b + ' · смерть — ' + d;
  }
  if (b && d) return b + ' — ' + d;
  if (b) return 'Рождение — ' + b + ' · дата смерти неизвестна';
  if (d) return 'Дата рождения неизвестна · смерть — ' + d;
  return 'Даты рождения и смерти не установлены';
}

export async function loadTree(url) {
  const raw = await (await fetch(url, {cache: 'no-cache'})).json();
  const root = adopt(raw, null, 0);
  root.branches = (raw.branches || [{id: 'uncertain', label: 'Ветвь не установлена'}])
    .filter(b => b.id !== 'early');
  index(root);
  return root;
}

// Drop the source file's spacer rows — a row with no name and nobody under it,
// left from the drawing this page replaced. A spacer that does have children
// stays, and the file holds exactly one: the root everybody hangs from.
function adopt(src, parent, depth) {
  const birth = dateText(src.birth), death = dateText(src.death);
  const inherited = parent && !src.standalone ? parent.branch : null;
  const n = {
    id: ++_uid,
    name: src.name || '',
    labels: shortNames(src.name || ''),
    years: lifeDates(birth, death),
    birth, death,
    dated: Boolean(birth || death),
    familyDates: [birth && 'р. ' + birth, death && 'ум. ' + death].filter(Boolean).join(', '),
    unplaced: Boolean(src.unplaced),
    standalone: Boolean(src.standalone || src.unplaced),
    uncertainDepth: Boolean(src.unplaced || (parent && parent.uncertainDepth)),
    branch: src.branch === 'early' ? null : src.branch || (src.unplaced ? 'uncertain' : inherited),
    change: src.change || '',
    note: src.note || '',
    sources: src.sources || [],
    depth, parent,
    kids: [],
    open: false,
    hidden: false,
  };
  const raws = src.children || [];
  const real = [];
  for (const c of raws) {
    if (!c.name && !(c.children && c.children.length)) continue;
    real.push(c);
  }
  n.kids = real.map(c => adopt(c, n, depth + 1));
  n.allKids = n.kids;
  return n;
}

// One bottom-up pass: everybody below a node is that node's children plus
// everybody below them. Counting each subtree separately, from the top, costs
// a visit per ancestor per node — fifteen times the work on a tree this deep.
//
// The same pass files every node under its id. Ids are minted once, in adopt,
// and nothing ever renumbers, so the index is built here and never goes stale.
function index(root) {
  const byId = new Map();
  const allBranches = new Map(), placedBranches = new Map();
  const count = (n) => {
    byId.set(n.id, n);
    if (n.name) {
      allBranches.set(n.branch, (allBranches.get(n.branch) || 0) + 1);
      if (!n.uncertainDepth) placedBranches.set(n.branch, (placedBranches.get(n.branch) || 0) + 1);
    }
    n.total = 0;
    n.descendants = 0;
    for (const k of n.kids) {
      count(k);
      n.total += 1 + k.total;
      if (!k.standalone) n.descendants += 1 + k.descendants;
    }
  };
  count(root);
  root.byId = byId;
  root.branchCounts = {all: allBranches, placed: placedBranches};
}

// Project the full tree onto the selected lines. Keep only the ancestors
// needed to connect matches. An unplaced family cannot justify keeping its
// speculative ancestors: if its enclosing row disappears, it becomes a
// separate root, still in its original generation column and without a wire.
export function setTreeFilter(root, selected, showUnplaced) {
  const counts = showUnplaced ? root.branchCounts.all : root.branchCounts.placed;
  const lines = Array.from(counts.keys()).filter(id => id !== null);
  const includeCommon = selected?.has(null) && (!lines.length || lines.some(id => selected.has(id)));
  const detached = [];
  root.detachedThrough = 0;
  root.matchTotal = 0;
  function update(n) {
    const eligible = n.name && (showUnplaced || !n.uncertainDepth);
    const matches = eligible && (!selected || (n.branch === null ? includeCommon : selected.has(n.branch)));
    if (matches) root.matchTotal++;
    const kids = n.allKids.filter(update);
    n.included = !n.parent || Boolean(matches) || kids.some(k => !k.standalone);
    n.context = n.included && !!n.parent && !matches;
    // Open a connecting path without overwriting the reader's own fold.
    n.contextOpen = n.context;
    n.kids = n.included ? kids : [];
    if (!n.included) detached.push(...kids);
    if (!n.parent) n.kids.push(...detached);
    n.total = n.kids.reduce((total, k) => total + 1 + k.total, 0);
    return n.included;
  }
  update(root);
  return counts;
}

// Existing callers that only filter documentary gaps include every line.
export function setUnplacedVisible(root, visible) {
  return setTreeFilter(root, null, visible);
}

export function findByName(root, name) {
  let f = null;
  walk(root, (n) => { if (!f && n.name === name) f = n; });
  return f;
}

function walk(n, fn, children = 'allKids') {
  fn(n);
  for (const k of n[children]) walk(k, fn, children);
}

const isOpen = n => n.open || n.contextOpen;

function shownKids(n) {
  if (!isOpen(n)) return [];
  return n.kids.filter(k => !k.hidden && (!n.detachedThrough || k.depth <= n.detachedThrough));
}

// Count direct kin from the source, including children outside the current
// projection. A manual hide survives filtering, but counts only once.
function childVisibility(n) {
  const filtered = [], manual = [];
  let total = 0;
  for (const child of n.allKids) {
    if (child.standalone) continue;
    total++;
    if (child.included === false) filtered.push(child);
    else if (child.hidden) manual.push(child);
  }
  const available = total - filtered.length;
  const open = isOpen(n);
  const shown = open ? available - manual.length : 0;
  const partial = shown > 0 && shown < total;
  let caption = '';
  if (partial) {
    caption = 'показано ' + shown + ' из ' + total;
  } else if (!open && available > 0 && filtered.length) {
    caption = 'доступно ' + available + ' из ' + total;
  }
  return {total, shown, partial, filtered, manual, caption};
}

export function expandAll(n) {
  n.detachedThrough = 0;
  walk(n, m => { m.open = !m.parent || m.kids.length > 0; m.hidden = false; }, 'kids');
}
export function collapseAll(n) { walk(n, m => { m.open = m.contextOpen = m.hidden = false; }, 'kids'); }

export function foldAfterGeneration(root, depth) {
  walk(root, n => {
    if (n.depth >= depth) n.open = n.contextOpen = false;
  }, 'kids');
  // A family with no known parent can start directly under the invisible
  // root in a much later column. It has no earlier ancestor we can fold.
  if (root.kids.some(n => n.depth > depth)) {
    root.detachedThrough = Math.min(root.detachedThrough || depth, depth);
  }
}

export function expandNextGeneration(parents) {
  for (const parent of parents) {
    parent.open = true;
    // A child can still be open behind a folded parent. The ruler takes
    // exactly one step, including along automatically opened ancestor paths.
    for (const child of shownKids(parent)) child.open = child.contextOpen = false;
  }
}

// Reveal all members of the newly checked lines, including separate families
// in the same house. Only open the paths needed to reach those people.
export function expandBranches(root, branches) {
  function visit(n) {
    let hasMemberBelow = false;
    for (const child of n.kids) {
      if (visit(child)) hasMemberBelow = true;
    }
    const member = n.name && !n.context && branches.has(n.branch);
    if (member || hasMemberBelow) n.hidden = false;
    if (hasMemberBelow) n.open = true;
    return member || hasMemberBelow;
  }
  root.detachedThrough = 0;
  visit(root);
}

export function expandDepth(n, gens, restoreHidden = true) {
  const rec = (m, left) => {
    if (!m.kids.length || left <= 0) return;
    m.open = true;
    for (const k of m.kids) {
      if (restoreHidden) k.hidden = false;
      if (!k.hidden) rec(k, left - 1);
    }
  };
  rec(n, gens);
}

export function toggle(n, gens) {
  if (!n.kids.length) return;
  if (isOpen(n) && !n.kids.some(k => k.hidden)) n.open = n.contextOpen = false;
  else expandDepth(n, gens || 1);
}

export function hide(n) {
  if (n.standalone || !n.parent || !n.parent.parent) return false; // keep standalone and top-level anchors
  n.hidden = true;
  return true;
}

export function lineage(n) {
  const out = [];
  let m = n;
  while (m && m.parent) {
    out.push(m.id);
    if (m.standalone) break;
    m = m.parent;
  }
  return out;
}

// Give an undated person a separately labelled chronological reference. Only
// follow named, linked generations. A relative's date is never a life date of
// the person whose tooltip is open.
export function relativeDate(n) {
  if ((n.birth && n.death) || n.name.includes('?')) return '';
  const exactYear = date => {
    const m = date.match(/^(?:\d{1,2}\s+[а-яё]+\s+)?(\d{3,4})(?:\s*г\.?)?$/i);
    return m ? Number(m[1]) : 0;
  };
  const father = !n.standalone && n.parent?.name && !n.parent.name.includes('?') ? n.parent : null;
  const fatherDeath = father && exactYear(father.death);
  if (!n.birth && fatherDeath && (!exactYear(n.death) || fatherDeath + 1 < exactYear(n.death))) {
    // Allow for a posthumous birth in the following calendar year.
    return 'Отец — ' + father.name + ' (ум. ' + father.death + '). По этой дате рождение возможно не позднее ' + (fatherDeath + 1) + ' года.';
  }
  if (!n.death) {
    let latest = 0, child;
    for (const k of n.allKids) {
      const year = !k.standalone && !k.name.includes('?') && exactYear(k.birth);
      if (year > latest) { latest = year; child = k; }
    }
    if (child && latest > exactYear(n.birth) + 1) {
      return 'Ребёнок — ' + child.name + ' (р. ' + child.birth + '). По этой дате смерть отца возможна не ранее ' + (latest - 1) + ' года.';
    }
  }
  if (n.dated || /\b(?:[89]\d\d|1[0-6]\d\d)\b|[IVX]+\s+век/i.test(n.note)) return '';
  let ancestor = n, descendants = [n];
  const up = ['Отец', 'Дед', 'Прадед', 'Прапрадед'];
  const down = ['Ребёнок', 'Внук', 'Правнук', 'Праправнук'];
  for (let i = 0; ancestor || descendants.length; i++) {
    ancestor = ancestor && !ancestor.standalone ? ancestor.parent : null;
    if (ancestor?.name.includes('?')) ancestor = null;
    descendants = descendants.flatMap(p => p.allKids.filter(k => !k.standalone && !k.name.includes('?')));
    const child = descendants.find(k => k.dated);
    const ref = ancestor?.dated ? ancestor : child;
    if (ref) {
      const relative = ref === ancestor ? (up[i] || 'Предок') : (down[i] || 'Потомок');
      const distance = i < up.length ? '' : ' (разница в поколениях — ' + (i + 1) + ')';
      return relative + distance + ' — ' + ref.name + ' (' + ref.familyDates + ').';
    }
  }
  return '';
}

// Reingold–Tilford / Buchheim linear-time tidy layout over the *visible* subtree.
// Adjacent nodes on the same level end up at least `unit` apart (`unit * famGap`
// when they belong to different families), which is what makes label collisions
// impossible while still packing branches tightly.
function tidy(root, unit, famGap) {
  const W = new Map();
  const wrap = (n, parent, number) => {
    const w = { n, parent, number, kids: [], prelim: 0, mod: 0, shift: 0, change: 0, thread: null, anc: null };
    w.anc = w;
    W.set(n, w);
    shownKids(n).forEach((k, i) => w.kids.push(wrap(k, w, i)));
    return w;
  };
  const r = wrap(root, null, 0);

  const sep = (a, b) => (a.parent === b.parent ? unit : unit * famGap);
  const left = (v) => (v.kids.length ? v.kids[0] : v.thread);
  const right = (v) => (v.kids.length ? v.kids[v.kids.length - 1] : v.thread);
  const prev = (v) => (v.parent && v.number > 0 ? v.parent.kids[v.number - 1] : null);
  const ancestorOf = (vim, v, def) => (vim.anc.parent === v.parent ? vim.anc : def);

  function moveSubtree(wm, wp, shift) {
    const subtrees = wp.number - wm.number;
    wp.change -= shift / subtrees;
    wp.shift += shift;
    wm.change += shift / subtrees;
    wp.prelim += shift;
    wp.mod += shift;
  }
  function executeShifts(v) {
    let shift = 0, change = 0;
    for (let i = v.kids.length - 1; i >= 0; i--) {
      const w = v.kids[i];
      w.prelim += shift;
      w.mod += shift;
      change += w.change;
      shift += w.shift + change;
    }
  }
  function apportion(v, def) {
    const w = prev(v);
    if (!w) return def;
    let vip = v, vim = w, vop = v, vom = v.parent.kids[0];
    let sip = vip.mod, sim = vim.mod, sop = vop.mod, som = vom.mod;
    while (right(vim) && left(vip)) {
      vim = right(vim); vip = left(vip);
      vom = left(vom); vop = right(vop);
      vop.anc = v;
      const shift = (vim.prelim + sim) - (vip.prelim + sip) + sep(vim, vip);
      if (shift > 0) {
        moveSubtree(ancestorOf(vim, v, def), v, shift);
        sip += shift; sop += shift;
      }
      sim += vim.mod; sip += vip.mod;
      som += vom.mod; sop += vop.mod;
    }
    if (right(vim) && !right(vop)) { vop.thread = right(vim); vop.mod += sim - sop; }
    else if (left(vip) && !left(vom)) { vom.thread = left(vip); vom.mod += sip - som; return v; }
    return def;
  }
  function firstWalk(v) {
    if (!v.kids.length) {
      const w = prev(v);
      v.prelim = w ? w.prelim + sep(w, v) : 0;
      return;
    }
    let def = v.kids[0];
    for (const k of v.kids) { firstWalk(k); def = apportion(k, def); }
    executeShifts(v);
    // Standalone companions occupy a row but do not pull a parent away from
    // their children: Rurik lines up with Igor, while Olga sits above him.
    const linked = v.kids.filter(k => !k.n.standalone);
    const anchors = linked.length ? linked : v.kids;
    const mid = (anchors[0].prelim + anchors[anchors.length - 1].prelim) / 2;
    const w = prev(v);
    if (w) { v.prelim = w.prelim + sep(w, v); v.mod = v.prelim - mid; }
    else v.prelim = mid;
  }
  function secondWalk(v, m) {
    v.n.y = v.prelim + m;
    for (const k of v.kids) secondWalk(k, m + v.mod);
  }

  firstWalk(r);
  secondWalk(r, 0);

  let min = Infinity;
  W.forEach((w) => { if (w.parent) min = Math.min(min, w.n.y); });
  if (min === Infinity) min = 0;
  W.forEach((w) => { w.n.y -= min - unit / 2; });
}

// ---- layout -------------------------------------------------------------

export function layout(root, o) {
  const rowH = o.rowH, gapX = o.gapX, padX = o.padX;
  const vis = [];
  const collect = (n) => {
    for (const k of shownKids(n)) {
      vis.push(k);
      collect(k);
    }
  };
  collect(root);

  const colW = [];
  for (const n of vis) {
    const children = childVisibility(n);
    const showBadge = n.kids.length > 0 && (!isOpen(n) || !shownKids(n).length);
    n._children = children;
    n._badge = showBadge;
    n._caption = [children.caption, n.unplaced && 'предок не установлен · колено условно']
      .filter(Boolean).join(' · ');
    // Measured in the face it is drawn in, which is not one face: the main
    // line is set heavier than everybody else, and the badge is the only
    // thing on a card set in the mono. `badgePad` is what the badge costs
    // besides its digits — the flex gap before it and its own padding.
    const nameFont = o.main && o.main.has(n.id) && o.mainFont ? o.mainFont : o.font;
    n.labelWidth = Math.round(measure(n.labels[o.nameMode || 'full'], nameFont) + padX * 2 +
      (showBadge ? o.badgePad + measure(String(n.total), o.badgeFont || nameFont) : 0));
    let w = n.labelWidth;
    if (n._caption && o.captionFont) {
      w = Math.max(w, measure(n._caption, o.captionFont) + padX * 2);
    }
    n.w = Math.round(w);
    const d = n.depth - 1;
    colW[d] = Math.max(colW[d] || 0, n.w);
  }
  const colX = [];
  let acc = 0;
  colW.forEach((w, d) => { colX[d] = acc; acc += w + gapX; });
  const width = Math.max(acc - gapX, 1);

  tidy(root, rowH, o.famGap == null ? 1.6 : o.famGap);

  // Safety net: order-preserving separation inside each column.
  const cols = [];
  for (const n of vis) { const d = n.depth - 1; (cols[d] || (cols[d] = [])).push(n); }
  for (const col of cols) {
    if (!col) continue;
    col.sort((a, b) => a.y - b.y);
    for (let i = 1; i < col.length; i++) {
      // A caption hangs below its own row, so the row under it needs the extra.
      const need = rowH + (col[i - 1]._caption ? (o.captionH || 0) : 0);
      if (col[i].y - col[i - 1].y < need) col[i].y = col[i - 1].y + need;
    }
  }

  const nodes = vis.map(n => {
    const d = n.depth - 1;
    return {
      id: n.id, node: n, name: n.labels[o.nameMode || 'full'], depth: n.depth,
      x: colX[d], y: Math.round(n.y), w: n.w, colW: colW[d],
      open: isOpen(n), leaf: n.kids.length === 0,
      badge: n._badge, count: n.total, partial: n._children.partial,
      solid: n._badge || (n._children.total > 0 && n._children.shown === 0),
      children: n._children, caption: n._caption,
      years: n.years,
    };
  });
  const byId = new Map(nodes.map(n => [n.id, n]));

  const links = [];
  for (const n of vis) {
    if (n.standalone || !n.parent || !n.parent.parent) continue;
    const p = byId.get(n.parent.id), c = byId.get(n.id);
    if (!p || !c) continue;
    const sx = p.x + p.w, sy = p.y, ex = c.x, ey = c.y;
    const mx = sx + (ex - sx) * 0.5;
    // A wide caption sits below the wire. Start at the end of the name
    // and clear the caption horizontally before bending towards the child.
    const start = `M${p.x + p.node.labelWidth},${sy}` + (p.node.labelWidth < p.w ? `H${sx}` : '');
    let d;
    if (sy === ey) d = start + `H${ex}`;
    else if (o.ortho) {
      const g = ey > sy ? 1 : -1;
      const r = Math.min(7, Math.abs(ey - sy) / 2, Math.max(1, (mx - sx)), Math.max(1, (ex - mx)));
      d = start + `H${mx - r}Q${mx},${sy} ${mx},${sy + g * r}V${ey - g * r}Q${mx},${ey} ${mx + r},${ey}H${ex}`;
    } else d = start + `C${mx},${sy} ${mx},${ey} ${ex},${ey}`;
    links.push({ id: n.id, from: p.id, branch: n.branch, context: n.context, d });
  }

  let maxY = 0;
  for (const n of nodes) maxY = Math.max(maxY, n.y);
  const nextParents = vis.filter(n => n.depth === colX.length && n.kids.some(k => !k.hidden));
  return { nodes, links, width, height: maxY + rowH, colX, colW, count: vis.length, nextParents };
}
