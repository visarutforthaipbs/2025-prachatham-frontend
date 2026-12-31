# Plan: put the bait on the CMS server (NOT DONE, needs Visarut's OK)

**Why:** in the web log from 16 Oct to 31 Dec 2026, about 290 addresses asked the CMS server for `/.env`, `/.env.local` or `/.env.production`. Almost nobody asks www.

**What we got wrong at first:** those visitors come to the server's bare IP address, not to `cms.prachatham.com`. That web log only holds requests that match no known domain. So a redirect in WordPress would never see them.

## The change

One text file, served only when somebody calls the server by its IP or by an unknown name. WordPress, its database and `cms.prachatham.com` are not touched.

- `GET /.env` returns the same pretend lines as www, pointing to `https://www.prachatham.com/mcp` and `/v1`.
- Everything else stays 404, as today.
- The key is fixed, because a plain file can't make a new one per visit. A visitor using it on www came from the server. We can't tell two such visitors apart by the key.
- No script runs, nothing is redirected, and no answer is collected on the server.

## Steps

1. Try the config in a throwaway OpenLiteSpeed container first. It has not been tested yet.
2. Back up `/usr/local/lsws/conf` to `/root/backups/<date>-honeypot/`.
3. Add a virtual host `gate` with its own folder (not under `/var/www`), scripts off, and one static file.
4. Add `map gate *` to both listeners, after the existing `map wordpress cms.prachatham.com`. The exact name should still win; step 1 must prove it.
5. Restart OpenLiteSpeed. The CMS is away for a few seconds, and www pages that are not cached can fail during that time.
6. Check: `/.env` by IP gives the pretend file; other paths by IP give 404; `cms.prachatham.com` home, login, REST and one upload answer as before; www home, an article and search work.

## Undo

Restore the backed-up `conf` folder and restart OpenLiteSpeed. Same few seconds.

## Risks

- A wrong line in the config can stop the web server. Editors and new www content would be down until the undo.
- The server's address may appear in "exposed secrets" lists, and scanners or the hosting company may write to us.
- More scanners may come once the address looks interesting.
