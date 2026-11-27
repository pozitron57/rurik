// A parent checkbox controls that line and every named line below it.
// The whole-tree view also includes people before the first named lines.
export class BranchPicker {
  constructor(catalog, onChange) {
    this.onChange = onChange;
    this.button = document.getElementById('btn-branches');
    this.panel = document.getElementById('branch-panel');
    this.all = document.getElementById('branches-all');
    this.summary = document.getElementById('branch-selection');
    this.total = document.getElementById('branch-total');
    this.groups = new Map();
    this.selected = new Set([null, ...catalog.map(b => b.id)]);

    const list = document.getElementById('branch-options');
    const template = document.getElementById('branch-option');
    for (const {id, label, parent} of catalog) {
      const row = template.content.firstElementChild.cloneNode(true);
      row.dataset.branch = id;
      row.querySelector('.branch-name').textContent = label;
      const input = row.querySelector('input');
      const count = row.querySelector('.branch-count');
      const only = row.querySelector('.branch-only');
      const fold = row.querySelector('.branch-fold');
      const children = document.createElement('div');
      children.className = 'branch-children';
      children.id = 'branches-' + id;
      children.setAttribute('role', 'group');
      children.setAttribute('aria-label', label);
      children.hidden = true;
      fold.hidden = true;
      fold.setAttribute('aria-label', 'Младшие ветви — ' + label);
      fold.setAttribute('aria-controls', children.id);
      const group = {id, label, parent, ids: [id], input, count, only, fold, children};
      this.groups.set(id, group);
      fold.addEventListener('click', () => this.disclose(group, children.hidden));
      const family = this.groups.get(parent);
      (family ? family.children : list).append(row, children);
      if (family) family.fold.hidden = false;
      for (let g = family; g; g = this.groups.get(g.parent)) g.ids.push(id);

      only.setAttribute('aria-label', 'Только эту ветвь — ' + label);
      only.addEventListener('click', () => this.selectOnly(id));
      input.addEventListener('change', () => {
        const first = !this.all.checked && !this.all.indeterminate;
        for (const key of group.ids) {
          if (input.checked) this.selected.add(key);
          else this.selected.delete(key);
        }
        // Hiding a line in the overview keeps the common generations.
        // An empty checklist clears them, and a full one restores them.
        if (this.available.every(key => this.selected.has(key))) this.selected.add(null);
        else if (!this.available.some(key => this.selected.has(key))) this.selected.delete(null);
        this.onChange(first && input.checked ? id : null);
      });
    }
    this.all.addEventListener('change', () => this.selectAll(this.all.checked));
    this.button.addEventListener('click', () => this.setOpen(this.panel.hidden));
    document.getElementById('close-branches').addEventListener('click', () => this.setOpen(false, true));
    document.getElementById('restore-branches').addEventListener('click', () => this.selectAll(true));
  }

  disclose(group, open) {
    group.children.hidden = !open;
    group.fold.setAttribute('aria-expanded', String(open));
  }

  selectOnly(id) {
    const group = this.groups.get(id);
    this.selected = new Set(group.ids);
    for (let g = group; g; g = this.groups.get(g.parent)) {
      if (!g.fold.hidden) this.disclose(g, true);
    }
    this.onChange(id, true);
  }

  selectAll(checked) {
    this.selected = checked ? new Set([null, ...this.groups.keys()]) : new Set();
    this.onChange(null);
  }

  setOpen(open, focus = false) {
    this.panel.hidden = !open;
    this.button.setAttribute('aria-expanded', String(open));
    if (focus) this.button.focus();
  }

  update(counts, selectedCount) {
    this.available = Array.from(counts.keys()).filter(id => id !== null);
    const total = Array.from(counts.values()).reduce((sum, n) => sum + n, 0);
    for (const {ids, input, count, only} of this.groups.values()) {
      let size = 0, checked = 0;
      for (const id of ids) {
        const n = counts.get(id) || 0;
        size += n;
        if (this.selected.has(id)) checked += n;
      }
      count.textContent = '(' + size + ')';
      input.checked = size > 0 && checked === size;
      input.indeterminate = checked > 0 && checked < size;
      input.disabled = only.disabled = size === 0;
    }
    this.all.checked = selectedCount === total;
    this.all.indeterminate = selectedCount > 0 && selectedCount < total;
    this.total.textContent = '(' + total + ')';
    this.button.classList.toggle('filtered', selectedCount < total);
    this.summary.textContent = selectedCount === total ? 'все' : selectedCount + ' чел.';
  }
}
