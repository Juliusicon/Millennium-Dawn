#!/usr/bin/env python3
"""Report and merge the starting air wings in history/units/*.txt.

Wings of one file that share province, aircraft type, variant, owner and start
experience are interchangeable, so they can be one wing of up to MAX_WING_SIZE
aircraft with the same total. Carrier wings (`cv_*`) are never merged.

`--fix --fix-tags SOV,USA` rewrites only the files named `<TAG>_*`. The totals
per (owner, type, variant, experience) are compared before writing, and nothing
is written if one differs.
"""

import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from validator_common import BaseValidator, list_files, run_validator_main

UNITS_DIR = "history/units"
DEFS_DIR = "common/units"
MAX_WING_SIZE = 100
CARRIER_PREFIX = "cv_"
REPORT_FILES = 10

AIR_WINGS_RE = re.compile(r"^air_wings\s*=\s*\{")
LOCATION_RE = re.compile(r"^\s*(\d+)\s*=\s*\{")
WING_RE = re.compile(r"^\s*(\w+)\s*=\s*\{([^{}]*)\}")
ATTR_RE = re.compile(r'(\w+)\s*=\s*("[^"]*"|[^\s"]+)')
NAME_RE = re.compile(r"^\s*name\s*=")
EXPERIENCE_RE = re.compile(r"^\s*start_experience_factor\s*=\s*([^\s#]+)")
AMOUNT_RE = re.compile(r"(\bamount\s*=\s*)\d+")
WING_SIZE_RE = re.compile(r"^[^#]*\bland_air_wing_size\s*=\s*(\d+)", re.MULTILINE)
STRING_RE = re.compile(r'"[^"]*"')

Key = Tuple[str, str, Tuple[Tuple[str, str], ...], Optional[float]]
Total = Tuple[str, str, str, Optional[float]]


@dataclass
class Wing:
    line: int
    province: str
    kind: str
    amount: int
    attrs: Tuple[Tuple[str, str], ...]
    experience: Optional[float] = None
    followers: List[int] = field(default_factory=list)

    @property
    def carrier(self) -> bool:
        return self.kind.startswith(CARRIER_PREFIX)

    @property
    def key(self) -> Key:
        return (self.province, self.kind, self.attrs, self.experience)

    @property
    def total_key(self) -> Total:
        attrs = dict(self.attrs)
        return (
            attrs.get("owner", ""),
            self.kind,
            attrs.get("version_name", ""),
            self.experience,
        )


def _code(line: str) -> str:
    return STRING_RE.sub('""', line).split("#", 1)[0]


def parse_wings(lines: List[str]) -> List[Wing]:
    """Wings of every top-level `air_wings` block, in file order."""
    wings: List[Wing] = []
    depth = 0
    province = ""
    current: Optional[Wing] = None
    for i, raw in enumerate(lines):
        line = raw.rstrip("\r")
        if depth == 0:
            if not AIR_WINGS_RE.match(line):
                continue
        elif depth == 1:
            location = LOCATION_RE.match(line)
            if location:
                province, current = location.group(1), None
        elif depth == 2:
            wing = WING_RE.match(line)
            attrs = dict(ATTR_RE.findall(wing.group(2))) if wing else {}
            if wing and "amount" in attrs:
                amount = int(attrs.pop("amount"))
                current = Wing(
                    i, province, wing.group(1), amount, tuple(sorted(attrs.items()))
                )
                wings.append(current)
            elif current and NAME_RE.match(line):
                current.followers.append(i)
            elif current:
                experience = EXPERIENCE_RE.match(line)
                if experience:
                    current.experience = float(experience.group(1))
                    current.followers.append(i)
        code = _code(line)
        depth += code.count("{") - code.count("}")
    return wings


def merge_groups(wings: List[Wing]) -> Dict[Key, List[Wing]]:
    groups: Dict[Key, List[Wing]] = defaultdict(list)
    for wing in wings:
        if not wing.carrier:
            groups[wing.key].append(wing)
    return groups


def wings_after_merge(group: List[Wing]) -> int:
    return math.ceil(sum(w.amount for w in group) / MAX_WING_SIZE)


def foldable(group: List[Wing]) -> bool:
    return all(w.amount <= MAX_WING_SIZE for w in group)


def mergeable(group: List[Wing]) -> bool:
    return foldable(group) and wings_after_merge(group) < len(group)


def merge_lines(lines: List[str], wings: List[Wing]) -> List[str]:
    """`lines` with every group refilled to full wings, the surplus wings gone."""
    drop: set = set()
    amounts: Dict[int, int] = {}
    for group in merge_groups(wings).values():
        if not foldable(group):
            continue
        left = sum(w.amount for w in group)
        for n, wing in enumerate(group):
            if n < wings_after_merge(group):
                amounts[wing.line] = min(left, MAX_WING_SIZE)
                left -= amounts[wing.line]
            else:
                drop.add(wing.line)
                drop.update(wing.followers)
    return [
        (
            AMOUNT_RE.sub(lambda m: f"{m.group(1)}{amounts[i]}", line, count=1)
            if i in amounts
            else line
        )
        for i, line in enumerate(lines)
        if i not in drop
    ]


