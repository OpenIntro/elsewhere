# Putting Elsewhere online (Fly.io)

Step-by-step instructions for making the game publicly available at an `https://` address.

Elsewhere runs as **one Docker container on one port**. It needs a host that provides a
persistent disk, websockets and HTTPS. These steps use [Fly.io](https://fly.io), which provides
all three and builds straight from the `Dockerfile` in this repository. The file `fly.toml` in
the repository root already holds the settings.

> These steps have been run once against Fly.io, on Windows. If a step fails, keep the error text:
> it is what is needed to fix it.

## Before you start

| | |
|---|---|
| **Cost** | Fly.io is a paid service and asks for a payment card. One small always-on machine with a 1 GB disk costs a few dollars a month. |
| **Which code** | Deploy a commit that has been verified. At the time of writing that is the cycle 09 QA commit, the tip of the `cycle9-qa` branch (once merged, the merge commit named in the project's updates); before it, the cycle 08 QA commit (tip of `cycle8-qa`), and before that `e1f3547` (winter cycle). Deploy the cycle 09 commit before 7 January, so the holiday take-down note reaches players. Newer verified commits are named in the project's updates. |
| **One machine only** | The server cannot be spread over several machines. Always run exactly one. |
| **You need** | A computer with `git` and a terminal. Docker is **not** needed on your computer: Fly builds the image. |

## Steps

### 1. Get the code

```sh
git clone https://github.com/OpenIntro/elsewhere.git
cd elsewhere
git checkout COMMIT   # COMMIT: the verified commit named above (the cycle 09 QA commit on cycle9-qa; before it, the cycle 08 QA commit on cycle8-qa)
```

### 2. Install the Fly command-line tool and sign in

Install `flyctl` by following <https://fly.io/docs/flyctl/install/>, then:

```sh
fly auth signup     # or: fly auth login
```

### 3. Create the app, keeping the settings in this repository

```sh
fly launch --copy-config --no-deploy
```

- Choose an **app name**. It becomes the address: `https://<app-name>.fly.dev`.
- Choose a **region** close to your players.
- If it offers to add a Postgres or Redis database, answer **no**. The game uses its own built-in
  database stored on the disk you create in the next step.
- If it asks whether to change the configuration, keep the existing one.

### 4. Create the disk that holds the world

Use the same region as in step 3.

```sh
fly volumes create elsewhere_data --size 1
```

Everything players make (profiles, buildings, letters, the Gazette) lives on this disk.

### 5. Set the secrets

```sh
fly secrets set SESSION_SECRET=$(openssl rand -hex 32)
```

On Windows PowerShell, `openssl` is usually missing. Use this instead:

```powershell
fly secrets set SESSION_SECRET=$(-join ((1..64) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) }))
```

Confirm it was saved with `fly secrets list`.

Optional, to switch on the moderation and admin tools:

```sh
ADMIN_TOKEN=$(openssl rand -hex 16)
echo "$ADMIN_TOKEN"          # save this somewhere safe: Fly will not show it again
fly secrets set ADMIN_TOKEN="$ADMIN_TOKEN"
```

Never put these values in the repository or share them.

### 6. Deploy

```sh
fly deploy
fly scale count 1
```

The first command builds the image and starts the server. The second makes sure only one machine
runs.

A first deploy takes roughly 5 to 15 minutes. If it sits at `pushing layer` for much longer, stop it
with Ctrl+C and run `fly deploy` again; if it sticks again, run `fly deploy --depot=false` to use
Fly's other builder.

### 7. Check that it works

1. Open `https://<app-name>.fly.dev/api/health`. It should answer without an error.
2. Open `https://<app-name>.fly.dev` in two different browsers (or one normal and one private
   window). Create a character in each and confirm each one sees the other move.
3. Open it on a phone as well. Frame rate on real phones has never been measured, so this is the
   first real reading.

The game is now public: anyone with the address can join.

### 8. Optional: use your own domain

```sh
fly certs add yourdomain.com
```

Then add the DNS records that command prints at your domain registrar. HTTPS is set up
automatically once they are in place.

## After it is live

**Updating to a newer version**

```sh
git fetch
git checkout <newer verified commit>
fly deploy
```

Database changes apply themselves when the server starts. Players are disconnected for the few
seconds of the restart and reconnect on their own.

**After a deploy.** Open tabs reconnect as before. If the deploy changed the game's own page (anything under
`client/` or `shared/`), each open tab then shows a small **"Elsewhere was updated · Reload"** pill in its top
bar; players reload when it suits them (nothing reloads by itself, and the pill waits while someone is building or
typing). A server-only change shows nothing. If the deploy changed how the game talks to the server (the protocol
version), old tabs show a full-screen "Elsewhere was updated. Reload to keep playing." card instead of
reconnecting for ever. To see which client build the server is serving: `curl https://<your-app>.fly.dev/api/health`
(`buildId`; the boot log has `[elsewhere] client build: …`).

**Forced weather is remembered.** Every time the weather is forced (a `WEATHER_FORCE` / `SEASON_FORCE` /
`SEASON_PHASE_FORCE` / `FESTIVE_FORCE` / `WEATHER_FORCE_COVER` secret at boot, or the admin weather route) the
server keeps a line saying when and what; `curl -H "Authorization: Bearer $ADMIN_TOKEN" https://<your-app>.fly.dev/api/admin/weather`
shows the last 20 under `log` (the newest 500 are kept).

**Backups.** The disk is the world. Fly takes daily snapshots of volumes; list them with
`fly volumes snapshots list <volume-id>` (find the id with `fly volumes list`). Never delete the
volume unless you mean to erase the world.

**Disk and backups.** Fly's daily volume snapshots stay as they are; on top of them you can keep your own copy
of the world on your computer.

*Reading the disk line.* Ask the server how full things are:

```sh
curl -H "Authorization: Bearer <ADMIN_TOKEN>" https://<your-app>.fly.dev/api/admin/disk
```

The `line` field reads like *"Volume 1.0 GB, 212 MB used (21 %). Database 168 MB (directory 180 MB). Largest:
world_events 1.2 M rows (oldest 2026-05-02), activity_notes 9 k, sessions 40 k. Last 7 days: 3,120 events.
Pruning: trivia off, sessions on."* The numbers behind it are in the same answer. Add `?prune=dry` to see what
the nightly tidy-up would delete now (counts only; nothing is deleted). The log (`fly logs`) also gets one
`[disk]` warning a day when the volume is fuller than `DISK_WARN_PCT` (70 %), a louder one above 85 %, and one
when the last 7 days hold more than 4,000 events (the Gazette reads at most 5,000 per issue).

*When the line passes 70 %.* Download a backup first. Then decide: `fly volumes extend <volume-id> --size <GB>`
makes the disk bigger, **costs money** and is your call; or set `PRUNE_TRIVIA_DAYS` (below) to let old minor
events go.

*Tidy-up.* Every night between 02:30 and 04:30 UTC the server deletes sessions that expired or were signed out
more than 30 days ago (`PRUNE_SESSIONS`, on; `fly secrets set PRUNE_SESSIONS=0` keeps them). Old minor events
("trivia", significance 0) are kept unless you set `fly secrets set PRUNE_TRIVIA_DAYS=90` (any whole number of
days, at least 14). Significant events, notes, gatherings, letters, reports and sanctions are never pruned. A run
works in small batches for at most a minute and continues the next night; the log gets one line per run.

*Downloading a backup (about once a week).*

```sh
curl -f -H "Authorization: Bearer <ADMIN_TOKEN>" -o elsewhere-$(date +%F).tar.gz https://<your-app>.fly.dev/api/admin/backup
```

It is a consistent copy of the whole world (gzip). Keep it somewhere private: it holds every account (password
hashes) and every letter; it does not hold `ADMIN_TOKEN` or `SESSION_SECRET` (those are secrets, not data). One
backup at a time, at most one every 10 minutes. The backup is built in the server's memory: it is refused when
the database directory is larger than `BACKUP_MAX_MB` (300 MB) or the machine's memory would not fit it; then
rely on Fly's snapshots. With a hosted database (`DATABASE_URL`) the route answers 501: use `pg_dump`.
A backup needs roughly twice the database directory's size in free memory; on the 1 GB machine the guard may
refuse it (413) when the server is already near that limit. Then retry at a quiet moment, or rely on a Fly volume
snapshot. This has not been tried on the live machine.

*Checking a backup on your computer* (from a checkout of this repository, after `npm ci`):

```sh
npm run restore-backup -- elsewhere-2026-12-04.tar.gz ./restored-world
DATA_DIR=./restored-world npm start        # after npm run build; open http://localhost:2567
```

The script refuses a folder that is not empty, unpacks the backup into `<folder>/pglite`, opens it and prints how
many pieces, profiles and events it holds.

*Restoring the world on Fly (owner procedure — **not rehearsed on Fly**; only the local steps above have been
tried).* The restored world is unpacked next to the live one and the server is pointed at it, so the live world
is never overwritten and going back is one command. Everything that happened after the backup is not in it.

1. Check the file on your computer first (above), so you know it is good.
2. Make sure the disk has room for a second copy: the disk line's "used" plus the restored directory's size
   (`du -sh ./restored-world`) must fit the volume; if not, `fly volumes extend` first (costs money).
3. Pack the checked folder: `tar -C ./restored-world -czf restored.tar.gz pglite`.
4. Copy it up: `fly ssh sftp shell`, then `put restored.tar.gz /data/restored.tar.gz`, then exit.
5. Unpack it beside the live world (the server keeps running on `/data/pglite`, untouched):
   `fly ssh console -C "sh -c 'mkdir /data/restored && tar -C /data/restored -xzf /data/restored.tar.gz && rm /data/restored.tar.gz && ls /data/restored/pglite'"`
6. Point the server at it: `fly secrets set DATA_DIR=/data/restored` (the server restarts, a few seconds'
   disconnect). Check `fly logs` for `persistence: pglite (/data/restored)` and look at the world in a browser.
7. Going back to the world as it was: `fly secrets unset DATA_DIR` (restarts on `/data/pglite`).
8. Once you are sure, free the disk: `fly ssh console -C "rm -rf /data/pglite"` **only while `DATA_DIR` points at
   `/data/restored`**. Leave `DATA_DIR=/data/restored` set from then on.

Fly's own volume snapshots (`fly volumes snapshots list <volume-id>`) remain the other way back.

**Logs and status**

```sh
fly logs
fly status
```

**If the machine runs out of memory.** The 1 GB in `fly.toml` is an estimate, not a measurement.
Raise it with `fly scale memory 2048`.

**Moderation.** With `ADMIN_TOKEN` set, the admin tools are at `/api/admin/*`; send the token as
`Authorization: Bearer <ADMIN_TOKEN>`. See "Moderation and admin" in the README.

**Becoming a moderator (moderate from inside the game).** Log in with your registered account (a guest
cannot be a moderator), open Settings → You → *Your island id* and tap Copy. Then:

```sh
fly secrets set MODERATOR_PROFILES=<your island id>   # several: comma-separated, no spaces needed
```

The server restarts (players see a few seconds' disconnect). Check the boot log (`fly logs`) for
`[mod] 1 valid moderator`; a listed id that is missing or still a guest gets a warning line and is not
active until that profile is registered (then it becomes a moderator on its next action, no restart). Rejoin:
other players' cards now have a Moderator row and Settings has a Moderation section. To stop being one,
set the list without your id. `GET /api/admin/moderators` (with `ADMIN_TOKEN`) lists the ids with their
validity and the latest moderator actions.
**Reading the phone readings.** Players may send one anonymous performance reading each (Settings →
Display → Send this reading, or the short note on phones, offered at most twice and final once answered). They are kept on the game's own disk for
90 days. Read them, with medians by device, graphics mode and browser:

```sh
curl -H "Authorization: Bearer <ADMIN_TOKEN>" "https://<your-app>.fly.dev/api/admin/perf?limit=500"
```

Wipe them all with `curl -X DELETE -H "Authorization: Bearer <ADMIN_TOKEN>" https://<your-app>.fly.dev/api/admin/perf`.
`fly secrets set PERF_READINGS_ENABLED=0` switches readings off. See "Phone readings" in the README.

**Useful switches.** Set any of these with `fly secrets set NAME=value` (the server restarts):

| Variable | Effect |
|---|---|
| `BUILD_ENABLED=0` | Switches player building off (existing pieces stay). |
| `BUILD_UPSTAIRS=0` | Switches stairs and upper storeys off. |
| `DAY_LENGTH_MINUTES=48` | Length of an in-world day in real minutes. |

The full list is in `.env.example` and the README's "Environment variables" section.

## What `fly.toml` sets

- One small machine with 1 GB of memory.
- The volume `elsewhere_data` mounted at `/data`.
- Port 2567 inside the container, HTTPS forced outside.
- Machines are never stopped automatically, so connected players are not dropped.
- A health check on `/api/health`.
- `TRUST_PROXY=1`, so per-visitor rate limits use the visitor's real address: the `Fly-Client-IP`
  header Fly's edge sets, or else the last `X-Forwarded-For` entry (the one the proxy added), never
  an address the visitor wrote themselves. Without `TRUST_PROXY` the server uses the connection's
  own address and ignores those headers; only turn it on behind a proxy that sets them, or anyone
  can choose their own address.
  Trusting `Fly-Client-IP` rests on Fly's documented behaviour (its edge sets the header itself,
  replacing any copy the visitor sends, when no other proxy sits in front of Fly); it has not been
  tested on Fly from here. Joining the world (`/matchmake`) is limited per address too: 60 at once,
  then one a second.

## Known limits

- **One machine.** Running two would split players between two separate worlds and corrupt the
  database on the shared disk.
- **Built-in database only, as tested.** A hosted Postgres or Supabase database is supported
  through `DATABASE_URL`, but it has never been tested against a real one.
- **Capacity.** A room holds 50 players; further rooms open on the same machine as needed. The
  largest test so far used 40 simulated players.

## Using a plain server instead

On any Linux server with Docker installed:

```sh
docker build -t elsewhere .
docker run -d --restart unless-stopped -p 2567:2567 \
  -e SESSION_SECRET=$(openssl rand -hex 32) -e TRUST_PROXY=1 \
  -v elsewhere-data:/data elsewhere
```

Then put a reverse proxy with HTTPS and websocket support in front of port 2567. `TRUST_PROXY=1` above
assumes that proxy is the only way in and adds the visitor's address to `X-Forwarded-For` (Caddy
does); if port 2567 is reachable directly, leave `TRUST_PROXY` unset. With Caddy, the
whole configuration is:

```
yourdomain.com {
    reverse_proxy localhost:2567
}
```
