// These two lines start outside the documented descent. They stay available
// in the checklist with the same inclusive counts as every other line.
const uncertainOrigin = new Set(['drutsk', 'uncertain']);

export class BranchPicker {
  constructor(catalog, onChange) {
    this.onChange = onChange;
    this.button = document.getElementById('btn-branches');
    this.panel = document.getElementById('branch-panel');
    this.all = document.getElementById('branches-all');
    this.summary = document.getElementById('branch-selection');
    this.total = document.getElementById('branch-total');
    this.groups = new Map();
    this.selected = new Set([null]);

    const list = document.getElementById('branch-options');
    const uncertainList = document.getElementById('branches-uncertain-origin');
    const template = document.getElementById('branch-option');
    for (const {id, label, parent} of catalog) {
      const item = template.content.firstElementChild.cloneNode(true);
      item.dataset.branch = id;
      const name = item.querySelector('.branch-name');
      name.textContent = label;
      name.id = 'branch-name-' + id;
      const input = item.querySelector('input');
      input.setAttribute('aria-labelledby', name.id);
      const link = item.querySelector('.branch-link');
      link.title = 'Открыть только эту ветвь с предками';
      const count = item.querySelector('.branch-count');
      const group = {id, label, parent, ids: [id], item, input, link, count};
      this.groups.set(id, group);
      if (!uncertainOrigin.has(id)) this.selected.add(id);

      const family = this.groups.get(parent);
      if (family) {
        if (!family.children) {
          family.children = document.createElement('ul');
          family.children.className = 'branch-children';
          family.children.setAttribute('aria-labelledby', 'branch-name-' + parent);
          family.item.append(family.children);
        }
        family.children.append(item);
      } else {
        (uncertainOrigin.has(id) ? uncertainList : list).append(item);
      }
      for (let g = family; g; g = this.groups.get(g.parent)) g.ids.push(id);

      link.addEventListener('click', event => {
        if (!link.hasAttribute('href') || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        this.selectOnly(id);
      });
      input.addEventListener('change', () => {
        for (const key of group.ids) {
          if (input.checked) this.selected.add(key);
          else this.selected.delete(key);
        }
        // The whole-tree view also includes the generations before the named lines.
        if (this.available.every(key => this.selected.has(key))) this.selected.add(null);
        else if (!this.available.some(key => this.selected.has(key))) this.selected.delete(null);
        this.onChange(input.checked ? new Set(group.ids) : null);
      });
    }
    this.all.addEventListener('change', () => this.selectAll(this.all.checked));
    this.button.addEventListener('click', () => this.setOpen(this.panel.hidden));
    document.getElementById('restore-branches').addEventListener('click', () => this.selectAll(true));
  }

  selectOnly(id) {
    this.selected = new Set(this.groups.get(id).ids);
    this.onChange(this.selected, true);
  }

  selectAll(checked) {
    this.selected = checked ? new Set([null, ...this.groups.keys()]) : new Set();
    this.onChange(checked ? this.selected : null);
  }

  setOpen(open, focus = false) {
    this.panel.hidden = !open;
    this.button.setAttribute('aria-expanded', String(open));
    if (focus) this.button.focus();
  }

  update(counts, selectedCount) {
    this.available = Array.from(counts.keys()).filter(id => id !== null);
    const total = Array.from(counts.values()).reduce((sum, n) => sum + n, 0);
    for (const {id, ids, input, link, count} of this.groups.values()) {
      let size = 0, checked = 0;
      for (const key of ids) {
        const n = counts.get(key) || 0;
        size += n;
        if (this.selected.has(key)) checked += n;
      }
      count.textContent = '(' + size + ')';
      input.checked = size > 0 && checked === size;
      input.indeterminate = checked > 0 && checked < size;
      input.disabled = size === 0;
      if (size) link.setAttribute('href', '?branch=' + encodeURIComponent(id));
      else link.removeAttribute('href');
    }
    this.all.checked = selectedCount === total;
    this.all.indeterminate = selectedCount > 0 && selectedCount < total;
    this.total.textContent = '(' + total + ')';
    this.button.classList.toggle('filtered', selectedCount < total);
    const selectedLines = this.available.filter(id => this.selected.has(id)).length;
    this.summary.textContent = selectedCount === total ? 'все' : selectedLines + ' из ' + this.available.length;
  }
}
