## Learned User Preferences

- After substantive work, the user often wants changes committed and pushed to GitHub for deployment.
- Commit on a feature branch and open a PR unless the user explicitly says to push to `main`; `main` deploys to production via CI. Never push or deploy without being asked.
- Cloudflare deployment for this app: env and `wrangler.toml` wiring matter; secrets are sometimes created or managed through the Cloudflare dashboard when that fits the workflow.
- The home page “latest blocks” section should auto-refresh on a slower cadence than headline stats (roughly 30 seconds to one minute was the settled range).
- Sitewide typography: Comfortaa font.

## Learned Workspace Facts

- Default public testnet RPC is `https://testnet-rpc.boing.network/` (read-only, no API key); Testnet should use that rather than localhost unless the user explicitly chooses local or custom RPC. Extra testnet fallback origins require explicit configuration.
- Public gateway and explorer `/api/rpc` both cap JSON at 6 MiB and reject truncated/invalid bodies; explorer block fetches use `include_code=false` (slim stubs for PutBlob/deploy bytes).
- PutBlob raw download is gated: Phase 34 wallet proof (publisher / ACL grantee) primary, operator / `BOING_BLOB_DOWNLOAD_TOKENS` override; `/api/blob/download` uses `BOING_BLOB_DOWNLOAD_RPC` or the configured network RPC.
- DEX listing aligns to one RPC snapshot: `boing_getNetworkInfo` fields `developer.dex_discovery_methods` and `end_user.canonical_native_dex_factory` together with factory-scoped `boing_listDexPools` and `boing_listDexTokens`.
- Node operator defaults for metadata scan depth, receipt caps, and related env are documented in the boing.network repo (`tools/boing-node-public-testnet.env.example`, `docs/PUBLIC-RPC-NODE-UPGRADE-CHECKLIST.md` upgrade section); env-only updates need a process restart on the node, code changes need a new `boing-node` build.
- Token and asset discoverability pages aggregate from RPC with real limits (timeouts, pruning, receipt coverage); durable planet-scale indexing is a separate OBS-1 / indexer concern, not the same as bounded RPC aggregation.
- Explorer QA registry and routine chain reads target the public testnet RPC; upgrading only a user’s local node does not change production observer behavior.
- Browser direct calls to the public RPC can fail CORS; same-origin API routes or proxy patterns are the right fix when preflight from the explorer origin is blocked.
