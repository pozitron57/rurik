#!/bin/sh
set -eu
cd "$(dirname "$0")"

case "$#:${1-}" in
  0:|1:--dry-run) ;;
  *) echo "Usage: ./deploy.sh [--dry-run]" >&2; exit 2 ;;
esac

# Check everything before starting the transfer. The report links to source.data.
python3 -B - <<'PY'
import json
from pathlib import Path
import json_gen

for name in Path('publish-files.txt').read_text(encoding='utf-8').splitlines():
    file = Path(name)
    if (file.is_absolute() or '..' in file.parts or not file.is_file()
            or file.absolute() != file.resolve()):
        raise SystemExit(f'Missing or unsafe file: {name}')

tree = json_gen.parse(json_gen.SOURCE)
tree['branches'] = json_gen.read_branches()
if tree != json.loads(Path(json_gen.DEST).read_text(encoding='utf-8')):
    raise SystemExit('tree.json is out of date. Run python3 json_gen.py first.')
PY

# Limit updates to the public files. Leave other server files alone.
exec rsync -vcz "$@" --files-from=publish-files.txt ./ \
  slisakov@lisakov.com:/var/www/lisakov.com/projects/tree/
