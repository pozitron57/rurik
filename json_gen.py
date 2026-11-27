#!/usr/bin/env python3
# coding=utf-8

"""Turn source.data into tree.json, which is what the page loads.

source.data is one person per line, indented four spaces per generation.
Indentation alone describes the tree: a line is a child of the nearest line
above it that is indented one generation less.

    name | birth | death | flags | note | biographical source URLs

Either date may be left empty, and a person with neither carries no columns
at all:

    Владимир Красное Солнышко | ок. 960 г. | 1015 г.
        Изяслав Владимирович | | 1001 г.
        Всеволод Владимирович

The optional flags are space-separated. `standalone` positions a companion
without a parent line. `unplaced` does the same for a branch of unknown
parentage and generation. `added` and `corrected` mark entries for review.
The optional `branch=ID` flag assigns a line from branches.json. Linked
children inherit it. A detached family needs its own attribution.

Lines starting with `#` are ignored, which is how the disputed branches at the
foot of the file are kept without being drawn.

A person named `invisible` is a spacer left from the D3 drawing this page
replaced, where blank rows were used to push branches apart. The name is
blanked here, and the page drops any spacer with no children of its own. The
first line of the file is one such spacer, and it is the root everybody hangs
from — the reason Вещий Олег and Рюрик can stand side by side without either
being the other's parent.

Edit source.data, run this, commit both.
"""

import json
from pathlib import Path

SOURCE = 'source.data'
DEST = 'tree.json'
INDENT = 4                 # spaces per generation
SPACER = 'invisible'       # a row standing in for nobody


def parse(path, branch_ids=None):
    if branch_ids is None:
        branch_ids = {b['id'] for b in read_branches()}
    root = None
    # The last person seen at each depth. A line at depth d is a child of
    # whoever currently sits at depth d - 1.
    ancestors = []

    with open(path, encoding='utf-8') as source:
        for number, line in enumerate(source, 1):
            if not line.strip() or line.lstrip().startswith('#'):
                continue

            indent = len(line) - len(line.lstrip(' '))
            depth, remainder = divmod(indent, INDENT)
            if remainder or line[indent] == '\t' or depth > len(ancestors):
                raise SystemExit(f'{path}:{number}: invalid generation indentation')
            if depth == 0 and root is not None:
                raise SystemExit(f'{path}:{number}: unexpected second root')
            fields = [field.strip() for field in line.split('|', 5)]
            name, birth, death, flags, note, sources = (fields + [''] * 5)[:6]
            flags = set(flags.split())
            branch_flags = {f for f in flags if f.startswith('branch=')}
            branch = next(iter(branch_flags)).partition('=')[2] if branch_flags else None
            if len(branch_flags) > 1 or (branch is not None and branch not in branch_ids):
                raise SystemExit(f'{path}:{number}: invalid branch {branch_flags}')
            flags -= branch_flags
            if flags - {'standalone', 'unplaced', 'added', 'corrected'} or {'added', 'corrected'} <= flags:
                raise SystemExit(f'{path}:{number}: invalid flags {flags}')

            person = {
                'name': '' if name == SPACER else name,
                'birth': birth,
                'death': death,
            }
            if branch is not None:
                person['branch'] = branch
            for flag in flags & {'standalone', 'unplaced'}:
                person[flag] = True
            for flag in flags & {'added', 'corrected'}:
                person['change'] = flag
            if note:
                person['note'] = note
            if sources:
                person['sources'] = sources.split()
                if not all(url.startswith(('https://', 'http://')) for url in person['sources']):
                    raise SystemExit(f'{path}:{number}: expected source URLs')

            if depth == 0:
                root = person
            else:
                ancestors[depth - 1].setdefault('children', []).append(person)
            ancestors[depth:] = [person]

    if root is None:
        raise SystemExit('%s: no unindented line to start the tree from' % path)
    return root


def read_branches():
    with Path(__file__).with_name('branches.json').open(encoding='utf-8') as source:
        catalog = json.load(source)
    seen = set()
    for branch in catalog:
        if branch['id'] in seen or ('parent' in branch and branch['parent'] not in seen):
            raise SystemExit(f"branches.json: duplicate ID or unknown parent for {branch['id']}")
        seen.add(branch['id'])
    return catalog


if __name__ == '__main__':
    branches = read_branches()
    tree = parse(SOURCE, {b['id'] for b in branches})
    tree['branches'] = branches
    with open(DEST, 'w', encoding='utf-8') as dest:
        json.dump(tree, dest, sort_keys=True, indent=None, ensure_ascii=False)
