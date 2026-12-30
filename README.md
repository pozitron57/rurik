The goal of the project is to create the complete family tree for the Rurik dynasty (Rurikids) who ruled the lands of Rus from 862 until 1598. This family tree currently contains 2827 labeled nodes.

The interactive tree is in Russian. [Open the family tree](https://lisakov.com/projects/tree/).

[![Rurikids](https://lisakov.com/animation/tree.gif)](https://lisakov.com/projects/tree/)


## Authors:

**[Konstantin Malanchev](http://homb.it):** lead programmer, a very good man;  
**[Sergey Lisakov](https://lisakov.com/en/about):** idea, design, data, dull coding, make a very good man work.

## Technical info:

The page has no framework and no build step. `treeengine.js` is a
Reingold–Tilford/Buchheim tidy layout over the currently visible subtree, which
guarantees that labels can never collide; `tree.js` paints the result and drives
the camera; `treestyle.css` holds both palettes and every colour on the page.
A card carries classes for what it *is* — which column it sits in, whether it is
on the main line, what its mark has to say — and the stylesheet decides what
that looks like, which is why switching themes writes one attribute and rebuilds
nothing. It replaced a [D3.js](http://d3js.org/) collapsible tree
[template](http://bl.ocks.org/robschmuecker/7880033); the last commit that still
loaded it is `8b12a34^`, and `d3.js` and `dndTree.js` live there, in the history,
rather than in the working tree.

The only face the page downloads is JetBrains Mono, served from this domain —
nothing is requested from a third party. `jetbrainsmono-400.woff2` and
`jetbrainsmono-500.woff2` are cut from the upstream variable font with
[fonttools](https://github.com/fonttools/fonttools):

    fonttools varLib.instancer 'JetBrainsMono[wght].ttf' wght=400 -o static-400.ttf
    pyftsubset static-400.ttf --output-file=jetbrainsmono-400.woff2 --flavor=woff2 \
      --unicodes='U+0020-007E,U+00B7,U+0401,U+0410-044F,U+0451,U+2014,U+2212' \
      --layout-features='' --name-IDs='0,1,2,3,4,5,6,13,14' --name-legacy --name-languages='*'

That is Latin for the Roman numerals, the zoom readout and `SHIFT`, the Russian
alphabet for the labels, and the three marks the chrome prints — 164
codepoints, about 7 KB per weight. The menu chevrons are drawn in CSS.
Repeat with `wght=500` for the second file. The names are
set in the browser's own sans, because no display face the design tried carries
Cyrillic. The font is licensed under the OFL, reproduced in `OFL.txt`.

The dynasty itself lives in `source.data`, one person per line, indented four
spaces per generation — a line belongs to the nearest line above it that is
indented one generation less. Each line is `name | birth | death`; either date
may be left empty, and a person with neither carries no columns at all:

    Владимир Красное Солнышко | ок. 960 г. | 1015 г.
        Изяслав Владимирович | | 1001 г.
        Всеволод Владимирович

Lines starting with `#` are ignored, which is how the disputed branches at the
foot of the file are kept without being drawn. A person named `invisible` is a
spacer; the first line of the file is one, and it is the root everybody hangs
from, which is what lets Вещий Олег and Рюрик stand side by side without
either being the other's parent.

An optional fourth field, `standalone`, keeps a person in the indicated column
without a line from the enclosing branch. Olga uses it to sit above Igor
without being drawn or highlighted as Rurik's daughter:

    Ольга, жена Игоря | ок. 890 г. | 969 г. | standalone

The fourth field accepts space-separated flags. `unplaced` puts a person
beside the relevant branch when the parent is unknown. Their own documented
children stay connected. The `added` and `corrected` flags identify records
linked from the [branch report](output/open-questions.html). Existing links
such as `?review=1` open the corresponding person in the tree. The optional
fifth field holds a short note about the record.
An optional sixth field lists the biographical source URLs, separated by
spaces. Life dates may include documented limits such as `не позднее 1550`.
A dated appearance in an army register gives a bound on the lifespan. The
note identifies the record. Unknown dates stay empty in the source.

`branches.json` lists the lines in menu order, with each parent before its
subdivisions. The fourth field of a person can include `branch=ID` at the
start of a named line. Children inherit that line through linked generations.
An `unplaced` family needs an explicit attribution when its wider house is
known. Otherwise it appears under «Ветвь не установлена». The whole-tree view
includes the early generations and companions. Focusing a named line keeps
its linked ancestors. `json_gen.py` reads both
sources and writes the people and the branch catalogue to `tree.json`.

The historical grouping follows the genealogical divisions in the
[Brockhaus and Efron entry on the Rurikids](https://ru.wikisource.org/wiki/ЭСБЕ/Рюриковичи)
and [V. V. Astafyev, *Genealogy*, pp. 8–9](https://kpfu.ru/staff_files/F1502925085/UMP_Genealogiya.pdf#page=8).
The later Drutsk princes have their own entry because their proposed descent
from the Galician house is disputed. [S. V. Polekhov, *The Heirs of Vytautas*, p. 91](https://resource.history.org.ua/cgi-bin/eiu/history.exe?C21COM=2&I21DBN=ELIB&IMAGE_FILE_DOWNLOAD=0&Image_file_name=book/0013715.pdf&P21DBN=ELIB#page=89)

## Implemented functions:

- «Collapse», «show everyone» and «fit» buttons. The zoom menu and +/− buttons offer fixed levels including 100%.
- Dark and light themes, remembered between visits
- The tree opens with seven generations. A click folds a person or opens the chosen number of generations (two by default). Alt-click or Shift-click opens up to twenty.
- A right click hides a person and centers the view on their parent. A flash marks the parent even at the smallest zoom level.
- Opening a node lights up the children it just revealed, and the wires they hang from, in that same colour, and slides the camera sideways — never zooming — to bring it on screen; when the new generations are too wide to fit, the clicked one goes to the left edge
- Click the last Roman numeral marked with a plus to show one more generation for every person displayed in that column. Branch filters and manual hides still apply. Clicking an earlier numeral folds every later column. Undo restores an earlier partial selection exactly.
- The main dynastic line — Рюрик → … → Иван IV Грозный — stays lit at all times; hovering anyone else traces their own line back to Рюрик
- Hover over a name or hold it on a touchscreen to see the full name, life dates, notes and available sources. A tap outside dismisses the touch tooltip.
- «Меню» is in the generation ruler. It opens a panel on desktop and a vertically scrollable sheet on phones. The «Закрыть» button stays visible while browsing branches.
- «Ветви» shows the entire hierarchy with inclusive counts. Click a name to open and fit that line with every subdivision and its connecting ancestors. Links such as `?branch=chernigov` open the same view. Checkboxes combine lines and fully expand each line as it is added.
- Ctrl+Z, ⌘Z or «Отменить» restores the preceding tree view, including filters, manually hidden people and camera position. Repeated undo walks back through the last 100 changes in the current tab. The first reversible change shows a brief keyboard hint.
- «Скопировать ссылку на этот вид» copies a standalone `#view=1` link. The address also follows changes to the tree. A link restores the branch selection, folds, manual hides, display settings, zoom and centre of the view. Person keys follow the named ancestry so adding unrelated records preserves links.
- A dashed grey wire leads to an ancestor retained to connect the selection. «Поздние Друцкие» and «Ветвь не установлена» are unchecked on a fresh visit. A family attributed to a named house is included with that house even when its parent is unknown. Such a family's starting point is labelled on the chart and has no incoming wire. A question mark on the ruler marks a column where every visible person's generation is uncertain.
- A solid circle marks a parent whose children are all folded or hidden. When some direct children are visible, the caption gives their count against the full set of linked children. The tooltip names children hidden by the filter or by hand. Clicking the parent restores manually hidden children within the selected lines. A folded card's badge counts everyone the fold can reveal.
- Labels can show full names, omit patronymics, or show given names only. Columns adapt to the selected mode, which is remembered between visits.

## Functions to be implemented:

- List of all princes. Availability to select one or several princes from the list and to highlight it in the tree. Display as few as possible branches showing selected princes.

## Preview and deployment

The tree lives in its own checkout. On lisakov.com, Hexo serves it at
`/projects/tree/` during local preview. The site’s `scripts/rurik-preview.js`
reads `~/rurik` by default. Set `RURIK_DIR` to preview another checkout.
Restart `hexo s` after changing the file list. Edits to the listed files
are visible on reload.

After editing `source.data` or `branches.json`, run `python3 json_gen.py`.
Run `./deploy.sh --dry-run` to check the working copy against the server,
then `./deploy.sh` to publish. Both commands check that `tree.json` matches
the sources. The script sends only the paths in `publish-files.txt`, including
`source.data` linked from the review report. It leaves unrelated remote files
in place.

The main site's `hexo g -d` uses `scripts/protected-rsync.js`. Keep
`/projects/tree` as the first line of the site's `lisync` file so that
rsync skips this directory even when deleting obsolete site files.

Save PDF exports, traffic charts and other temporary reports outside the
checkout. The published review report belongs at `output/open-questions.html`.
