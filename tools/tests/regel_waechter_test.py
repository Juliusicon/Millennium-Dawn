"""Tabellentest des Regel-Wächters: je Regel ein roter und ein grüner Fall."""

import sys
from pathlib import Path
from typing import Any, Optional, Sequence

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import regel_waechter

CLAUDE = "Grenzen: `tools/validation` importiert nie `tools/analysis`.\n"


def diff(path: str, added: Sequence[str], removed: Sequence[str] = (), start: int = 1) -> str:
    body = "".join(f"-{line}\n" for line in removed) + "".join(f"+{line}\n" for line in added)
    return f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -{start},{len(removed)} +{start},{len(added)} @@\n{body}"


def rules(text: str, **kwargs: Any) -> list[str]:
    return [finding.regel for finding in regel_waechter.check(text, **kwargs)]


TEST = "tools/tests/foo_test.py"
CASES = [
    ("sleep im Test rot", diff(TEST, ["    time.sleep(1)"]), ["kein-warten-in-tests"]),
    ("setTimeout im Test rot", diff("a/b.test.mjs", ["await new Promise((r) => setTimeout(r, 50));"]), ["kein-warten-in-tests"]),
    ("waitForTimeout rot", diff("tests/x.spec.ts", ["await page.waitForTimeout(500);"]), ["kein-warten-in-tests"]),
    ("retry im Test rot", diff(TEST, ["    for attempt in retries:"]), ["kein-warten-in-tests"]),
    ("sleep in Produktcode grün", diff("tools/run.py", ["    time.sleep(1)"]), []),
    ("Test ohne Warten grün", diff(TEST, ["    assert run() == 1"]), []),
    ("Kommentar über retry im Test grün", diff(TEST, ["    # kein retry nötig"]), []),
    ("noqa ohne Grund rot", diff("tools/a.py", ["import os  # noqa: F401"]), ["unterdrueckung-ohne-grund"]),
    ("noqa mit Grund grün", diff("tools/a.py", ["import os  # noqa: F401 -- Reexport"]), []),
    ("type ignore ohne Grund rot", diff("tools/a.py", ["x = f()  # type: ignore[misc]"]), ["unterdrueckung-ohne-grund"]),
    ("type ignore mit Grund grün", diff("tools/a.py", ["x = f()  # type: ignore[misc]  # Stub fehlt"]), []),
    ("ts-ignore ohne Grund rot", diff("a.ts", ["// @ts-ignore"]), ["unterdrueckung-ohne-grund"]),
    ("ts-expect-error mit Grund grün", diff("a.ts", ["// @ts-expect-error Bibliothek tippt falsch"]), []),
    ("eslint-disable mit Grund grün", diff("a.js", ["foo(); // eslint-disable-line no-console -- Ausgabe gewollt"]), []),
    ("rust allow ohne Grund rot", diff("a.rs", ["#[allow(dead_code)]"]), ["unterdrueckung-ohne-grund"]),
    ("git stash im Skript rot", diff("tools/x.sh", ["git stash push"]), ["git-stash"]),
    ("git stash im Workflow rot", diff(".github/workflows/x.yml", ["        run: git stash"]), ["git-stash"]),
    ("git status im Skript grün", diff("tools/x.sh", ["git status"]), []),
    ("useEffect ohne Grund rot", diff("app/a.tsx", ["  useEffect(() => setX(y), [y]);"]), ["useeffect-ohne-grund"]),
    ("useEffect mit Grund grün", diff("app/a.tsx", ["  useEffect(() => sub(), []); // Abo am Fremdsystem"]), []),
    ("Import über Grenze rot (Modul im Zielordner)", diff("tools/validation/v.py", ["from report import x"]), ["architekturgrenze"]),
    ("Import innerhalb Ordner grün", diff("tools/validation/v.py", ["from other import x"]), []),
    ("Import über Grenze, gepunkteter Pfad rot", diff("tools/validation/v.py", ["import tools.analysis.tick_audit"]), ["architekturgrenze"]),
    ("Grenze greift nicht für anderen Ordner", diff("tools/analysis/a.py", ["from report import x"]), []),
    ("Kommentarblock mit 5 Zeilen rot", diff("tools/a.py", ["# eins", "# zwei", "# drei", "# vier", "# fünf"]), ["kommentarblock"]),
    ("Kommentarblock mit 4 Zeilen grün", diff("tools/a.py", ["# eins", "# zwei", "# drei", "# vier"]), []),
    ("Shebang zählt nicht als Kommentar", diff("tools/a.py", ["#!/usr/bin/env python", "# a", "# b", "# c", "# d"]), []),
]


@pytest.mark.parametrize(("name", "text", "expected"), CASES, ids=[case[0] for case in CASES])
def test_rule_table(name: str, text: str, expected: list[str]) -> None:
    assert rules(text, claude_text=CLAUDE, exists=lambda path: path == "tools/analysis/report.py") == expected, name


def test_changed_legacy_line_without_new_violation_is_green() -> None:
    text = diff("tools/a.py", ["import os, sys  # noqa: F401"], removed=["import os  # noqa: F401"])
    assert rules(text) == []


def test_second_violation_in_same_hunk_is_red() -> None:
    text = diff("tools/a.py", ["import os  # noqa: F401", "import sys  # noqa: F401"], removed=["import os  # noqa: F401"])
    assert rules(text) == ["unterdrueckung-ohne-grund"]


def test_rewritten_long_legacy_comment_block_is_green() -> None:
    old = [f"# alt {i}" for i in range(6)]
    new = [f"# neu {i}" for i in range(6)]
    assert rules(diff("tools/a.py", new, removed=old)) == []


def test_comment_block_counts_unchanged_neighbours() -> None:
    full = ["# a", "# b", "# c", "# neu 1", "# neu 2", "x = 1"]
    lines: Optional[Sequence[str]] = full
    text = diff("tools/a.py", full[3:5], start=4)
    assert rules(text, read_lines=lambda _path: lines) == ["kommentarblock"]


def test_relative_import_over_boundary_is_red() -> None:
    text = diff("tools/validation/v.py", ["from ..analysis import tick_audit"])
    assert rules(text, claude_text=CLAUDE) == ["architekturgrenze"]


def test_js_import_over_boundary_is_red() -> None:
    text = diff("srv/server/a.mjs", ["import { x } from '../client/ui.mjs';"])
    assert rules(text, claude_text="`srv/server` importiert nie `srv/client`") == ["architekturgrenze"]


def test_agent_text_growth_needs_reason_line() -> None:
    text = diff("CLAUDE.md", ["- neue Regel"])
    assert rules(text) == ["regeltext-waechst"]
    assert rules(text, pr_text="Regeltext wächst: Wächter-Liste ergänzt") == []


def test_agent_text_shrink_is_green() -> None:
    assert rules(diff("AGENTS.md", ["- kurz"], removed=["- lang", "- länger"])) == []


def test_message_names_file_line_cause_and_remedy() -> None:
    (finding,) = regel_waechter.check(diff(TEST, ["", "    time.sleep(1)"], start=7))
    message = str(finding)
    assert message.startswith(f"{TEST}:8: [kein-warten-in-tests] ")
    assert "Abhilfe: Auf das Ereignis warten" in message


def test_guard_files_are_exempt() -> None:
    assert rules(diff("tools/tests/regel_waechter_test.py", ["time.sleep(1)", "git stash"])) == []
