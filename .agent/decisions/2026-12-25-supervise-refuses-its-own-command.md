# supervise() refuses to run as its own worker

**Decision:** `supervise()` throws before it starts anything when its parent process is a supervisor with the same `command`.

**Why:** in a compiled executable `process.execPath` is the executable itself, so a compiled supervisor written like the README example (`[process.execPath, "./server.ts"]`) started itself as its own worker, doubling the processes at each level. A script whose `command` names the script itself does the same without compiling.

- **Not on `ASTRO_BUN_WORKER` or the parent alone:** a worker may supervise a different command.
- **Not on the command alone:** a worker can start a fresh copy of its supervisor through another process, which inherits the variables.
- **Accepted gaps:** recursion through an intermediate process or between two commands is not detected. Setup before `supervise()` still runs in each refused worker until the restart limit stops the supervisor.
- **`ASTRO_BUN_WORKER` stays undocumented:** everything a worker starts inherits it. The README tells a worker from the supervisor with an argument instead.
