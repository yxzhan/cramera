# Changelog entries

A pull request does not edit `CHANGELOG.md`. Every pull request used to add its entry at
the top of the same section there, so after each merge every other open pull request
conflicted. Instead, add the entry as a file of its own here:

```
changelog.d/<name>.<section>.md
```

- `<name>` is a short kebab-case name of the change, unique among the waiting entries,
  such as `stored-run-replay` or `route-error-500`.
- `<section>` is the section of the release it belongs to: `added`, `fixed`, `changed`
  or `removed`.
- The file holds the entry exactly as it goes into that section of `CHANGELOG.md`: one
  or more bullets starting with `- `, wrapped as the changelog is, with the issue
  number at the end, e.g. `(#130)`.

After a merge to main, the workflow `.github/workflows/changelog.yml` runs
`scripts/fold_changelog.py`: it puts each entry at the top of its section of the release
in progress, the first `## ` heading of `CHANGELOG.md`, removes its file and commits
both to main. The format job checks the entries of every pull request with
`python scripts/fold_changelog.py --check`, which refuses an entry holding a heading
(put an entry of another section into a file of its own), and fails a pull request that
edits `CHANGELOG.md`. Run the same check for yours.
