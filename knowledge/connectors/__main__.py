import json
import logging
import sys

import db
import graph

from . import SOURCES, __doc__ as usage, check, record, set_enabled


def main(args: list[str]) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    if args == ["list"]:
        with db.connection() as conn:
            for row in conn.execute("SELECT id, enabled, last_run_at, last_run FROM kb_sources WHERE id = ANY(%s) ORDER BY id", (list(SOURCES),)):
                print(row[0], "on" if row[1] else "off", row[2] or "never checked", json.dumps(row[3], ensure_ascii=False))
        return 0
    if len(args) >= 2 and args[1] in SOURCES:
        if args[0] == "check":
            dry = "--dry-run" in args
            graph.load_seeds()
            result = check(args[1], dry_run=dry)
            if not dry:
                record(args[1], {**result, "dry_run": False})
            print(json.dumps(result, ensure_ascii=False, indent=1))
            return 0
        if args[0] in ("on", "off"):
            set_enabled(args[1], args[0] == "on")
            print(args[1], args[0])
            return 0
    print(usage)
    return 2


sys.exit(main(sys.argv[1:]))
