# cramera-stored-runs

The runs a project stored in a database, offered in the cramera viewer's scene picker
beside the saved bundles. A run that is not replayed yet is replayed into a bundle when
it is first chosen, and the picker then opens the bundle.

```bash
pip install -e 'packages/plugins/stored-runs[bridge]'
CRAMERA_STORED_RUNS=sqlite:////work/task_runs.sqlite cramera
```

The runs are read through the source a project registers under the entry-point group
`cramera.stored_runs`, as `cramera-replay-run` reads them (see
[cramera-bridge's README](https://github.com/cram2/cognitive_robot_abstract_machine/tree/main/cramera_bridge/README.md)); the plugin reaches the CRAM
workspace only through `cramera-bridge`, so the viewer runs in an environment with the
CRAM workspace and, for worlds built from ROS packages, with ROS sourced.

- `CRAMERA_STORED_RUNS` names the databases, separated by whitespace, in the order the
  picker offers their runs. The viewer reads its scenes directories from its environment
  (`CRAMERA_SCENES`, `CRAMERA_DATA`) too, and a URI in the environment keeps its
  password off the command line. Without it, the plugin loads no module and offers
  no routes, so the viewer imports nothing of cramera-bridge for it.
- `CRAMERA_STORED_RUN_SOURCE` names the source that reads them where several are
  installed.

The picker offers a run under its task, else its database's name, with its identifier,
such as `open the oven, run 12 (stored run)`, so the runs of one task are told apart.
Choosing it replays the whole run into the local scenes directory, under the name
`cramera-replay-run` gives it by default (`open_the_oven-12`); where several databases
are configured, the database's name goes in front (`task_runs-open_the_oven-12`), and
two configured databases of one name are refused. A run whose bundle a scenes directory
holds is offered as that saved bundle, so it is replayed once, whether here or with
`cramera-replay-run`.

A replay runs in a thread of its own, one at a time, since each builds a world with the
CRAM workspace; the status line says how far it is. A second replay of a run whose replay
has not ended is refused, and a page that asks for one follows the replay that runs. A
database that cannot be read is named below the picker with why; no URI is shown with
its password. Pages behind a password-checking proxy (`cramera --public-origin ...`) may
replay the runs offered too. The plans performed in a run are not replayed.

| Route below `/api/plugins/stored-runs/` | What it answers |
| --- | --- |
| `GET runs` | The runs of every configured database, or why they could not be listed. |
| `GET replays` | How far the replay of each run asked for is. |
| `POST replay` | Replays a run, given its database (as `runs` shows it) and identifier; answers at once. |
