// Runtime node numbers change when a person is inserted. Link keys follow
// the named ancestry and distinguish namesakes under the same parent.
export function indexViewKeys(root) {
  root.viewKey = '';
  function visit(parent, seed) {
    const occurrences = new Map();
    for (const child of parent.allKids) {
      const ordinal = occurrences.get(child.name) || 0;
      occurrences.set(child.name, ordinal + 1);
      const segment = child.name + '\0' + ordinal + '\0';
      let hash = seed;
      for (let i = 0; i < segment.length; i++) {
        hash = BigInt.asUintN(64, (hash ^ BigInt(segment.charCodeAt(i))) * 0x100000001b3n);
      }
      child.viewKey = hash.toString(36);
      visit(child, hash);
    }
  }
  visit(root, 0xcbf29ce484222325n);
}

// A star marks a whole subtree of open (or closed) parents. Expanding
// everyone takes one character, and a single folded exception stays short.
function packParents(root, open) {
  const tokens = [];
  function visit(n) {
    if (!n.allKids.length) return true;
    const start = tokens.length;
    let whole = !n.parent || n.open === open;
    if (n.parent && whole) tokens.push(n.viewKey);
    for (const child of n.allKids) {
      if (!visit(child)) whole = false;
    }
    if (whole && tokens.length > start + 1) {
      tokens.length = start;
      tokens.push('*' + n.viewKey);
    }
    return whole;
  }
  const wholeTree = visit(root);
  return wholeTree && tokens.length ? '*' : tokens.join('.');
}

const keySet = value => new Set(value ? value.split('.') : []);
const branchKey = id => id ?? '_';
const rounded = n => Number(n.toFixed(4));

// Store the point under the centre of the window relative to a nearby card.
// Another screen height can change row spacing and another font can change
// column widths. The same person still has the same place in the window.
function cameraPosition(nodes, cam, viewport) {
  const x = (viewport.w / 2 - cam.x) / cam.s, y = (viewport.h / 2 - cam.y) / cam.s;
  let anchor = null, best = Infinity;
  for (const n of nodes) {
    const dx = Math.max(n.x - x, x - n.x - n.w, 0), dy = n.y - y;
    const distance = dx * dx + dy * dy;
    if (distance < best) { anchor = n; best = distance; }
  }
  return [anchor?.node.viewKey || '', rounded(x - (anchor?.x || 0)),
    rounded(y - (anchor?.y || 0)), Number(cam.s.toPrecision(12))].join('_');
}

export function viewURL(href, root, controls, nodes, cam, viewport) {
  const url = new URL(href);
  url.searchParams.delete('branch');
  url.searchParams.delete('review');
  const p = new URLSearchParams({view: '1'});
  const included = [], excluded = [];
  for (const id of [null, ...root.branches.map(b => b.id)]) {
    (controls.selected.has(id) ? included : excluded).push(branchKey(id));
  }
  if (excluded.length) {
    const only = included.join('.'), except = excluded.join('.');
    if (only.length <= except.length) p.set('only', only);
    else p.set('except', except);
  }
  const open = packParents(root, true);
  if (open) {
    const closed = packParents(root, false);
    if (closed.length + 2 < open.length) p.set('closed', closed);
    else p.set('open', open);
  }
  const hidden = [], foldedAncestors = [];
  for (const n of root.byId.values()) {
    if (n.hidden) hidden.push(n.viewKey);
    if (n.context && !n.contextOpen) foldedAncestors.push(n.viewKey);
  }
  if (hidden.length) p.set('hide', hidden.join('.'));
  if (foldedAncestors.length) p.set('fold', foldedAncestors.join('.'));
  if (root.detachedThrough) p.set('roots', String(root.detachedThrough));
  if (!controls.showUnplaced) p.set('gaps', '0');
  if (controls.groups.length) p.set('groups', controls.groups.join('.'));
  if (controls.gens !== 2) p.set('gens', String(controls.gens));
  if (controls.nameMode !== 'full') p.set('names', controls.nameMode);
  if (controls.theme !== 'light') p.set('theme', controls.theme);
  p.set('at', cameraPosition(nodes, cam, viewport));
  url.hash = p.toString();
  return url;
}

function readCamera(value) {
  if (!value) return null;
  const [anchor, ...numbers] = value.split('_');
  if (numbers.length !== 3 || numbers.some(part => !part.trim())) return null;
  const [x, y, scale] = numbers.map(Number);
  if (![x, y, scale].every(Number.isFinite) || scale <= 0) return null;
  return {anchor, x, y, scale};
}

export function readView(hash, branches) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  if (p.get('view') !== '1') return null;
  const only = p.has('only'), choices = keySet(p.get(only ? 'only' : 'except'));
  const selected = new Set([null, ...branches.map(b => b.id)]
    .filter(id => choices.has(branchKey(id)) === only));
  const gens = Number(p.get('gens'));
  const through = Number(p.get('roots'));
  return {
    selected, showUnplaced: p.get('gaps') !== '0', groups: keySet(p.get('groups')),
    nameMode: p.get('names') || 'full', theme: p.get('theme') === 'dark' ? 'dark' : 'light',
    gens: Number.isInteger(gens) && gens > 0 ? gens : 2, camera: readCamera(p.get('at')),
    parents: keySet(p.get(p.has('closed') ? 'closed' : 'open')), defaultOpen: p.has('closed'),
    hidden: keySet(p.get('hide')), foldedAncestors: keySet(p.get('fold')),
    detachedThrough: Number.isSafeInteger(through) && through > 0 ? through : 0,
  };
}

// Apply after the branch filter, which establishes which connecting
// ancestors open by default. Walk the source tree including filtered people.
export function restoreCards(root, view) {
  root.detachedThrough = view.detachedThrough;
  function visit(n, whole) {
    whole = whole || view.parents.has('*' + n.viewKey);
    const marked = whole || view.parents.has(n.viewKey);
    n.open = !n.parent || (n.allKids.length > 0 && marked !== view.defaultOpen);
    n.hidden = !n.standalone && !!n.parent?.parent && view.hidden.has(n.viewKey);
    n.contextOpen = n.context && !view.foldedAncestors.has(n.viewKey);
    for (const child of n.allKids) visit(child, whole);
  }
  visit(root, false);
}

export function restoreCamera(position, nodes, viewport, minZoom, maxZoom) {
  if (!position) return null;
  const anchor = position.anchor && nodes.find(n => n.node.viewKey === position.anchor);
  if (position.anchor && !anchor) return null;
  const s = Math.min(maxZoom, Math.max(minZoom, position.scale));
  const x = viewport.w / 2 - ((anchor?.x || 0) + position.x) * s;
  const y = viewport.h / 2 - ((anchor?.y || 0) + position.y) * s;
  return Number.isFinite(x) && Number.isFinite(y) ? {x, y, s} : null;
}
