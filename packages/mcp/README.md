# cramera-mcp

An [MCP](https://modelcontextprotocol.io) server that lets external agents (Claude Code,
Claude Desktop, any MCP client) use the plan builder: read the site, its templates and
object models, compose a plan, validate it in the digital twin and simulate it, with or
without physics. **Simulation only**: no tool starts, stops or configures a run on the
real robot, and while the plan builder is attached to the real robot, validation,
simulation and stop are refused.

```bash
pip install -e packages/mcp
cramera-mcp --viewer http://127.0.0.1:8711          # serves http://127.0.0.1:8722/mcp
claude mcp add --transport http cramera http://127.0.0.1:8722/mcp \
    --header "Authorization: Bearer $(cat ~/.cramera/mcp-token)"
```

- **A thin layer.** Every tool calls the plan builder's own HTTP routes with the bodies
  the plan builder page sends (`catalog`, `demo`, `validate`, `run`, `run/stop`,
  `plans`), so its checks, the validation gate and Stop apply unchanged. The server
  keeps one working plan; `set_plan` takes the whole plan document
  (`cramera_protocol.plan_builder.PlanDocument` as JSON).
- **A person watching.** Each change of the working plan is posted to `shared-plan`, and
  every open plan builder page shows it; its validations are sent with `shared`, so the
  pages play them too. Before each tool, the server reads `shared-plan`: edits a person
  made in the page since become the working plan, and the answer carries
  `changedInPage`.
- **Tools.** `get_site`, `list_templates`, `load_template`, `list_objects`, `new_plan`,
  `get_plan`, `set_plan`, `validate_plan`, `simulate_plan` (`physics` false or true,
  waits for the end), `get_simulation`, `stop_simulation`, `save_plan`,
  `list_saved_plans`, `open_saved_plan`. Their descriptions, the server's instructions
  and the plan format an agent reads are the Markdown files in
  `src/cramera_mcp/descriptions/`.
- **Who may connect.** The server listens on a loopback address only (`127.0.0.1`, `::1`
  or `localhost`; any other `--host` is refused) and answers a request only with
  `Authorization: Bearer <token>`. The token is read from `--token-file`
  (`CRAMERA_MCP_TOKEN_FILE`, default `~/.cramera/mcp-token`), which is written with a new
  random token, readable by its owner only, when it is missing. Requests naming another
  host are refused (DNS rebinding).
- **Real robot.** The check reads the plan builder's catalog: a robot profile attached to
  the real robot keeps its `real` executor, one in simulation has it removed. A run on the
  real robot is never stopped from here.
- **Extensions.** A package adds tools through the entry point group
  `cramera.mcp_tools`: a callable that takes the `ViewerClient` and returns functions,
  each offered as a tool named by the function and described by its docstring, so the
  package needs no import of this one.

Tests: `python -m pytest -q test` (a stand-in plan builder; no viewer needed).
