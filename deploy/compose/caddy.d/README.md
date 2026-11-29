Optional Caddy sites for the HTTPS stack (`BUZZ_COMPOSE_TLS=true`). Every `*.caddy` file here is loaded by the main
Caddyfile; the `*.example` files are templates (copy one, drop `.example`, put your domain in). The real `.caddy` files
are yours: they hold your host names, and `run.sh restart`/`upgrade` keep them.

- `admin.caddy` — the moderation dashboard host (`BUZZ_ADMIN_HOST`).
- `communities.caddy` — the wildcard for self-serve communities (`BUZZ_SELF_SERVE_COMMUNITY_DOMAIN`).

After adding or changing one: `docker compose -f compose.yml -f compose.caddy.yml -f compose.creaton.yml --env-file .env exec caddy caddy reload --config /etc/caddy/Caddyfile`
(or `./run.sh restart`).
