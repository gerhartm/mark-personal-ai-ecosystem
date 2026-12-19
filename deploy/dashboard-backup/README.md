# Nightly copy of the Intel Desk database

Installed on the server on 19 December 2026 at 23:14 UTC, at Mark's request, after a check showed that the dashboard's database was copied only before releases and by hand, with nothing on a schedule. Mark chose to keep the copies on the server for now; there is no off-server copy, so losing the server would lose the copies too.

Every night at 10:17 UTC (2:17 a.m. in California) a systemd timer copies the live database, `/srv/mark-v2/crypto-dashboard/data/crypto-intelligence.db`, into `/srv/mark-v2/crypto-dashboard/backups/nightly/<UTC time>/crypto-intelligence.db` and keeps the newest 14 copies. At about 80 MB each, two weeks take a little over 1 GB of the server's 500 GB disk. A run missed while the server was off happens at the next start.

## What a run does

1. Refuses to start unless three times the database's size (with its write-ahead log) is free next to the copies.
2. Runs as root, like the release helper's own copy. If the dashboard is not running and SQLite has to create the database's `-wal` or `-shm` file, SQLite gives it the database file's owner (the dashboard's user), so the dashboard can always open it. The `nightly/` folder and its copies belong to root alone.
3. Removes what an interrupted run left behind (`.<time>.partial` folders), then copies the live database read-only with SQLite's own backup API, the method the release helper and the runbook already use. The host has no `sqlite3` command, and the copy includes changes still in the write-ahead log.
4. Turns the copy into one self-contained file (`journal_mode=DELETE`), runs `PRAGMA quick_check` and counts sources and events. A copy that fails the check is deleted, and the run fails.
5. Renames the finished copy into place (folder `0700`, file `0600`) and deletes this job's copies beyond the newest 14.

It never writes to the live database and never deletes anything in the backups folder except its own timestamped `nightly/` folders: the release helper's copies in `/root/mark-v2-upgrades/`, the pre-release and hand-made copies in `backups/`, and anything else there are left alone. Each run writes one JSON line to the journal; a failure exits non-zero, so systemd shows the run as failed.

The service runs with a read-only system except the data and backups folders, no network, no home folders, and limits on memory and tasks. Write access to the data folder is needed because SQLite shares the live database's `-shm` file with the dashboard while it reads a consistent copy; the database itself is opened read-only.

## Files

| In this folder | Installed as |
|---|---|
| `backup.py` | `/usr/local/lib/mark-dashboard-backup/backup.py` |
| `mark-dashboard-backup.service` | `/etc/systemd/system/mark-dashboard-backup.service` |
| `mark-dashboard-backup.timer` | `/etc/systemd/system/mark-dashboard-backup.timer` |

SHA-256 of the reviewed files:

```text
24b9f62e8fcd80d1efd94d258e5d80d331d4009038a00f649816a0e6aff28291  backup.py
4f9c23c4fcb13bf6581fb15d155c82e4f286e18e4a3b7ebcffa648aee158df17  mark-dashboard-backup.service
980dbd759e8d17ee101d3c8ca2f936910b5033bb07414cb4075fb7979ac00937  mark-dashboard-backup.timer
```

## Install

As root on the server, with the commit that holds the reviewed files:

```sh
c=<full commit ID>
src=https://raw.githubusercontent.com/gerhartm/mark-personal-ai-ecosystem/$c/deploy/dashboard-backup
tmp=$(mktemp -d)
for f in backup.py mark-dashboard-backup.service mark-dashboard-backup.timer; do curl -fsSL "$src/$f" -o "$tmp/$f" || break; done
(cd "$tmp" && sha256sum -c <<'EOF'
24b9f62e8fcd80d1efd94d258e5d80d331d4009038a00f649816a0e6aff28291  backup.py
4f9c23c4fcb13bf6581fb15d155c82e4f286e18e4a3b7ebcffa648aee158df17  mark-dashboard-backup.service
980dbd759e8d17ee101d3c8ca2f936910b5033bb07414cb4075fb7979ac00937  mark-dashboard-backup.timer
EOF
) && install -d -m 0755 /usr/local/lib/mark-dashboard-backup \
  && install -m 0644 "$tmp/backup.py" /usr/local/lib/mark-dashboard-backup/backup.py \
  && install -m 0644 "$tmp/mark-dashboard-backup.service" "$tmp/mark-dashboard-backup.timer" /etc/systemd/system/ \
  && systemctl daemon-reload \
  && systemctl start mark-dashboard-backup.service \
  && journalctl -u mark-dashboard-backup.service -n 1 --no-pager -o cat \
  && systemctl enable --now mark-dashboard-backup.timer \
  && systemctl list-timers mark-dashboard-backup.timer --no-pager
```

