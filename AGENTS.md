# Working on cramera

See `README.md` for what the packages do and `docs/architecture.md` for how they fit
together.

## CRAM is reached through cramera-bridge only

`cramera-bridge` (`cramera_bridge`) is the only package that imports the CRAM workspace,
and it lives there: `cramera_bridge/` of
[cram2/cognitive_robot_abstract_machine](https://github.com/cram2/cognitive_robot_abstract_machine),
with its tests under `test/cramera_bridge_test`. No package of this repository imports
`coraplex`, `cramph`, `semantic_digital_twin`, `giskardpy`, `krrood` (a namespace its
many `krrood-*` distributions share, `probabilistic_models` and `random_events`
included), `krrood_spatial_math`, `krrood_compute_resources`, `krrood_synchronization`,
`random_events_lib`, `segmind`, `robokudo`, `physics_simulators` or `experiments`, nor
the `probabilistic_model` and `random_events` of older checkouts. When CRAM changes,
`cramera-bridge` is the only package that has to change with it, in a pull request to
the CRAM workspace. A change that needs a new protocol document or route is merged here
first; the bridge's pull request then names the commit of this repository it builds on
(`[tool.uv.sources]` of the workspace's `pyproject.toml`).

Every package of this repository, the plugins included, reaches CRAM through
`cramera-bridge`'s API or through the protocol (`cramera_protocol`):

- Do not add an `import` or `from ... import` of a CRAM package to this repository, in
  source or in tests, and not behind `TYPE_CHECKING` either.
- What a package of this repository needs from CRAM, such as a catalog of native
  actions, a world built from a plan or a plan run, is offered by `cramera-bridge` as data
  in the protocol's documents, or as a function of `cramera_bridge` that takes and returns
  such documents. Add it there; do not hand native CRAM objects across the boundary.
- A name CRAM defines, such as a status, an arm or an action field, crosses the boundary
  as the protocol's own name, translated inside `cramera-bridge` (as `PlanNodeStatus`
  translates coraplex's life cycle values), so a CRAM rename stays inside the package.
- Robots and actions are named by the identifier registry
  (`cramera_protocol.registry`, see `docs/plugins.md`); CRAM's are declared as the
  `cram` namespace in the entry points of `cramera_bridge/pyproject.toml` in the CRAM repository (class path
  and old names as aliases), so pin a new CRAM robot or action there and reinstall the
  bridge. The other names a saved file or a check relies on are pinned in
  `cramera_bridge/names.py` to snake_case identifiers of the protocol's own: plan node kinds,
  semantic annotation (surface) types, enumerations and their members, and the fields
  of every action. When CRAM renames or moves a class, update its path there and keep
  its identifier; when it renames an enumeration member or an action field, add it to
  the entry's `renamed` or, for an action field, to the `cramera.action_fields` entry
  points. When CRAM adds an action, a robot or a surface type, pin it. The bridge's
  `live/test_names.py` fails until the table follows CRAM.
  Labels shown to people and EQL queries follow CRAM's names by design.

Check a change with:

```bash
grep -rnE --exclude-dir=build "^\s*(from|import) (coraplex|cramph|semantic_digital_twin|giskardpy|krrood|krrood_spatial_math|krrood_compute_resources|krrood_synchronization|random_events_lib|segmind|robokudo|physics_simulators|experiments|probabilistic_model|random_events)\b" packages --include=*.py
```

which lists nothing. `packages/protocol/test/test_cram_boundary.py` runs the same check
in the test suite and fails on any such import.

## Changelog entries go into `changelog.d/`, never into `CHANGELOG.md`

This holds for every agent, session and person opening a pull request. A branch does
not edit `CHANGELOG.md`: when every pull request adds its entry at the top of the same
section, every other open one conflicts there after each merge. The format job fails a
pull request that edits `CHANGELOG.md`.

- Add the entry as a file of its own, `changelog.d/<name>.<section>.md`: `<name>` a
  short kebab-case name of the change, `<section>` one of `added`, `fixed`, `changed`
  or `removed`. One file per section; an entry holds no heading.
- The file holds the bullets exactly as they go into `CHANGELOG.md`, wrapped as the
  changelog is, ending with the issue number, e.g. `(#123)`:

  ```markdown
  - **An unexpected error in a route is answered as a 500.** A route that failed with
    anything but a viewer or protocol error closed the connection; the viewer now
    answers `500 Internal Server Error` with the error named in the JSON body (#123).
  ```

- A branch that still edits `CHANGELOG.md`, from before this rule: move its entry into
  `changelog.d/` and restore `CHANGELOG.md` to its base's version
  (`git checkout $(git merge-base origin/main HEAD) -- CHANGELOG.md`).
- Check the entries with `python scripts/fold_changelog.py --check`.

After the merge, the changelog workflow (`.github/workflows/changelog.yml`) folds each
entry into its section of the release in progress and removes its file;
`changelog.d/README.md` has the details.
