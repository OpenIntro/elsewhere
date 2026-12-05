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
| **Which code** | Deploy a commit that has been verified. At the time of writing that is `1716c8e` (cycle 8). Newer verified commits are named in the project's updates. |
| **One machine only** | The server cannot be spread over several machines. Always run exactly one. |
| **You need** | A computer with `git` and a terminal. Docker is **not** needed on your computer: Fly builds the image. |

## Steps

### 1. Get the code

```sh
git clone https://github.com/OpenIntro/elsewhere.git
cd elsewhere
git checkout 1716c8e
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

**What players see after a deploy.** Open tabs reconnect as before; a few seconds later a small pill in the
top bar says **Elsewhere was updated · Reload** (on phones, a round reload button beside ✕). Nothing reloads by itself: the pill waits while a player has a
panel open, is typing in the chat or is building, and Reload is always their tap (✕ hides it). If the new
version can no longer talk to an old tab at all (a protocol change), that tab shows "Elsewhere was updated.
Please reload to keep playing." with a Reload button instead of trying again. Check the new build is live
with `curl https://<your-app>.fly.dev/api/health` (its `buildId` is the new page's script name).

**Backups.** The disk is the world. Fly takes daily snapshots of volumes; list them with
`fly volumes snapshots list <volume-id>` (find the id with `fly volumes list`). Never delete the
volume unless you mean to erase the world.

**How full the disk is.** The server writes one line a day to the log (and one at every start):

```
[disk] volume 12 % used (118 MB of 974 MB); database 96 MB
```

Above 70 % (`DISK_WARN_PCT`) the line is a warning; above 85 % it is an error, repeated every 6 hours. Read the
details any time (rows and oldest row per table, the tidy-up settings and its last run):

```sh
curl -H "Authorization: Bearer <ADMIN_TOKEN>" "https://<your-app>.fly.dev/api/admin/disk"
```

When the line passes 70 %, decide whether to make more room. Two free things first: old login sessions are
already tidied up every night (`PRUNE_SESSIONS`, on by default), and you can let the server forget everyday trivia
older than, say, 90 days (bells rung, returns, sits, pick-ups; never homes, pieces, letters, sanctions, reports or
anything significant):

```sh
curl -H "Authorization: Bearer <ADMIN_TOKEN>" "https://<your-app>.fly.dev/api/admin/disk?dryRun=1"   # what it would delete
fly secrets set PRUNE_TRIVIA_DAYS=90                                                                # then it runs at 04:00 UTC
```

Deleting cannot be undone except from a backup, so take one first. The paid step is a bigger disk:
`fly volumes extend <volume-id> --size 2` (find the id with `fly volumes list`; this costs money every month,
and a volume can grow but never shrink).

**Download a copy of the world, about once a week.** Fly's daily snapshots stay as they are; this is a copy on
your own computer:

```sh
curl -fOJ -H "Authorization: Bearer <ADMIN_TOKEN>" "https://<your-app>.fly.dev/api/admin/backup"
```

It saves `elsewhere-<date>-<time>.tar.gz` (UTC). **Keep this file private:** it holds every player's data,
including password hashes, letters, reports, sanctions and hashed login sessions (no server secrets: `SESSION_SECRET` and `ADMIN_TOKEN`
are not in it). The game keeps running while it is made; database writes wait a few seconds. One copy per 10
minutes (a failed one does not count; a download must finish within 5 minutes); if it answers "not enough free memory right now", try when fewer people are on.

**Restoring a copy.** On your own computer, to look at it or check it:

```sh
mkdir -p restored/pglite
tar -xzf elsewhere-YYYYMMDD-HHMM.tar.gz -C restored/pglite
DATA_DIR=$PWD/restored SESSION_SECRET=<the same secret, or players must sign in again> npm start
```

(The same file also opens with PGlite's own `loadDataDir`.) To put it back on Fly, which replaces the live
world: stop the app (`fly scale count 0`), make a fresh volume or empty `/data/pglite` on the old one (e.g. a
temporary machine with the volume attached and `fly ssh console`), copy the file there (`fly ssh sftp shell`,
`put`), unpack it with `tar -xzf <file> -C /data/pglite`, then `fly scale count 1`. These Fly steps have not
been tried from here; the unpack-and-start part has. `npm run check:restore`
runs this whole round trip locally (a seeded world with about 200 MB of history; pieces, a home, a letter and
every table compared on a second server).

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

**Rain on phones.** Spring showers are on (`RAIN_ENABLED`, default on). Phones draw **no falling rain
streaks** unless you ask for them; they still show rain by the wet ground, the grey sky and the weather chip.

```sh
fly secrets set RAIN_PHONE_PARTICLES=1    # phones draw rain streaks too (at most 600)
fly secrets set RAIN_PHONE_PARTICLES=0    # back to none on phones (the default; or: fly secrets unset RAIN_PHONE_PARTICLES)
fly secrets set WEATHER_PHONE_PARTICLES=0 # no falling snow or rain on phones at all (beats the line above)
fly secrets set RAIN_ENABLED=0            # no rain anywhere: rain fronts become overcast
```

The phone readings show which one a reading was taken under (`precip`: none, snow or rain).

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