The first `systemctl start` takes a copy straight away; the journal line should show `"status": "ok"`, `"check": "ok"` and the source and event counts.

## Operations

```sh
systemctl list-timers mark-dashboard-backup.timer --no-pager
journalctl -u mark-dashboard-backup.service --since "-3 days" --no-pager -o cat
ls -l /srv/mark-v2/crypto-dashboard/backups/nightly/
systemctl start mark-dashboard-backup.service      # an extra copy now
systemctl disable --now mark-dashboard-backup.timer  # stop the nightly copies; existing copies stay
```

To remove the job entirely: disable the timer as above, then delete the two unit files and `/usr/local/lib/mark-dashboard-backup/`, and run `systemctl daemon-reload`. The copies in `backups/nightly/` stay until deleted by hand.

## Restore a copy

Only when a data rollback is explicitly required: it replaces everything added since the copy was taken. A code restore does not restore a database, and a database restore does not change the code. Choose the copy, then:

```sh
copy=/srv/mark-v2/crypto-dashboard/backups/nightly/<UTC time>/crypto-intelligence.db
data=/srv/mark-v2/crypto-dashboard/data
aside=/root/mark-v2-upgrades/pre-restore-$(date -u +%Y%m%dT%H%M%SZ)
docker stop crypto-dashboard
install -d -m 0700 "$aside" && mv "$data"/crypto-intelligence.db* "$aside"/
cp "$copy" "$data/crypto-intelligence.db"
chown --reference="$aside/crypto-intelligence.db" "$data/crypto-intelligence.db"
chmod --reference="$aside/crypto-intelligence.db" "$data/crypto-intelligence.db"
docker start crypto-dashboard
```

The database that was replaced, with its write-ahead log, stays in the `pre-restore-…` folder. Check the dashboard's health and Control center afterwards.

## Verification

- `python3 -m unittest -v test_backup.py` from this folder: six tests on disposable databases, passing on Python 3.11 and 3.13. They cover a copy of a write-ahead-log database whose rows were not yet checkpointed (all rows present, one self-contained file, modes `0600` and `0700`, the writer unaffected), keeping the newest copies while leaving other folders, files and a look-alike symbolic link alone, clearing an interrupted run, refusing a copy that fails its check, refusing without disk room or a database, and, run as root with the dashboard stopped under a root-only folder, a copy that leaves the new `-wal` and `-shm` files with the database's owner (UID 1001 in the test), takes back a `nightly/` folder handed to that user, and clears its half copy.
- `systemd-analyze verify` accepts both units; the timer's next run normalizes to `*-*-* 10:17:00 UTC`.

On the server, 19 December 2026 (live):

- First install, commit `d89c2b3`: that version switched from root to the database's owner (UID 1001) before reading. Its run stopped with `Permission denied` on the `nightly/` folder, because `/srv/mark-v2/crypto-dashboard` is root-only (mode `700`), so the dashboard's user cannot enter it from the host. Nothing was copied, the timer was not enabled, and the site stayed healthy.
- Second install, commit `b39a53a` (runs as root): the three files matched their SHA-256. The first copy, `nightly/20261219T231419Z/crypto-intelligence.db`, is 86,536,192 bytes, passed `quick_check` and holds 324 sources and 4,528 events. The folders are `root:root 700` and the copy `root:root 600`; the live database and its `-wal` and `-shm` files stayed `1001:1001 600`. The site's health check and Saved work answered normally before and after. The timer is enabled; its first scheduled run is Sunday 20 December at 10:17 UTC.
- The same session removed the empty folder `backups/pre-reextract-switch-20261216T233802Z`, left by the failed `sqlite3` attempt on 16 December.
