"""
Fold the changelog entries waiting in ``changelog.d/`` into ``CHANGELOG.md``.

A pull request does not edit ``CHANGELOG.md``: every one adds its entry at the top of
the same section, so after each merge every other open pull request conflicts there.
Instead it adds its entry as a file of its own, ``changelog.d/<name>.<section>.md``,
which no other pull request touches. After a merge to main, the changelog workflow runs
this script: each entry goes to the top of its section of the release in progress, the
first ``## `` heading of ``CHANGELOG.md``, and its file is removed.

``--check`` only checks the entries, as the pull requests' format job does.
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path

from typing_extensions import List, Optional, Sequence

REPOSITORY_ROOT = Path(__file__).resolve().parent.parent
"""
The repository whose changelog is folded.
"""

CHANGELOG = "CHANGELOG.md"
"""
The changelog, relative to the repository.
"""

ENTRY_DIRECTORY = "changelog.d"
"""
The directory the entries wait in, relative to the repository.
"""

ENTRY_DIRECTORY_README = "README.md"
"""
The file explaining the entries, which is no entry itself.
"""

RELEASE_HEADING = "## "
"""
How a release's heading starts; the first one is the release in progress.
"""

SECTION_HEADING = "### "
"""
How a section's heading starts.
"""

ENTRY_START = "- "
"""
How an entry starts, as a bullet of the section.
"""

HEADING_START = "#"
"""
How a heading starts, which no line of an entry may: it would split its release.
"""

ENTRY_NAME = re.compile(r"(?P<name>[a-z0-9][a-z0-9-]*)\.(?P<section>[a-z]+)\.md")
"""
The name of an entry's file: a kebab-case name and the section it belongs to.
"""


class Section(StrEnum):
    """
    The sections of a release an entry can belong to, by the name its file gives.
    """

    REMOVED = "removed"
    ADDED = "added"
    FIXED = "fixed"
    CHANGED = "changed"

    @property
    def heading(self) -> str:
        """
        :return: The section's heading in the changelog.
        """
        return f"{SECTION_HEADING}{self.value.capitalize()}"


class InvalidEntry(ValueError):
    """
    A file in the entry directory that is no valid entry.
    """

    def __init__(self, path: Path, reason: str):
        """
        :param path: The file.
        :param reason: What makes it no valid entry.
        """
        super().__init__(f"{ENTRY_DIRECTORY}/{path.name}: {reason}")


class InvalidChangelog(ValueError):
    """
    A changelog the entries cannot be folded into.
    """


@dataclass(frozen=True)
class Entry:
    """
    One changelog entry waiting in its own file.
    """

    path: Path
    """
    The entry's file.
    """

    section: Section
    """
    The section it belongs to.
    """

    text: str
    """
    The entry as it goes into the section: one or more bullets, ending in a newline.
    """

    @classmethod
    def read(cls, path: Path) -> Entry:
        """
        :param path: A file in the entry directory.
        :return: The entry it holds.
        :raises InvalidEntry: When its name or its text is not an entry's.
        """
        match = ENTRY_NAME.fullmatch(path.name)
        if match is None:
            raise InvalidEntry(path, "name an entry <name>.<section>.md, in kebab case")
        try:
            section = Section(match["section"])
        except ValueError:
            sections = ", ".join(section.value for section in Section)
            raise InvalidEntry(path, f"the section is one of {sections}") from None
        text = path.read_text(encoding="utf-8").strip("\n")
        if not text.startswith(ENTRY_START):
            raise InvalidEntry(path, f"an entry starts with {ENTRY_START!r}")
        if any(line.startswith(HEADING_START) for line in text.splitlines()):
            raise InvalidEntry(
                path,
                "an entry holds no heading; put an entry of another section into a "
                "file of its own",
            )
        return cls(path=path, section=section, text=f"{text}\n")


@dataclass(frozen=True)
class EntryDirectory:
    """
    The directory the entries wait in.
    """

    path: Path
    """
    The directory.
    """

    def entries(self) -> List[Entry]:
        """
        :return: The entries, ordered by their file's name.
        :raises InvalidEntry: When a file is no valid entry.
        """
        if not self.path.is_dir():
            return []
        return [
            Entry.read(path)
            for path in sorted(self.path.iterdir())
            if path.is_file() and path.name != ENTRY_DIRECTORY_README
        ]


@dataclass
class Changelog:
    """
    The changelog's lines, with the entries folded into its release in progress.
    """

    lines: List[str]
    """
    The changelog's lines, each ending in a newline.
    """

    def release_end(self, start: int) -> int:
        """
        :param start: The line of a release's heading.
        :return: The line the release ends before: the next release's heading, or the
            end of the changelog.
        """
        for index in range(start + 1, len(self.lines)):
            if self.lines[index].startswith(RELEASE_HEADING):
                return index
        return len(self.lines)

    def release_in_progress(self) -> int:
        """
        :return: The line of the first release's heading.
        :raises InvalidChangelog: When the changelog has no release.
        """
        for index, line in enumerate(self.lines):
            if line.startswith(RELEASE_HEADING):
                return index
        raise InvalidChangelog(f"{CHANGELOG} has no {RELEASE_HEADING!r} heading")

    def section_heading(self, section: Section) -> Optional[int]:
        """
        :param section: A section.
        :return: The line of its heading in the release in progress, or None.
        """
        start = self.release_in_progress()
        for index in range(start + 1, self.release_end(start)):
            if self.lines[index].rstrip("\n") == section.heading:
                return index
        return None

    def add(self, entry: Entry) -> None:
        """
        Put an entry at the top of its section of the release in progress, starting the
        section at the release's end where it has none.

        :param entry: The entry.
        """
        heading = self.section_heading(entry.section)
        if heading is None:
            end = self.release_end(self.release_in_progress())
            while end > 0 and not self.lines[end - 1].strip():
                end -= 1
            self.lines[end:end] = ["\n", f"{entry.section.heading}\n"]
            heading = end + 1
        self.lines[heading + 1 : heading + 1] = entry.text.splitlines(keepends=True)

    def text(self) -> str:
        """
        :return: The changelog.
        """
        return "".join(self.lines)


def fold(repository: Path) -> List[Entry]:
    """
    Fold the waiting entries into the changelog and remove their files.

    :param repository: The repository.
    :return: The entries folded.
    :raises InvalidEntry: When a file in the entry directory is no valid entry; then
        nothing is folded.
    :raises InvalidChangelog: When the changelog has no release to fold into; then
        nothing is folded either.
    """
    entries = EntryDirectory(repository / ENTRY_DIRECTORY).entries()
    if not entries:
        return []
    path = repository / CHANGELOG
    changelog = Changelog(path.read_text(encoding="utf-8").splitlines(keepends=True))
    for entry in reversed(entries):
        changelog.add(entry)
    path.write_text(changelog.text(), encoding="utf-8")
    for entry in entries:
        entry.path.unlink()
    return entries


def main(arguments: Optional[Sequence[str]] = None) -> int:
    """
    :param arguments: The command line arguments, None for the process's own.
    :return: The exit status: 1 when an entry or the changelog is invalid.
    """
    parser = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    parser.add_argument(
        "--check", action="store_true", help="only check the entries, fold nothing"
    )
    parser.add_argument(
        "--repository",
        type=Path,
        default=REPOSITORY_ROOT,
        help="the repository (default: the one holding this script)",
    )
    options = parser.parse_args(arguments)
    try:
        if options.check:
            entries = EntryDirectory(options.repository / ENTRY_DIRECTORY).entries()
            print(f"{len(entries)} changelog entries are valid")
        else:
            entries = fold(options.repository)
            print(f"folded {len(entries)} changelog entries into {CHANGELOG}")
    except (InvalidEntry, InvalidChangelog) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
