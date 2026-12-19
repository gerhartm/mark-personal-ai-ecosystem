#!/usr/bin/env python3
"""Nightly copy of the Intel Desk database, kept on this server.

Takes a consistent copy of the live SQLite database with SQLite's own backup
API (the release helper's method; the host has no sqlite3 command), switches
the copy to a single self-contained file, checks it, and keeps the newest
KEEP copies. It opens the live database read-only, runs as the database's
owner so SQLite never leaves files the dashboard cannot open, and deletes
nothing outside its own nightly/ folder.
"""
import json
import os
import re
import shutil
import sqlite3
import sys
import time
from pathlib import Path

LIVE = Path('/srv/mark-v2/crypto-dashboard/data/crypto-intelligence.db')
ROOT = Path('/srv/mark-v2/crypto-dashboard/backups/nightly')
KEEP = 14
NAME = re.compile(r'\d{8}T\d{6}Z')
PARTIAL = re.compile(r'\.\d{8}T\d{6}Z\.partial')
FILE = 'crypto-intelligence.db'


class BackupError(RuntimeError):
    pass


def database_bytes(live: Path) -> int:
    """The database and its write-ahead log, which the copy folds in."""
    return sum(path.stat().st_size for path in (live, live.with_name(f'{live.name}-wal')) if path.exists())


def ours(entry: Path, pattern: re.Pattern) -> bool:
    return entry.is_dir() and not entry.is_symlink() and bool(pattern.fullmatch(entry.name))


def drop_to_owner(live: Path, root: Path) -> None:
    """From here on, run as the database's owner (the dashboard's user), not root."""
    info = live.stat()
    if os.geteuid() != 0 or info.st_uid == 0:
        return
    os.chown(root, info.st_uid, info.st_gid)
    for entry in root.iterdir():
        if ours(entry, NAME) or ours(entry, PARTIAL):
            for folder, _, files in os.walk(entry):
                os.chown(folder, info.st_uid, info.st_gid)
                for name in files:
                    os.chown(os.path.join(folder, name), info.st_uid, info.st_gid)
    os.setgroups([])
    os.setgid(info.st_gid)
    os.setuid(info.st_uid)


def clear_partials(root: Path) -> list[str]:
    """Removes what an interrupted run left behind."""
    removed = []
    for entry in root.iterdir():
        if ours(entry, PARTIAL):
            shutil.rmtree(entry)
            removed.append(entry.name)
    return removed


def quick_check(connection: sqlite3.Connection) -> str:
    return '; '.join(row[0] for row in connection.execute('PRAGMA quick_check'))


def counts(connection: sqlite3.Connection) -> dict:
    tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    return {table: connection.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0] for table in ('sources', 'events') if table in tables}


def copy(live: Path, root: Path, stamp: str) -> dict:
    partial = root / f'.{stamp}.partial'
    partial.mkdir(mode=0o700)
    target = partial / FILE
    source = sqlite3.connect(f'file:{live}?mode=ro', uri=True)
    try:
        destination = sqlite3.connect(target)
        try:
            source.backup(destination)
            destination.execute('PRAGMA journal_mode=DELETE')
            check = quick_check(destination)
            totals = counts(destination) if check == 'ok' else {}
        finally:
            destination.close()
    finally:
        source.close()
    if check != 'ok':
        shutil.rmtree(partial)
        raise BackupError(f'The copy failed its check, so it was not kept: {check[:300]}')
    os.chmod(target, 0o600)
    final = root / stamp
    partial.rename(final)
    return {'copy': str(final / FILE), 'bytes': (final / FILE).stat().st_size, 'check': check, **totals}


def prune(root: Path, keep: int) -> tuple[list[str], int]:
    """Deletes this job's copies beyond the newest `keep`, and nothing else."""
    copies = sorted((entry for entry in root.iterdir() if ours(entry, NAME)), key=lambda entry: entry.name, reverse=True)
    for entry in copies[keep:]:
        shutil.rmtree(entry)
    return [entry.name for entry in copies[keep:]], min(len(copies), keep)


def run(live: Path = LIVE, root: Path = ROOT, keep: int = KEEP, now: float | None = None) -> dict:
    if keep < 1:
        raise BackupError('Keep at least one copy.')
    if not live.is_file():
        raise BackupError(f'No database at {live}; nothing was copied.')
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    needed, free = 3 * database_bytes(live), shutil.disk_usage(root).free
    if free < needed:
        raise BackupError(f'Only {free} bytes are free for the copies and {needed} are needed; nothing was copied.')
    drop_to_owner(live, root)
    leftovers = clear_partials(root)
    stamp = time.strftime('%Y%m%dT%H%M%SZ', time.gmtime(now))
    if (root / stamp).exists():
        raise BackupError(f'A copy named {stamp} already exists; nothing was copied.')
    result = copy(live, root, stamp)
    removed, kept = prune(root, keep)
    return {'status': 'ok', 'time': stamp, **result, 'kept': kept, 'removed': leftovers + removed}


def main() -> None:
    try:
        print(json.dumps(run()))
    except Exception as error:  # the journal gets one line, and systemd marks the run failed
        print(json.dumps({'status': 'failed', 'error': str(error)}), file=sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    main()
