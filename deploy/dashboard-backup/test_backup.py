"""The nightly database copy, against disposable SQLite databases in a temporary folder."""
import os
from pathlib import Path
import sqlite3
import stat
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import backup as b

NOW = 1_797_761_820.0  # 2026-12-20 10:17:00 UTC
STAMP = '20261220T101700Z'


def live_database(folder: Path) -> tuple[Path, sqlite3.Connection]:
    """A WAL database like the dashboard's, with rows still only in the write-ahead log, and its writer left open."""
    path = folder / 'crypto-intelligence.db'
    writer = sqlite3.connect(path)
    writer.execute('PRAGMA journal_mode=WAL')
    writer.execute('PRAGMA wal_autocheckpoint=0')
    writer.execute('CREATE TABLE sources (id TEXT PRIMARY KEY)')
    writer.execute('CREATE TABLE events (id TEXT PRIMARY KEY)')
    writer.commit()
    writer.executemany('INSERT INTO sources VALUES (?)', [('a',), ('b',), ('c',)])
    writer.executemany('INSERT INTO events VALUES (?)', [('x',), ('y',)])
    writer.commit()
    return path, writer


class NightlyCopy(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.dir = Path(self.temp.name)
        (self.dir / 'data').mkdir()
        self.root = self.dir / 'backups' / 'nightly'
        self.live, self.writer = live_database(self.dir / 'data')

    def tearDown(self):
        self.writer.close()
        self.temp.cleanup()

    def test_copies_the_live_database_with_its_unsaved_log_into_one_checked_file(self):
        self.assertTrue((self.dir / 'data' / 'crypto-intelligence.db-wal').stat().st_size > 0)
        result = b.run(self.live, self.root, 14, NOW)
        copy = self.root / STAMP / 'crypto-intelligence.db'
        self.assertEqual(result, {'status': 'ok', 'time': STAMP, 'copy': str(copy), 'bytes': copy.stat().st_size,
                                  'check': 'ok', 'sources': 3, 'events': 2, 'kept': 1, 'removed': []})
        self.assertEqual(stat.S_IMODE(copy.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE((self.root / STAMP).stat().st_mode), 0o700)
        reader = sqlite3.connect(copy)
        try:
            self.assertEqual(reader.execute('PRAGMA journal_mode').fetchone()[0], 'delete')
            self.assertEqual(reader.execute('SELECT count(*) FROM sources').fetchone()[0], 3)
        finally:
            reader.close()
        self.assertFalse((self.root / STAMP / 'crypto-intelligence.db-wal').exists())
        # The dashboard keeps writing as before.
        self.writer.execute("INSERT INTO sources VALUES ('d')")
        self.writer.commit()
        self.assertEqual(self.writer.execute('SELECT count(*) FROM sources').fetchone()[0], 4)

    def test_keeps_the_newest_copies_and_touches_nothing_else(self):
        self.root.mkdir(parents=True)
        older = [f'202612{day:02d}T101700Z' for day in range(1, 16)]
        for name in older:
            (self.root / name).mkdir()
            (self.root / name / 'crypto-intelligence.db').write_bytes(b'old copy')
        (self.root / 'pre-20260804T065421Z').mkdir()
        (self.root / 'notes.txt').write_text('keep me')
        elsewhere = self.dir / 'elsewhere'
        elsewhere.mkdir()
        (elsewhere / 'precious').write_text('keep me')
        (self.root / '20250101T000000Z').symlink_to(elsewhere, target_is_directory=True)
        result = b.run(self.live, self.root, 3, NOW)
        self.assertEqual(result['kept'], 3)
        self.assertEqual(sorted(result['removed']), sorted(older[:-2]))
        left = sorted(entry.name for entry in self.root.iterdir())
        self.assertEqual(left, ['20250101T000000Z', older[-2], older[-1], STAMP, 'notes.txt', 'pre-20260804T065421Z'])
        self.assertEqual((elsewhere / 'precious').read_text(), 'keep me')

    def test_clears_what_an_interrupted_run_left_behind(self):
        leftover = self.root / '.20261219T101700Z.partial'
        leftover.mkdir(parents=True)
        (leftover / 'crypto-intelligence.db').write_bytes(b'half a copy')
        result = b.run(self.live, self.root, 14, NOW)
        self.assertEqual(result['removed'], ['.20261219T101700Z.partial'])
        self.assertFalse(leftover.exists())

    def test_a_copy_that_fails_its_check_is_not_kept(self):
        with patch.object(b, 'quick_check', return_value='row 5 missing from index'):
            with self.assertRaisesRegex(b.BackupError, 'failed its check'):
                b.run(self.live, self.root, 14, NOW)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_refuses_without_room_or_without_a_database(self):
        with patch.object(b.shutil, 'disk_usage', return_value=SimpleNamespace(total=10, used=9, free=1)):
            with self.assertRaisesRegex(b.BackupError, 'nothing was copied'):
                b.run(self.live, self.root, 14, NOW)
        self.assertEqual(list(self.root.iterdir()), [])
        with self.assertRaisesRegex(b.BackupError, 'No database'):
            b.run(self.dir / 'data' / 'missing.db', self.root, 14, NOW)
        with self.assertRaisesRegex(b.BackupError, 'at least one'):
            b.run(self.live, self.root, 0, NOW)


@unittest.skipUnless(hasattr(os, 'geteuid') and os.geteuid() == 0, 'needs root, as on the server')
class RunsAsRoot(unittest.TestCase):
    def test_leaves_no_root_owned_file_beside_the_database_and_keeps_the_copies_root_only(self):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            os.chmod(folder, 0o700)  # like a root-only folder above the data, which the dashboard's user cannot enter
            data = folder / 'data'
            data.mkdir()
            live, writer = live_database(data)
            writer.close()  # the dashboard is not running: no -wal or -shm file yet
            for path in (data, live):
                os.chown(path, 1001, 1001)
            # What the first version left behind: the folder handed to the dashboard's user, and a half copy.
            root = folder / 'backups' / 'nightly'
            leftover = root / '.20261219T231000Z.partial'
            leftover.mkdir(parents=True)
            for path in (root, leftover):
                os.chown(path, 1001, 1001)
            result = b.run(live, root, 14, NOW)
            self.assertEqual((result['check'], result['sources'], result['removed']), ('ok', 3, ['.20261219T231000Z.partial']))
            self.assertEqual({path.name: path.stat().st_uid for path in data.iterdir()},
                             {'crypto-intelligence.db': 1001, 'crypto-intelligence.db-wal': 1001, 'crypto-intelligence.db-shm': 1001})
            self.assertEqual((root.stat().st_uid, stat.S_IMODE(root.stat().st_mode)), (0, 0o700))
            self.assertEqual(Path(result['copy']).stat().st_uid, 0)


if __name__ == '__main__':
    unittest.main()
