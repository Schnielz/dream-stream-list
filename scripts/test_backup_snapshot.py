import os
import pathlib
import re
import select
import signal
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock
from scripts import backup_snapshot

SCRIPT = pathlib.Path(__file__).with_name('backup_snapshot.py')
STORAGE = SCRIPT.parent.parent / 'apps/api/src/storage/index.ts'


def app_schema(db, version=2):
    source = STORAGE.read_text()
    for name in ('One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen')[:version]:
        sql = re.search(r'const migration' + name + r':.*?database.exec\(`(.*?)`\);', source, re.S).group(1)
        db.executescript(sql)
    db.execute('UPDATE schema_meta SET schema_version = ?', (version,))
    db.commit()



WRAPPER = SCRIPT.with_name('backup-to-nas.sh')


class BackupToNasTest(unittest.TestCase):
    """Run the host wrapper with stubbed host tools against a real-schema database."""

    def run_wrapper(self, mounted=True, keep='7'):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = pathlib.Path(tmp.name)
        volume, bin_dir, nas = root / 'volume', root / 'bin', root / 'nas'
        for directory in (volume, bin_dir, nas):
            directory.mkdir()
        with closing(sqlite3.connect(volume / 'dream-stream.sqlite')) as db:
            app_schema(db, version=3)
            db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
            db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
            db.commit()
        (bin_dir / 'docker').write_text('#!/bin/sh\necho "' + str(volume) + '"\n')
        (bin_dir / 'mountpoint').write_text('#!/bin/sh\nexit ' + ('0' if mounted else '1') + '\n')
        for stub in bin_dir.iterdir():
            stub.chmod(0o755)
        target = nas / 'dream-stream'
        target.mkdir()
        old = target / 'dream-stream-20200101T000000Z.sqlite'
        edge = target / 'dream-stream-20200102T000000Z.sqlite'
        recent = target / 'dream-stream-20200103T000000Z.sqlite'
        edge.write_text('older than 7 days')
        recent.write_text('younger than 7 days')
        os.utime(edge, (time.time() - 7.5 * 86400,) * 2)
        os.utime(recent, (time.time() - 6.5 * 86400,) * 2)
        unrelated = target / 'notes.sqlite'
        old.write_text('old')
        unrelated.write_text('keep')
        long_ago = time.time() - 30 * 86400
        for path in (old, unrelated):
            os.utime(path, (long_ago, long_ago))
        env = {'PATH': str(bin_dir) + ':/usr/bin:/bin', 'DREAM_STREAM_SQLITE_VOLUME': 'v', 'BACKUP_ROOT': str(nas), 'KEEP_DAYS': keep}
        result = subprocess.run(['bash', str(WRAPPER)], env=env, capture_output=True, text=True)
        return result, target, old, unrelated

    def test_writes_verified_snapshot_and_prunes_only_old_named_backups(self):
        result, target, old, unrelated = self.run_wrapper()
        self.assertEqual(result.returncode, 0, result.stderr)
        fresh = [p for p in target.glob('dream-stream-*.sqlite') if not p.name.startswith('dream-stream-2020')]
        self.assertEqual(len(fresh), 1)
        with closing(sqlite3.connect(fresh[0])) as copy:
            self.assertEqual(copy.execute('SELECT name FROM streams').fetchone(), ('Films',))
        self.assertFalse(old.exists())
        self.assertFalse(target.joinpath('dream-stream-20200102T000000Z.sqlite').exists())
        self.assertTrue(target.joinpath('dream-stream-20200103T000000Z.sqlite').exists())
        self.assertTrue(unrelated.exists())

    def test_refuses_unmounted_nas_and_bad_retention(self):
        result, target, old, _ = self.run_wrapper(mounted=False)
        self.assertEqual(result.returncode, 3)
        self.assertTrue(old.exists())
        self.assertTrue(old.exists())
        result, *_ = self.run_wrapper(keep='0')
        self.assertEqual(result.returncode, 2)


