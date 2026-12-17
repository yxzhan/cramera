Run the working plan in simulation, as the page's Simulate buttons do, and wait for it.
physics=false runs it kinematically (fast; motions as planned); physics=true runs it in
the physics simulation (slower; objects can slip or fall). The real robot is never
used. A simulation does not need a passed validation, but validate first: its messages
are clearer.

Waits up to wait_seconds (default 240) for the run to end, then returns its progress:
state (running, saving, finished, failed, stopped, ...), the steps done of the total,
the step running now, each step's state, and for a failed run the failing step with the
reason and the end of the run's output. If it is still running, call get_simulation to
wait more. Only one run goes at a time on the platform.
