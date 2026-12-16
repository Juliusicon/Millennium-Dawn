#!/usr/bin/env python
"""Run one validator exactly as run_all_validators.py would, for the result store (vite.config.ts).

    validator_einzeln.py --liste                      one validator name per line
    validator_einzeln.py <name> --path . --strict --no-color
"""

import argparse
import os
import sys
import tempfile
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "validation"))
import run_all_validators as suite  # noqa: E402  (needs the path above)
from shared_utils import Colors  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("name", nargs="?", help="validator name, e.g. focus-tree")
    parser.add_argument("--liste", action="store_true", help="print the names and exit")
    parser.add_argument("--path", default=".")
    parser.add_argument("--strict", action="store_true")
    parser.add_argument("--no-color", action="store_true")
    args = parser.parse_args()
    # The suite prints check marks; vp reads the output through a pipe with the console code page.
    sys.stdout.reconfigure(encoding="utf-8")

    validators = suite.discover_validators()
    if args.liste:
        print("\n".join(name for name, _script, _label in validators))
        return 0
    chosen = [v for v in validators if v[0] == args.name]
    if not chosen:
        print(f"unknown validator {args.name!r}; --liste prints the names", file=sys.stderr)
        return 2

    if args.no_color:
        for color in ("RED", "GREEN", "YELLOW", "CYAN", "ENDC"):
            setattr(Colors, color, "")
    # The same flags main() hands to every validator.
    flags = [f for f, on in (("--strict", args.strict), ("--no-color", args.no_color)) if on]
    run_args = SimpleNamespace(
        strict=args.strict,
        no_color=args.no_color,
        format="text",
        output=None,
        persist_results=None,
    )
    with tempfile.TemporaryDirectory(prefix="md_validator_") as output_dir:
        return suite._run_suite(  # noqa: SLF001  (the one place that holds the exit rules)
            run_args, flags, output_dir, chosen, os.path.abspath(args.path)
        )


if __name__ == "__main__":
    sys.exit(main())
