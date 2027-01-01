Set `DRPC_API_KEY` in your environment or in `examples/hono/.env` for testing and running the demo. Base and Unichain use authenticated dRPC when the key is set, or public dRPC when it is omitted. No other RPC providers are used.

Run these commands from the repository root to install from the workspace lockfile and start the example.

```sh
bun install --frozen-lockfile
bun run --cwd examples/hono dev
```

open http://localhost:3000
