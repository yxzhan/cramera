"""
Folding the changelog entries waiting in their own files into the changelog.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "fold_changelog.py"
"""
The script under test, which is no installed module.
"""

specification = importlib.util.spec_from_file_location("fold_changelog", SCRIPT)
fold_changelog = importlib.util.module_from_spec(specification)
sys.modules[specification.name] = fold_changelog
specification.loader.exec_module(fold_changelog)

CHANGELOG = """\
# Changelog

Intro.


## 1.0.0 · in progress

### Added
- **An older feature.** It stays below.

### Fixed
- **An older fix.**


## Week 43

### Added
- **A released feature.**
"""
"""

A changelog with a release in progress and a released one.
"""


def repository(tmp_path: Path, **entries: str) -> Path:
    """

    :param tmp_path: An empty directory.
    :param entries: The text of each waiting entry, by its file name with ``_`` for
        ``.``.
    :return: A repository with the changelog and the entries.
    """
    (tmp_path / "CHANGELOG.md").write_text(CHANGELOG, encoding="utf-8")
    directory = tmp_path / "changelog.d"
    directory.mkdir()
    (directory / "README.md").write_text("# Changelog entries\n", encoding="utf-8")
    for name, text in entries.items():
        (directory / name.replace("_", ".")).write_text(text, encoding="utf-8")
    return tmp_path


def test_an_entry_goes_to_the_top_of_its_section_of_the_release_in_progress(
    tmp_path,
):
    root = repository(tmp_path, new_added_md="- **A new feature.** (#1)\n")
    folded = fold_changelog.fold(root)
    assert [entry.path.name for entry in folded] == ["new.added.md"]
    text = (root / "CHANGELOG.md").read_text(encoding="utf-8")
    assert "### Added\n- **A new feature.** (#1)\n- **An older feature.**" in text
    assert text.count("A new feature") == 1
    assert text.endswith("### Added\n- **A released feature.**\n")


def test_folded_entries_are_removed_and_the_readme_stays(tmp_path):
    root = repository(tmp_path, one_fixed_md="- **One fix.**\n")
    fold_changelog.fold(root)
    assert sorted(path.name for path in (root / "changelog.d").iterdir()) == [
        "README.md"
    ]


def test_entries_keep_the_order_of_their_names(tmp_path):
    root = repository(
        tmp_path,
        a_fixed_md="- **Fix a.**\n",
        b_fixed_md="- **Fix b.**\n",
    )
    fold_changelog.fold(root)
    text = (root / "CHANGELOG.md").read_text(encoding="utf-8")
    assert "### Fixed\n- **Fix a.**\n- **Fix b.**\n- **An older fix.**" in text


def test_an_entry_of_several_lines_and_bullets_is_kept_whole(tmp_path):
    entry = "- **Two lines.** The first\n  and the second.\n- **A second bullet.**\n"
    root = repository(tmp_path, long_added_md=f"\n{entry}\n\n")
    fold_changelog.fold(root)
    text = (root / "CHANGELOG.md").read_text(encoding="utf-8")
    assert f"### Added\n{entry}- **An older feature.**" in text


def test_a_section_the_release_lacks_is_started_at_its_end(tmp_path):
    root = repository(tmp_path, gone_removed_md="- **A removed part.**\n")
    fold_changelog.fold(root)
    text = (root / "CHANGELOG.md").read_text(encoding="utf-8")
    assert (
        "- **An older fix.**\n\n### Removed\n- **A removed part.**\n\n\n## Week 43"
        in text
    )


def test_without_entries_the_changelog_is_left_as_it_is(tmp_path):
    root = repository(tmp_path)
    assert fold_changelog.fold(root) == []
    assert (root / "CHANGELOG.md").read_text(encoding="utf-8") == CHANGELOG


@pytest.mark.parametrize(
    "name, text",
    [
        ("Upper.added.md", "- **Entry.**\n"),
        ("entry.md", "- **Entry.**\n"),
        ("entry.improved.md", "- **Entry.**\n"),
        ("entry.added.txt", "- **Entry.**\n"),
        ("entry.added.md", "An entry without a bullet.\n"),
        ("both.added.md", "- **New.**\n\n### Fixed\n- **Its fix.**\n"),
        ("release.added.md", "- **New.**\n## 2.0.0\n"),
    ],
)
def test_an_invalid_entry_folds_nothing(tmp_path, name, text):
    root = repository(tmp_path, good_added_md="- **Good.**\n")
    (root / "changelog.d" / name).write_text(text, encoding="utf-8")
    with pytest.raises(fold_changelog.InvalidEntry):
        fold_changelog.fold(root)
    assert (root / "CHANGELOG.md").read_text(encoding="utf-8") == CHANGELOG
    assert (root / "changelog.d" / "good.added.md").exists()


def test_check_reports_an_invalid_entry_and_changes_nothing(tmp_path, capsys):
    root = repository(tmp_path, good_added_md="- **Good.**\n")
    assert fold_changelog.main(["--check", "--repository", str(root)]) == 0
    (root / "changelog.d" / "bad.later.md").write_text("- **Bad.**\n", encoding="utf-8")
    assert fold_changelog.main(["--check", "--repository", str(root)]) == 1
    assert capsys.readouterr().err.startswith("changelog.d/bad.later.md: ")
    assert (root / "CHANGELOG.md").read_text(encoding="utf-8") == CHANGELOG


def test_a_changelog_without_a_release_folds_nothing(tmp_path, capsys):
    root = repository(tmp_path, good_added_md="- **Good.**\n")
    (root / "CHANGELOG.md").write_text("# Changelog\n", encoding="utf-8")
    assert fold_changelog.main(["--repository", str(root)]) == 1
    assert capsys.readouterr().err == "CHANGELOG.md has no '## ' heading\n"
    assert (root / "changelog.d" / "good.added.md").exists()


def test_the_repositorys_own_entries_are_valid():
    fold_changelog.EntryDirectory(SCRIPT.parent.parent / "changelog.d").entries()
