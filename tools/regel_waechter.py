#!/usr/bin/env python
"""Regel-Wächter: prüft nur die neuen Zeilen eines PRs gegen main, Altlasten blockieren nichts.

Aufruf: python tools/regel_waechter.py [--base origin/main]; der PR-Text kommt aus der Umgebung (PR_TEXT).
Eine geänderte Altlast-Zeile ist grün, solange sie in ihrem Hunk nicht mehr Verstöße trägt als vorher.
"""

import argparse
import os
import posixpath
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable, Optional, Sequence

SELF_FILES = frozenset({"tools/regel_waechter.py", "tools/tests/regel_waechter_test.py"})
HASH_COMMENT_EXT = frozenset({".py", ".sh", ".ps1"})
SLASH_COMMENT_EXT = frozenset({".js", ".mjs", ".ts", ".tsx", ".jsx", ".rs"})
CODE_EXT = HASH_COMMENT_EXT | SLASH_COMMENT_EXT
SCRIPT_EXT = CODE_EXT | frozenset({".yml", ".yaml", ".bat", ".cmd"})
MAX_COMMENT_BLOCK = 4

TEST_FILE_RE = re.compile(r"(^|/)(tests?|__tests__)/|(^|/)test_[^/]*$|_test\.[^/]+$|\.(test|spec)\.[^/]+$")
WAIT_RE = re.compile(
    r"\b(?:sleep|setTimeout|setInterval|waitForTimeout|requestAnimationFrame)\s*\("
    r"|\bretr(?:y|ies|ied)\b|\bflaky\b|\bpoll(?:ing)?\b",
    re.IGNORECASE,
)
SUPPRESSION_RE = re.compile(
    r"eslint-disable(?:-next-line|-line)?|@ts-ignore|@ts-expect-error|#\s*noqa|#\s*type:\s*ignore"
    r"|#\s*pylint:\s*disable|#\s*pyright:\s*ignore|#!?\[allow\("
)
FREE_TEXT_DIRECTIVES = ("@ts-ignore", "@ts-expect-error")
REASON_RE = re.compile(r"(?:--|—|\s-\s|//|#)\s*\w.{2,}")
FREE_REASON_RE = re.compile(r"\s+\w.{2,}")
STASH_RE = re.compile(r"\bgit\s+stash\b")
USE_EFFECT_RE = re.compile(r"\buseEffect\s*\(")
PY_IMPORT_RE = re.compile(r"^\s*(?:from\s+(\.*)([\w.]*)\s+import\b|import\s+([\w.]+))")
JS_IMPORT_RE = re.compile(r"""(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']""")
BOUNDARY_RE = re.compile(r"`([^`]+)`\s+importiert nie\s+`([^`]+)`")
GROWTH_RE = re.compile(r"^\s*Regeltext wächst:\s*\S", re.MULTILINE)
AGENT_TEXT_NAMES = frozenset({"CLAUDE.md", "AGENTS.md"})


@dataclass(frozen=True)
class Hunk:
    path: str
    start: int
    added: tuple[str, ...]
    removed: tuple[str, ...]


@dataclass(frozen=True)
class Verstoss:
    path: str
    line: int
    regel: str
    ursache: str
    abhilfe: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}: [{self.regel}] {self.ursache} Abhilfe: {self.abhilfe}"


@dataclass(frozen=True)
class Regel:
    name: str
    ursache: str
    abhilfe: str
    gilt_fuer: Callable[[str], bool]
    verstoss: Callable[[str, str], bool]


def _ext(path: str) -> str:
    return posixpath.splitext(path)[1].lower()


def _is_comment(path: str, line: str) -> bool:
    stripped = line.lstrip()
    ext = _ext(path)
    if ext in HASH_COMMENT_EXT:
        return stripped.startswith("#") and not stripped.startswith("#!")
    return ext in SLASH_COMMENT_EXT and stripped.startswith("//")


def _waits(path: str, line: str) -> bool:
    return not _is_comment(path, line) and WAIT_RE.search(line) is not None


def _unreasoned_suppression(_path: str, line: str) -> bool:
    for match in SUPPRESSION_RE.finditer(line):
        rest = line[match.end() :]
        pattern = FREE_REASON_RE if match.group(0) in FREE_TEXT_DIRECTIVES else REASON_RE
        if not pattern.search(rest):
            return True
    return False


def _unreasoned_effect(_path: str, line: str) -> bool:
    return USE_EFFECT_RE.search(line) is not None and REASON_RE.search(line) is None


def _is_react_file(path: str) -> bool:
    return _ext(path) in {".tsx", ".jsx", ".ts", ".js"}


