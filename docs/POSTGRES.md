# v2 database: Postgres on AG2

v2 (mahasandesh2.antrixum.com, branch `v2`) keeps its data in its own Postgres, the
`mahasandesh2-postgres` container. It does not use Supabase. v1 (`main`) still does.

| What | Where |
|---|---|
| Container | `mahasandesh2-postgres` (`postgres:18-alpine`) on **AG2** (165.232.187.167), defined in `antrixum/central-deployment-hub` `app-group-2/docker-compose.yml`. Not published: only the v2 api, worker and knowledge containers reach it, on AG2's `service-net` |
| Data | `/mnt/volume_blr1_01/mahasandesh2-postgres-data` on AG2: the DigitalOcean Volume `volume-blr1-01`, shared with AG2's other apps (each has its own folder), not the droplet's own disk. Postgres 18 keeps the files in `18/docker` under it |
| Password | `/root/mahasandesh2-postgres.env` (template `deploy/env/mahasandesh-postgres.env.example`) |
| Connection | `DATABASE_URL` in `/root/mahasandesh2-{api,worker,knowledge}.env`, host `mahasandesh2-postgres` |
| Tables | `db/migrations/*.sql`. The API applies new files in name order when it starts and records them in `schema_migrations`; never edit a file that has been deployed, add the next number |

## Why a volume

A DigitalOcean Volume is a separate disk. Deleting (or rebuilding) the droplet does not
delete it: attach it to the new droplet, mount it at the same path, and Postgres starts
with all its data. The droplet's own disk (`/var/lib/docker/volumes/...`) goes with the
droplet.

AG2 mounts the volume at boot with the systemd unit
`/etc/systemd/system/mnt-volume_blr1_01.mount` (`nofail`, so the droplet still boots
without it). The compose file mounts the data with `create_host_path: false`: if the
volume is not mounted, `/mnt/volume_blr1_01/mahasandesh2-postgres-data` does not exist
and the container refuses to start, instead of quietly creating an empty database on the
droplet's disk.

## One-time setup on AG2 (done 21 Dec 2026)

1. `mkdir -m 755 /mnt/volume_blr1_01/mahasandesh2-postgres-data` (755 like AG2's own `postgres-data`: the
   container switches to the `postgres` user, which must be able to enter it)
2. `/root/mahasandesh2-postgres.env` from the template, with a new password
   (`openssl rand -hex 24`), `chmod 600`. Put the same password in `DATABASE_URL` in the
   api, worker and knowledge env files, and set `USER_SESSION_SECRET` in the api one.
   Copy the env files next to the compose file in `/opt/deployment/app-group-2`.
3. With the hub's compose file in `/opt/deployment/app-group-2`, start only this:
   `docker compose up -d --no-deps mahasandesh2-postgres`, wait for it to be healthy, then
   `docker compose up -d --no-deps mahasandesh2-api mahasandesh2-worker mahasandesh2-knowledge`.
   Never run the hub's "Deploy App Group 2" for this: it restarts every app on AG2.
4. Check: `docker logs mahasandesh2-api | grep -i migration` shows the files applied, and
   the admin System health page shows the database as working.

## Moving to a new droplet

The volume holds AG2's other apps' data too, so this moves them all. Stop their
containers (or shut the droplet down), detach the volume in DigitalOcean, attach it to
the new droplet, mount it at `/mnt/volume_blr1_01` (copy the systemd mount unit), copy
the `/root/*.env` files, then start the stacks there.

## Backups

The volume survives the droplet, but not its own deletion or a mistake inside the
database. Take DigitalOcean snapshots of the volume (Volumes → More → Take snapshot), and
a logical dump before risky changes (kept off the volume, on the droplet's disk):

```sh
mkdir -p /root/backups && docker exec mahasandesh2-postgres pg_dump -U mahasandesh -Fc mahasandesh > /root/backups/mahasandesh2-$(date +%F).dump
```

Restore into an empty database with `pg_restore -U mahasandesh -d mahasandesh --clean`.
Scheduled backups are not set up yet: task C.29 in `docs/tasks.md`.

## Looking at the data

```sh
docker exec -it mahasandesh2-postgres psql -U mahasandesh mahasandesh
```