class BackupSnapshotTest(unittest.TestCase):
    def test_snapshot_accepts_real_version_three_name_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=3)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT name FROM streams').fetchone(), ('Films',))

    def test_snapshot_accepts_real_version_four_agent_token_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=4)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.execute("INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at) "
                           "VALUES ('tok_a', 'owner', 'Agent', 'fixture-hash', '[\"read\"]', 1, 1, '2026-01-01')")
                db.execute("INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, result_json) "
                           "VALUES ('owner', 'stream', 'tok_a', 'tok_a', 'op', '{}')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (4,))
                self.assertEqual(copy.execute('SELECT actor_key FROM online_results').fetchone(), ('tok_a',))

    def test_snapshot_accepts_real_version_five_entry_price_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=5)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.execute("INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, price_amount_minor, price_currency) "
                           "VALUES ('entry', 'stream', 'item', '2026-01-01', 'owner', 'Milch', 0, 199, 'EUR')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (5,))
                self.assertEqual(copy.execute('SELECT price_amount_minor, price_currency FROM entries').fetchone(), (199, 'EUR'))

    def test_snapshot_accepts_real_version_six_sharing_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=6)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO users VALUES ('ben', 'Ben', 'ben', 'fixture', 1, NULL, '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.execute("INSERT INTO stream_members VALUES ('stream', 'owner', 'owner', '2026-01-01')")
                db.execute("INSERT INTO stream_members VALUES ('stream', 'ben', 'editor', '2026-01-02')")
                db.execute("INSERT INTO stream_invitations (id, stream_id, inviter_user_id, token_hash, status, created_at, expires_at, redeemed_by_user_id, decided_at) "
                           "VALUES ('inv_a', 'stream', 'owner', 'fixture-hash', 'accepted', '2026-01-01', '2026-01-15', 'ben', '2026-01-02')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (6,))
                self.assertEqual(copy.execute('SELECT status, redeemed_by_user_id FROM stream_invitations').fetchone(), ('accepted', 'ben'))
                self.assertEqual(copy.execute("SELECT role FROM stream_members WHERE user_id = 'ben'").fetchone(), ('editor',))

    def test_snapshot_accepts_real_version_seven_entry_due_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=7)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.execute("INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, due_date) "
                           "VALUES ('day', 'stream', 'item', '2026-01-01', 'owner', 'Milch', 0, '2026-11-17')")
                db.execute("INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, due_at, due_tz) "
                           "VALUES ('timed', 'stream', 'item', '2026-01-01', 'owner', 'Arzt', 0, '2026-11-17T13:30:00Z', 'Europe/Berlin')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (7,))
                self.assertEqual(copy.execute('SELECT id, due_date, due_at, due_tz FROM entries ORDER BY id').fetchall(),
                                 [('day', '2026-11-17', None, None), ('timed', None, '2026-11-17T13:30:00Z', 'Europe/Berlin')])

    def test_snapshot_accepts_real_version_eight_entry_images_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=8)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Fotos')")
                db.execute("INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed) "
                           "VALUES ('entry', 'stream', 'item', '2026-01-01', 'owner', 'Bild vom 19.11.2026', 0)")
                db.execute("INSERT INTO entry_images (id, stream_id, state, entry_id, uploader_user_id, position, width, height, "
                           "full_bytes, thumb_bytes, source_sha256, created_at, attached_at) VALUES ('image', 'stream', 'attached', "
                           "'entry', 'owner', 0, 2048, 1536, 250000, 25000, ?, '2026-11-19', '2026-11-19')", ('a' * 64,))
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (8,))
                # Only metadata is backed up; the bytes stay in MinIO (ADR-31 §1).
                self.assertEqual(copy.execute('SELECT id, state, entry_id, position FROM entry_images').fetchall(),
                                 [('image', 'attached', 'entry', 0)])

    def test_snapshot_accepts_real_version_nine_entry_reminders_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=9)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.execute("INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, due_date, "
                           "remind_value, remind_unit, remind_tz, due_remind_changed_at) "
                           "VALUES ('day', 'stream', 'item', '2026-01-01', 'owner', 'Milch', 0, '2026-11-17', 1, 'days', 'Europe/Berlin', '2026-11-01')")
                db.execute("INSERT INTO personal_reminders VALUES ('owner', 'day', 'stream', 2, 'hours', 'UTC', '2026-11-01')")
                db.execute("INSERT INTO push_vapid_keys VALUES (1, ?, ?, '2026-11-01')", ('B' * 87, 'd' * 43))
                # Schema 9 follows ADR-31's schema 8: image metadata stays valid.
                db.execute("INSERT INTO entry_images (id, stream_id, state, entry_id, uploader_user_id, position, width, height, "
                           "full_bytes, thumb_bytes, source_sha256, created_at, attached_at) VALUES ('image', 'stream', 'attached', "
                           "'day', 'owner', 0, 2048, 1536, 250000, 25000, ?, '2026-11-19', '2026-11-19')", ('a' * 64,))
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (9,))
                self.assertEqual(copy.execute('SELECT id, remind_value, remind_unit, remind_tz FROM entries').fetchall(),
                                 [('day', 1, 'days', 'Europe/Berlin')])
                self.assertEqual(copy.execute('SELECT before_value, before_unit, zone FROM personal_reminders').fetchall(),
                                 [(2, 'hours', 'UTC')])
                self.assertEqual(copy.execute('SELECT COUNT(*) FROM push_vapid_keys').fetchone(), (1,))
                self.assertEqual(copy.execute('SELECT id, entry_id FROM entry_images').fetchall(), [('image', 'day')])

    def test_snapshot_accepts_real_version_ten_item_transfers_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=10)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.execute("INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed) "
                           "VALUES ('item', 'stream', 'item', '2026-01-01', 'owner', 'Milch', 0)")
                db.execute("INSERT INTO entry_images (id, stream_id, state, entry_id, uploader_user_id, position, width, height, "
                           "full_bytes, thumb_bytes, source_sha256, created_at, attached_at) VALUES ('image', 'stream', 'attached', "
                           "'item', 'owner', 0, 2048, 1536, 250000, 25000, ?, '2026-11-19', '2026-11-19')", ('a' * 64,))
                # Schema 10 (#273): the transfer journal with one open plan.
                db.execute("INSERT INTO item_transfers (user_id, source_stream_id, actor_key, operation_id, request_digest, state, "
                           "writer_epoch, prepare_token, plan_json, created_at, expires_at) VALUES ('owner', 'stream', '', 'op', ?, "
                           "'prepared', 'epoch', 'token-token-token-1', '{}', '2026-11-21T10:00', '2026-11-21T10:15')", ('d' * 64,))
                db.execute("INSERT INTO item_transfer_images VALUES ('copy', 'owner', 'stream', '', 'op', 'stream', 'new-item', "
                           "'image', 0, 275000, 'reserved', '2026-11-21T10:00')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (10,))
                self.assertEqual(copy.execute('SELECT operation_id, state FROM item_transfers').fetchall(), [('op', 'prepared')])
                self.assertEqual(copy.execute('SELECT image_id, state FROM item_transfer_images').fetchall(), [('copy', 'reserved')])

    def test_snapshot_accepts_real_version_eleven_stream_folders_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=11)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.execute("INSERT INTO stream_members (stream_id, user_id, role, created_at) VALUES ('stream', 'owner', 'owner', '2026-01-01')")
                # Schema 11 (ADR-36): one folder with the stream assigned to it.
                db.execute("INSERT INTO folder_state (user_id, revision) VALUES ('owner', 1)")
                db.execute("INSERT INTO folders (id, user_id, name, created_at) VALUES ('folder-1', 'owner', 'Filme', '2026-12-06')")
                db.execute("INSERT INTO folder_assignments (user_id, stream_id, folder_id) VALUES ('owner', 'stream', 'folder-1')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (11,))
                self.assertEqual(copy.execute('SELECT user_id, revision FROM folder_state').fetchall(), [('owner', 1)])
                self.assertEqual(copy.execute('SELECT stream_id, folder_id FROM folder_assignments').fetchall(),
                                  [('stream', 'folder-1')])

    def test_snapshot_accepts_real_version_twelve_stream_icons_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=12)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.execute("INSERT INTO stream_members (stream_id, user_id, role, created_at) VALUES ('stream', 'owner', 'owner', '2026-01-01')")
                # Schema 12 (ADR-38): one stream icon (emoji + colour).
                db.execute(
                    "INSERT INTO stream_icons (stream_id, emoji, color, updated_at, updated_by_user_id) "
                    "VALUES ('stream', '🛒', 'blue', '2026-12-12', 'owner')"
                )
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (12,))
                self.assertEqual(
                    copy.execute('SELECT stream_id, emoji, color FROM stream_icons').fetchall(),
                    [('stream', '🛒', 'blue')],
                )

    def test_snapshot_accepts_real_version_thirteen_stream_icon_images_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=13)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                db.execute("INSERT INTO stream_members (stream_id, user_id, role, created_at) VALUES ('stream', 'owner', 'owner', '2026-01-01')")
                # Schema 13 (ADR-38 §7): icon image instead of emoji.
                db.execute(
                    "INSERT INTO entry_images (id, stream_id, state, uploader_user_id, width, height, full_bytes, thumb_bytes, source_sha256, created_at) "
                    "VALUES ('11111111-1111-1111-1111-111111111111', 'stream', 'staged', 'owner', 10, 10, 100, 10, '" + ('a' * 64) + "', '2026-12-15')"
                )
                db.execute(
                    "INSERT INTO stream_icons (stream_id, emoji, color, image_id, updated_at, updated_by_user_id) "
                    "VALUES ('stream', NULL, 'blue', '11111111-1111-1111-1111-111111111111', '2026-12-15', 'owner')"
                )
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (13,))
                self.assertEqual(
                    copy.execute('SELECT stream_id, emoji, color, image_id FROM stream_icons').fetchall(),
                    [('stream', None, 'blue', '11111111-1111-1111-1111-111111111111')],
                )

    def test_snapshot_accepts_real_version_fourteen_account_language_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=14)
                # Schema 14 (ADR-39 §2): account language, NULL until the first start.
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01', 'en')")
                db.execute("INSERT INTO users VALUES ('other', 'Other', 'other', 'fixture', 1, 'stream', '2026-01-01', NULL)")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (14,))
                self.assertEqual(
                    copy.execute('SELECT id, language FROM users ORDER BY id').fetchall(),
                    [('other', None), ('owner', 'en')],
                )

    def test_snapshot_accepts_real_version_fifteen_stream_archive_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=15)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01', 'en')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                # Schema 15 (ADR-40): the personal stream archive.
                db.execute("INSERT INTO archived_streams VALUES ('owner', 'stream', '2026-12-25')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (15,))
                self.assertEqual(
                    copy.execute('SELECT user_id, stream_id, archived_at FROM archived_streams').fetchall(),
                    [('owner', 'stream', '2026-12-25')],
                )

    def test_snapshot_accepts_real_version_sixteen_stream_pins_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=16)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01', 'en')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                # Schema 16 (ADR-44): personal stream pins.
                db.execute("INSERT INTO pinned_streams VALUES ('owner', 'stream', '2026-12-27')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (16,))
                self.assertEqual(
                    copy.execute('SELECT user_id, stream_id, pinned_at FROM pinned_streams').fetchall(),
                    [('owner', 'stream', '2026-12-27')],
                )

    def test_snapshot_accepts_real_version_seventeen_hidden_open_counts_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=17)
                db.execute("INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture', 1, 'stream', '2026-01-01', 'en')")
                db.execute("INSERT INTO streams (id, creator_user_id, created_at, name) VALUES ('stream', 'owner', '2026-01-01', 'Films')")
                # Schema 17 (ADR-46): hidden open counts.
                db.execute("INSERT INTO hidden_open_counts VALUES ('owner', 'stream', '2026-12-31')")
                db.commit()
            backup_snapshot.snapshot(source, target)
            with closing(sqlite3.connect(target)) as copy:
                self.assertEqual(copy.execute('SELECT schema_version FROM schema_meta').fetchone(), (17,))
                self.assertEqual(
                    copy.execute('SELECT user_id, stream_id, hidden_at FROM hidden_open_counts').fetchall(),
                    [('owner', 'stream', '2026-12-31')],
                )

    def test_snapshot_rejects_unknown_newer_schema_version(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db, version=17)
                db.execute('UPDATE schema_meta SET schema_version = 18')
                db.commit()
            with self.assertRaises(ValueError):
                backup_snapshot.snapshot(source, target)
            self.assertFalse(target.exists())

    def test_lock_deadline_is_per_contiguous_contention_period(self):
        with mock.patch.object(backup_snapshot.time, 'monotonic') as clock:
            check = backup_snapshot.lock_progress_callback()
            clock.return_value = 100.0
            check(sqlite3.SQLITE_OK, 10, 20)
            clock.return_value = 110.0  # progress may exceed the lock budget
            check(sqlite3.SQLITE_OK, 9, 20)
            for status in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                with self.subTest(status=status):
                    clock.return_value = 111.0
                    check(status, 9, 20)
                    clock.return_value = 112.999
                    check(status, 9, 20)
                    clock.return_value = 113.0
                    with self.assertRaises(backup_snapshot.SnapshotLockTimeout):
                        check(status, 9, 20)
                    clock.return_value = 114.0
                    check(sqlite3.SQLITE_OK, 8, 20)  # progress resets the budget

    def test_non_lock_status_never_becomes_lock_timeout(self):
        with mock.patch.object(backup_snapshot.time, 'monotonic') as clock:
            check = backup_snapshot.lock_progress_callback()
            clock.return_value = 10.0
            check(sqlite3.SQLITE_BUSY, 1, 2)
            clock.return_value = 100.0
            check(sqlite3.SQLITE_ERROR, 1, 2)
            check(sqlite3.SQLITE_DONE, 0, 2)

    def test_exclusive_lock_fails_with_no_artifacts(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
            before = source.read_bytes()
            with closing(sqlite3.connect(source)) as locker:
                locker.execute('BEGIN EXCLUSIVE')
                try:
                    try:
                        started = time.monotonic()
                        result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(target)],
                                                capture_output=True, timeout=7)
                        elapsed = time.monotonic() - started
                        # 1.5 s permits interpreter startup, SQLite retry cadence and
                        # ordinary scheduler delay; it is not a hard real-time bound.
                        self.assertGreaterEqual(elapsed, backup_snapshot.LOCK_WAIT_SECONDS)
                        self.assertLess(elapsed, backup_snapshot.LOCK_WAIT_SECONDS + 1.5,
                                        f'lock wait took {elapsed:.3f}s')
                    except subprocess.TimeoutExpired:
                        self.fail('snapshot did not stop while source remained exclusively locked')
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(b'SnapshotLockTimeout', result.stderr)
                    self.assertFalse(target.exists())
                    self.assertEqual(list(root.glob('.snapshot-*')), [])
                finally:
                    locker.rollback()
            self.assertEqual(source.read_bytes(), before)

    def test_lock_released_before_deadline_publishes_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
            before = source.read_bytes()
            with closing(sqlite3.connect(source)) as locker:
                locker.execute('BEGIN EXCLUSIVE')
                process = subprocess.Popen([sys.executable, str(SCRIPT), str(source), str(target)],
                                           stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                try:
                    end = time.monotonic() + 1
                    while not list(root.glob('.snapshot-*')) and time.monotonic() < end:
                        time.sleep(0.01)
                    self.assertTrue(list(root.glob('.snapshot-*')), 'snapshot never started')
                    time.sleep(0.15)
                    self.assertIsNone(process.poll())
                    locker.rollback()
                    _, stderr = process.communicate(timeout=7)
                    self.assertEqual(process.returncode, 0, stderr)
                finally:
                    locker.rollback()
                    if process.poll() is None:
                        process.kill()
                    process.communicate()
            self.assertEqual(source.read_bytes(), before)
            self.assertEqual(list(root.glob('.snapshot-*')), [])
            with closing(sqlite3.connect(target)) as db:
                self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
                backup_snapshot.validate_app_schema(db)

    def test_snapshot_remains_coherent_when_wal_commit_interrupts_backup(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as keeper:
                self.assertEqual(keeper.execute('PRAGMA journal_mode=WAL').fetchone(), ('wal',))
                keeper.execute('PRAGMA wal_autocheckpoint=0')
                app_schema(keeper)
                # Force multiple 128-page backup steps without changing the schema.
                old_value = 'a' * 1048576
                new_value = 'b' * 1048576
                keeper.execute('UPDATE schema_meta SET protocol_version=?, sync_epoch=?', (old_value, 'old'))
                keeper.commit()
                self.assertGreater(keeper.execute('PRAGMA page_count').fetchone()[0], 128)
                start_write = threading.Event()
                original_callback = backup_snapshot.lock_progress_callback
                steps = []

                def writer():
                    if not start_write.wait(5):
                        raise TimeoutError('backup did not make an intermediate step')
                    with closing(sqlite3.connect(source, timeout=5)) as db:
                        db.execute('UPDATE schema_meta SET protocol_version=?, sync_epoch=?', (new_value, 'new'))
                        db.commit()

                with ThreadPoolExecutor(max_workers=1) as executor:
                    future = executor.submit(writer)

                    def callback_factory():
                        check_lock = original_callback()

                        def progress(status, remaining, total):
                            check_lock(status, remaining, total)
                            if status == sqlite3.SQLITE_OK and remaining and not steps:
                                steps.append((remaining, total))
                                start_write.set()
                                future.result(timeout=5)  # committed before backup resumes

                        return progress

                    with mock.patch.object(backup_snapshot, 'lock_progress_callback', callback_factory):
                        backup_snapshot.snapshot(source, target)
                    future.result(timeout=5)
                self.assertEqual(len(steps), 1)
                with closing(sqlite3.connect(target)) as copy:
                    self.assertEqual(copy.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
                    backup_snapshot.validate_app_schema(copy)
                    self.assertEqual(copy.execute('SELECT protocol_version, sync_epoch FROM schema_meta').fetchone(),
                                     (new_value, 'new'))
            self.assertEqual(list(root.glob('.snapshot-*')), [])

    def test_copies_live_wal_and_never_overwrites(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = pathlib.Path(tmp) / 'source.sqlite'
            target = pathlib.Path(tmp) / 'snapshot.sqlite'
            with sqlite3.connect(source) as db:
                db.execute('PRAGMA journal_mode=WAL')
                db.execute('PRAGMA wal_autocheckpoint=0')
                app_schema(db)
                db.execute("UPDATE schema_meta SET sync_epoch = 'synthetic'")
                db.commit()
                result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(target)], capture_output=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                with sqlite3.connect(target) as copy:
                    self.assertEqual(copy.execute('SELECT sync_epoch FROM schema_meta').fetchall(), [('synthetic',)])
                before = target.read_bytes()
                again = subprocess.run([sys.executable, str(SCRIPT), str(source), str(target)], capture_output=True)
                self.assertNotEqual(again.returncode, 0)
                self.assertEqual(target.read_bytes(), before)

    @unittest.skipUnless(hasattr(signal, 'SIGKILL'), 'requires SIGKILL')
    def test_sigkill_before_publication_leaves_sensitive_temporary_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
                db.execute("UPDATE schema_meta SET sync_epoch = 'sensitive-synthetic-marker'")
                db.commit()
            before = source.read_bytes()
            # The child executes the real snapshot but pauses at its publication
            # boundary, after backup, validation and file fsync have completed.
            child = '''
import sys
from pathlib import Path
from scripts import backup_snapshot

def pause_before_link(temporary, destination):
    print('ready', flush=True)
    sys.stdin.buffer.read(1)
    raise RuntimeError('publication was unexpectedly resumed')

backup_snapshot.os.link = pause_before_link
backup_snapshot.snapshot(Path(sys.argv[1]), Path(sys.argv[2]))
'''
            process = subprocess.Popen([sys.executable, '-c', child, str(source), str(target)],
                                       stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                ready, _, _ = select.select([process.stdout], [], [], 10)
                self.assertTrue(ready, 'child did not reach publication boundary')
                self.assertEqual(process.stdout.readline(), b'ready\n')
                process.kill()
                _, stderr = process.communicate(timeout=10)
                self.assertEqual(process.returncode, -signal.SIGKILL, stderr)
            finally:
                if process.poll() is None:
                    process.kill()
                process.communicate()
            self.assertFalse(target.exists())
            leftovers = list(root.glob('.snapshot-*'))
            self.assertEqual(len(leftovers), 1)
            self.assertEqual(leftovers[0].stat().st_mode & 0o777, 0o600)
            with closing(sqlite3.connect(leftovers[0])) as db:
                self.assertEqual(db.execute('SELECT sync_epoch FROM schema_meta').fetchone(),
                                 ('sensitive-synthetic-marker',))
            self.assertEqual(source.read_bytes(), before)

    @unittest.skipUnless(hasattr(signal, 'SIGKILL'), 'requires SIGKILL')
    def test_sigkill_after_publication_leaves_two_sensitive_hardlinks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
                db.execute("UPDATE schema_meta SET sync_epoch = 'sensitive-synthetic-marker'")
                db.commit()
            before = source.read_bytes()
            # Execute the real link, then pause before the temporary name is removed.
            child = '''
import sys
from pathlib import Path
from scripts import backup_snapshot

link = backup_snapshot.os.link
def pause_after_link(temporary, destination):
    link(temporary, destination)
    print('published', flush=True)
    sys.stdin.buffer.read(1)
    raise RuntimeError('publication was unexpectedly resumed')

backup_snapshot.os.link = pause_after_link
backup_snapshot.snapshot(Path(sys.argv[1]), Path(sys.argv[2]))
'''
            process = subprocess.Popen([sys.executable, '-c', child, str(source), str(target)],
                                       stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                ready, _, _ = select.select([process.stdout], [], [], 10)
                self.assertTrue(ready, 'child did not reach post-link boundary')
                self.assertEqual(process.stdout.readline(), b'published\n')
                process.kill()
                _, stderr = process.communicate(timeout=10)
                self.assertEqual(process.returncode, -signal.SIGKILL, stderr)
            finally:
                if process.poll() is None:
                    process.kill()
                process.communicate()
            leftovers = list(root.glob('.snapshot-*'))
            self.assertEqual(len(leftovers), 1)
            self.assertTrue(target.is_file())
            self.assertTrue(target.samefile(leftovers[0]))
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            with closing(sqlite3.connect(target)) as db:
                self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
                self.assertEqual(db.execute('SELECT sync_epoch FROM schema_meta').fetchone(),
                                 ('sensitive-synthetic-marker',))
            self.assertEqual(source.read_bytes(), before)

    def test_publication_collision_preserves_new_destination_and_cleans_temporary_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
            original_link = backup_snapshot.os.link
            sentinel = b'existing backup'

            def collide(temporary, destination):
                target.write_bytes(sentinel)  # Appears after the initial existence check.
                original_link(temporary, destination)

            with mock.patch.object(backup_snapshot.os, 'link', side_effect=collide):
                with self.assertRaises(FileExistsError):
                    backup_snapshot.snapshot(source, target)
            self.assertEqual(target.read_bytes(), sentinel)
            self.assertEqual(list(root.glob('.snapshot-*')), [])

    def test_integrity_failure_does_not_publish_or_modify_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'snapshot.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
                # Preserve the exact application schema while creating real invalid data.
                db.execute('PRAGMA ignore_check_constraints=ON')
                db.execute("INSERT INTO users (id, username, username_normalized, password_hash, created_at) "
                           "VALUES ('synthetic', '', 'synthetic', 'synthetic', 'synthetic')")
                db.commit()
                db.execute('PRAGMA ignore_check_constraints=OFF')
                self.assertNotEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
                backup_snapshot.validate_app_schema(db)
            before = source.read_bytes()
            result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(target)], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b'ValueError', result.stderr)
            self.assertFalse(target.exists())
            self.assertEqual(list(root.glob('.snapshot-*')), [])
            self.assertEqual(source.read_bytes(), before)

    def test_rejects_empty_and_foreign_databases(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            for name in ('empty', 'foreign'):
                source, target = root / (name + '.sqlite'), root / (name + '-out.sqlite')
                with closing(sqlite3.connect(source)) as db:
                    if name == 'foreign':
                        db.execute('CREATE TABLE unrelated (id INTEGER)')
                        db.commit()
                before = source.read_bytes()
                result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(target)], capture_output=True)
                self.assertNotEqual(result.returncode, 0, name)
                self.assertEqual(source.read_bytes(), before)
                self.assertFalse(target.exists())
                self.assertEqual(sorted(p.name for p in root.glob('.snapshot-*')), [])

    def test_rejects_foreign_object_with_sqlite_lookalike_prefix(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = pathlib.Path(tmp) / 'source.sqlite'
            target = pathlib.Path(tmp) / 'out.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
                db.execute('CREATE TABLE sqliteXforeign (id INTEGER)')
                db.commit()
            result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(target)], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(target.exists())

    def test_rejects_tampered_application_schema(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = pathlib.Path(tmp) / 'source.sqlite'
            target = pathlib.Path(tmp) / 'out.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
                db.execute('DROP TRIGGER entries_immutable_identity')
                db.commit()
            result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(target)], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(target.exists())

    def test_file_fsync_failure_prevents_publication_and_cleans_temporary_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source, target = root / 'source.sqlite', root / 'out.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
            before = source.read_bytes()
            with mock.patch.object(backup_snapshot.os, 'fsync', side_effect=OSError('file fsync failed')) as fsync:
                with self.assertRaisesRegex(OSError, 'file fsync failed'):
                    backup_snapshot.snapshot(source, target)
            fsync.assert_called_once()
            self.assertFalse(target.exists())
            self.assertEqual(list(root.glob('.snapshot-*')), [])
            self.assertEqual(source.read_bytes(), before)

    def test_directory_fsync_failure_leaves_published_file_and_no_temp(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, target = pathlib.Path(tmp) / 'source.sqlite', pathlib.Path(tmp) / 'out.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
            original = backup_snapshot.os.fsync
            calls = []
            def fail_directory(fd):
                calls.append(fd)
                if len(calls) == 2:
                    raise OSError('directory fsync failed')
                original(fd)
            with mock.patch.object(backup_snapshot.os, 'fsync', side_effect=fail_directory):
                with self.assertRaises(OSError):
                    backup_snapshot.snapshot(source, target)
            self.assertEqual(len(calls), 2)
            self.assertTrue(target.is_file())
            self.assertEqual(list(pathlib.Path(tmp).glob('.snapshot-*')), [])

    def test_connections_closed_and_no_temp_sidecars(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, target = pathlib.Path(tmp) / 'source.sqlite', pathlib.Path(tmp) / 'out.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
            original = sqlite3.connect
            connections = []
            def connect(*args, **kwargs):
                db = original(*args, **kwargs)
                connections.append(db)
                return db
            with mock.patch.object(backup_snapshot.sqlite3, 'connect', side_effect=connect):
                backup_snapshot.snapshot(source, target)
            self.assertGreaterEqual(len(connections), 3)
            for db in connections:
                with self.assertRaises(sqlite3.ProgrammingError):
                    db.execute('SELECT 1')
            self.assertEqual(list(pathlib.Path(tmp).glob('.snapshot-*')), [])

    def test_rejects_source_sidecar_names_even_when_absent(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = pathlib.Path(tmp) / 'source.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
            before = source.read_bytes()
            alias = pathlib.Path(tmp) / 'alias'
            alias.symlink_to(pathlib.Path(tmp), target_is_directory=True)
            source_alias = pathlib.Path(tmp) / 'source-alias.sqlite'
            source_alias.symlink_to(source)
            for suffix in ('-wal', '-shm', '-journal'):
                target = pathlib.Path(str(source) + suffix)
                self.assertFalse(target.exists())
                for input_path, output_path in ((source, target), (source_alias, alias / target.name)):
                    result = subprocess.run([sys.executable, str(SCRIPT), str(input_path), str(output_path)], capture_output=True)
                    self.assertNotEqual(result.returncode, 0, suffix)
                    self.assertFalse(target.exists())
                    self.assertEqual(source.read_bytes(), before)

    def test_rejects_existing_destination_sidecars_without_modifying_them(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            source = root / 'source.sqlite'
            with closing(sqlite3.connect(source)) as db:
                app_schema(db)
            for suffix in ('-wal', '-shm', '-journal'):
                for kind in ('file', 'dangling-symlink'):
                    with self.subTest(suffix=suffix, kind=kind):
                        target = root / f'out{suffix}-{kind}.sqlite'
                        sidecar = pathlib.Path(str(target) + suffix)
                        if kind == 'file':
                            sidecar.write_bytes(b'old data')
                        else:
                            sidecar.symlink_to('missing')
                        result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(target)], capture_output=True)
                        self.assertNotEqual(result.returncode, 0, result.stderr)
                        self.assertFalse(target.exists())
                        if kind == 'file':
                            self.assertEqual(sidecar.read_bytes(), b'old data')
                        else:
                            self.assertTrue(sidecar.is_symlink())
                        self.assertEqual(list(root.glob('.snapshot-*')), [])
                        sidecar.unlink()

    def test_missing_source_does_not_create_a_database_or_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = pathlib.Path(tmp) / 'missing.sqlite'
            target = pathlib.Path(tmp) / 'snapshot.sqlite'
            result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(target)], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(source.exists())
            self.assertFalse(target.exists())


if __name__ == '__main__':
    unittest.main()