def _flat_module_in(folder: str, module: str, exists: Callable[[str], bool]) -> bool:
    first = module.split(".")[0]
    return exists(f"{folder}/{first}.py") or exists(f"{folder}/{first}")


def _imports_into(path: str, line: str, folder: str, exists: Callable[[str], bool]) -> bool:
    folder = folder.strip("/")
    ext = _ext(path)
    if ext == ".py":
        match = PY_IMPORT_RE.match(line)
        if not match:
            return False
        dots, from_module, plain = match.groups()
        if dots:
            base = posixpath.dirname(path)
            for _ in range(len(dots) - 1):
                base = posixpath.dirname(base)
            target = posixpath.join(base, from_module.replace(".", "/"))
            return target == folder or target.startswith(folder + "/")
        module = from_module or plain
        dotted = module.replace(".", "/")
        return dotted == folder or dotted.startswith(folder + "/") or _flat_module_in(folder, module, exists)
    if ext in SLASH_COMMENT_EXT:
        match = JS_IMPORT_RE.search(line)
        if not match or not match.group(1).startswith("."):
            return False
        target = posixpath.normpath(posixpath.join(posixpath.dirname(path), match.group(1)))
        return target == folder or target.startswith(folder + "/")
    return False


def _in_folder(path: str, folder: str) -> bool:
    folder = folder.strip("/")
    return path == folder or path.startswith(folder + "/")


def boundary_rules(claude_text: str, exists: Callable[[str], bool]) -> list[Regel]:
    rules = []
    for source, target in BOUNDARY_RE.findall(claude_text):
        rules.append(
            Regel(
                name="architekturgrenze",
                ursache=f"`{source}` importiert nie `{target}` (Grenze aus CLAUDE.md).",
                abhilfe=f"Gemeinsamen Code nach tools/ heben oder die Abhängigkeit umdrehen, statt `{target}` aus `{source}` zu laden.",
                gilt_fuer=lambda path, source=source: _in_folder(path, source) and _ext(path) in {".py", *SLASH_COMMENT_EXT},
                verstoss=lambda path, line, target=target: _imports_into(path, line, target, exists),
            )
        )
    return rules


STATIC_RULES = (
    Regel(
        "kein-warten-in-tests",
        "Neue Zeile im Testcode wartet auf Zeit (Sleep, Polling oder Retry) und verdeckt so einen Ablauffehler.",
        "Auf das Ereignis warten statt auf Zeit; wackelt der Test, die Ursache beheben.",
        lambda path: TEST_FILE_RE.search(path) is not None and _ext(path) in CODE_EXT,
        _waits,
    ),
    Regel(
        "unterdrueckung-ohne-grund",
        "Neue Lint- oder Typ-Unterdrückung ohne Grund in derselben Zeile.",
        "Grund anhängen (`-- Grund`, `# Grund` oder `// Grund`) oder die Meldung beheben.",
        lambda path: _ext(path) in CODE_EXT,
        _unreasoned_suppression,
    ),
    Regel(
        "git-stash",
        "`git stash` in einem Skript: der Stapel gilt für alle Arbeitskopien, ein Lauf holt den Stand eines anderen.",
        "Zwischenstand als WIP-Commit oder Worktree sichern.",
        lambda path: _ext(path) in SCRIPT_EXT,
        lambda _path, line: STASH_RE.search(line) is not None,
    ),
    Regel(
        "useeffect-ohne-grund",
        "Neues `useEffect` ohne Grund in derselben Zeile; Effekte gleichen oft nur Zustand ab, der abgeleitet werden kann.",
        "Wert beim Rendern ableiten oder im Ereignis setzen; sonst den Grund in dieselbe Zeile schreiben.",
        _is_react_file,
        _unreasoned_effect,
    ),
)


def parse_diff(text: str) -> list[Hunk]:
    hunks: list[Hunk] = []
    path = ""
    start = 0
    added: list[str] = []
    removed: list[str] = []
    open_hunk = False

    def close() -> None:
        if open_hunk and path:
            hunks.append(Hunk(path, start, tuple(added), tuple(removed)))

    for line in text.splitlines():
        if line.startswith("diff --git "):
            close()
            open_hunk = False
            path = ""
        elif line.startswith("+++ "):
            path = line[6:] if line.startswith("+++ b/") else ""
        elif line.startswith("@@"):
            close()
            match = re.match(r"@@ -\d+(?:,\d+)? \+(\d+)", line)
            start = int(match.group(1)) if match else 0
            added, removed, open_hunk = [], [], True
        elif open_hunk and line.startswith("+"):
            added.append(line[1:])
        elif open_hunk and line.startswith("-"):
            removed.append(line[1:])
    close()
    return hunks


