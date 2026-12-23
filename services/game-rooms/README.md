# @creaton/game-rooms

The Colyseus 0.18 lobby, verified-host directory, match-ticket minter and gateway URL directory for Play. See
[docs/game-rooms.md](../../docs/game-rooms.md) and [docs/play-games.md](../../docs/play-games.md) for the contract,
settings and why the old Rust room service was replaced.

```bash
pnpm install
BUZZ_GAME_ROOMS_ORIGINS=http://127.0.0.1:5174 pnpm start
pnpm test
pnpm check
```

From the repository root, `just game-rooms`, `just game-rooms-test` and `just game-rooms-check` run the same commands.