def split_lines(text: str) -> List[str]:
    return text.split("\n")


def totals(wings: List[Wing]) -> Counter:
    result: Counter = Counter()
    for wing in wings:
        result[wing.total_key] += wing.amount
    return result


class Validator(BaseValidator):
    TITLE = "AIR WINGS"
    STAGED_EXTENSIONS = [".txt"]

    def __init__(self, *args, fix: bool = False, fix_tags: str = "", **kwargs):
        super().__init__(*args, **kwargs)
        self.fix = fix
        self.fix_tags = [t for t in fix_tags.split(",") if t]

    def run_validations(self):
        files = {}
        for path in list_files(Path(self.mod_path) / UNITS_DIR, recursive=False):
            try:
                text = Path(path).read_bytes().decode("utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            lines = split_lines(text)
            wings = parse_wings(lines)
            if wings:
                rel = Path(path).relative_to(self.mod_path).as_posix()
                files[rel] = (lines, wings)

        self._report_totals(files)
        self._report_wing_sizes()
        if self.fix:
            self._apply_fix(files)

    def _report_totals(self, files: Dict[str, Tuple[List[str], List[Wing]]]):
        all_wings = [w for _, wings in files.values() for w in wings]
        carriers = sum(w.carrier for w in all_wings)
        groups = [
            g for _, wings in files.values() for g in merge_groups(wings).values()
        ]
        open_groups = [g for g in groups if mergeable(g)]
        merged_wings = carriers + sum(
            wings_after_merge(g) if mergeable(g) else len(g) for g in groups
        )
        for rel, (_, wings) in files.items():
            for wing in wings:
                if wing.amount > MAX_WING_SIZE and not wing.carrier:
                    self.add_error(
                        "wing-too-large",
                        f"{wing.kind} wing has {wing.amount} aircraft, "
                        f"the limit is {MAX_WING_SIZE}",
                        rel,
                        wing.line + 1,
                    )
        self.log(
            f"  {len(files)} files | {len(all_wings)} wings | "
            f"{sum(w.amount for w in all_wings)} aircraft | {carriers} carrier wings",
            "always",
        )
        self.log(
            f"  {len(open_groups)} mergeable groups | "
            f"{len(all_wings)} -> {merged_wings} wings after merging all",
            "always",
        )
        rows = sorted(files.items(), key=lambda item: -len(item[1][1]))
        for rel, (lines, wings) in rows[:REPORT_FILES]:
            after = len(parse_wings(merge_lines(lines, wings)))
            self.log(f"  {Path(rel).name}: {len(wings)} -> {after} wings", "always")

    def _report_wing_sizes(self):
        sizes: Counter = Counter()
        for path in list_files(Path(self.mod_path) / DEFS_DIR, recursive=False):
            try:
                text = Path(path).read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            sizes.update(int(n) for n in WING_SIZE_RE.findall(text))
        listing = ", ".join(f"{s} x{n}" for s, n in sorted(sizes.items(), reverse=True))
        self.log(f"  land_air_wing_size: {listing}", "always")

    def _apply_fix(self, files: Dict[str, Tuple[List[str], List[Wing]]]):
        if not self.fix_tags:
            self.add_error("fix", "--fix needs --fix-tags, e.g. --fix-tags SOV,USA")
            return
        prefixes = tuple(f"{tag}_" for tag in self.fix_tags)
        rewrites: Dict[str, List[str]] = {}
        for rel, (lines, wings) in files.items():
            if not Path(rel).name.startswith(prefixes):
                continue
            merged = merge_lines(lines, wings)
            after = parse_wings(merged)
            before_total, after_total = totals(wings), totals(after)
            self.log(
                f"  {Path(rel).name}: {len(wings)} -> {len(after)} wings, "
                f"{sum(before_total.values())} = {sum(after_total.values())} aircraft",
                "always",
            )
            if before_total != after_total:
                self.add_error(
                    "fix-totals",
                    "aircraft totals differ after merging, nothing written",
                    rel,
                )
            rewrites[rel] = merged
        if any(i.category == "fix-totals" for i in self._issues):
            return
        for rel, merged in rewrites.items():
            (Path(self.mod_path) / rel).write_bytes("\n".join(merged).encode("utf-8"))


def _add_extra_args(parser):
    parser.add_argument(
        "--fix",
        action="store_true",
        help="Merge interchangeable starting wings in the files chosen by --fix-tags",
    )
    parser.add_argument(
        "--fix-tags",
        default="",
        help="Comma-separated country tags whose history/units files --fix may write",
    )


if __name__ == "__main__":
    run_validator_main(
        Validator,
        "Report and merge starting air wings in Millennium Dawn",
        extra_args_fn=_add_extra_args,
    )