def _line_findings(hunk: Hunk, rule: Regel) -> list[Verstoss]:
    flagged = [(hunk.start + i, line) for i, line in enumerate(hunk.added) if rule.verstoss(hunk.path, line)]
    before = sum(1 for line in hunk.removed if rule.verstoss(hunk.path, line))
    return [Verstoss(hunk.path, number, rule.name, rule.ursache, rule.abhilfe) for number, _ in flagged[before:]]


def _comment_block_findings(hunk: Hunk, read_lines: Callable[[str], Optional[Sequence[str]]]) -> list[Verstoss]:
    if _ext(hunk.path) not in CODE_EXT:
        return []
    full = read_lines(hunk.path)
    removed_comments = sum(1 for line in hunk.removed if _is_comment(hunk.path, line))
    findings: list[Verstoss] = []
    seen: set[int] = set()
    for i, line in enumerate(hunk.added):
        number = hunk.start + i
        if not _is_comment(hunk.path, line) or number in seen:
            continue
        low, high = number, number
        if full is not None:
            while low > 1 and _is_comment(hunk.path, full[low - 2]):
                low -= 1
            while high < len(full) and _is_comment(hunk.path, full[high]):
                high += 1
        else:
            while high - hunk.start + 1 < len(hunk.added) and _is_comment(hunk.path, hunk.added[high - hunk.start + 1]):
                high += 1
        seen.update(range(low, high + 1))
        length = high - low + 1
        if length > MAX_COMMENT_BLOCK and length > removed_comments:
            findings.append(
                Verstoss(
                    hunk.path,
                    number,
                    "kommentarblock",
                    f"Neuer Kommentarblock mit {length} Zeilen (erlaubt höchstens {MAX_COMMENT_BLOCK}).",
                    "Auf den einen Grund kürzen, den der Code nicht zeigt; Erklärung gehört in Namen, Typen oder die PR-Beschreibung.",
                )
            )
    return findings


def _budget_findings(hunks: Iterable[Hunk], pr_text: str) -> list[Verstoss]:
    growth = 0
    first: Optional[tuple[str, int]] = None
    for hunk in hunks:
        if posixpath.basename(hunk.path) not in AGENT_TEXT_NAMES:
            continue
        delta = sum(1 for line in hunk.added if line.strip()) - sum(1 for line in hunk.removed if line.strip())
        growth += delta
        if delta > 0 and first is None:
            first = (hunk.path, hunk.start)
    if growth <= 0 or first is None or GROWTH_RE.search(pr_text):
        return []
    return [
        Verstoss(
            first[0],
            first[1],
            "regeltext-waechst",
            f"Agententext wächst um {growth} Zeilen gegen main, ohne dass der PR es begründet.",
            "PR-Zeile `Regeltext wächst: <Grund>` ergänzen; eine Regel, die ein Wächter prüft, aus dem Text streichen.",
        )
    ]


def check(
    diff_text: str,
    pr_text: str = "",
    claude_text: str = "",
    exists: Callable[[str], bool] = lambda _path: False,
    read_lines: Callable[[str], Optional[Sequence[str]]] = lambda _path: None,
) -> list[Verstoss]:
    hunks = [hunk for hunk in parse_diff(diff_text) if hunk.path not in SELF_FILES]
    rules = [*STATIC_RULES, *boundary_rules(claude_text, exists)]
    findings: list[Verstoss] = []
    for hunk in hunks:
        for rule in rules:
            if rule.gilt_fuer(hunk.path):
                findings.extend(_line_findings(hunk, rule))
        findings.extend(_comment_block_findings(hunk, read_lines))
    findings.extend(_budget_findings(hunks, pr_text))
    return findings


def _read_lines(path: str) -> Optional[list[str]]:
    try:
        return Path(path).read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError):
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="origin/main", help="Stand, gegen den die neuen Zeilen zählen")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined] -- TextIO kennt reconfigure nur zur Laufzeit
    diff = subprocess.run(
        ["git", "-c", "core.quotepath=off", "diff", "-U0", "--no-color", "--no-renames", "--diff-filter=AM", f"{args.base}...HEAD"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=True,
    ).stdout
    claude = Path("CLAUDE.md")
    findings = check(
        diff,
        pr_text=os.environ.get("PR_TEXT", ""),
        claude_text=claude.read_text(encoding="utf-8") if claude.exists() else "",
        exists=lambda path: Path(path).exists(),
        read_lines=_read_lines,
    )
    for finding in findings:
        print(finding)
    print(f"Regel-Wächter: {len(findings)} Verstoß(e) in neuen Zeilen gegen {args.base}.")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
