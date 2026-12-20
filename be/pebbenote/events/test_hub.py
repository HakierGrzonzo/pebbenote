import asyncio
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch
from uuid import uuid4

from pebbenote.db import owner_engine

from .hub import EventHub, Subscriber, connect_as_owner
from .repository import NoteAudience, get_audience
from .schemas import NoteChangedEvent, ResyncEvent

OWNER = "hub-test-owner"
MEMBER = "hub-test-member"
REMOVED = "hub-test-removed"


def changed(note_id: str, version: int, title: str = "") -> NoteChangedEvent:
    return NoteChangedEvent(note_id=note_id, version=version, title=title)


class SubscriberTestCase(IsolatedAsyncioTestCase):
    async def test_changes_of_a_note_pile_up(self):
        subscriber = Subscriber()
        subscriber.note_changed(changed("b", 2))
        subscriber.note_changed(changed("a", 1))
        subscriber.note_changed(changed("b", 3))
        # A lookup that started earlier may answer later
        subscriber.note_changed(changed("b", 2))
        self.assertEqual(
            await subscriber.next(),
            [
                changed("a", 1),
                changed("b", 3),
            ],
        )

    async def test_a_new_title_at_the_same_version_wins(self):
        subscriber = Subscriber()
        subscriber.note_changed(changed("a", 1, "milk"))
        subscriber.note_changed(changed("a", 1, "Groceries"))
        self.assertEqual(await subscriber.next(), [changed("a", 1, "Groceries")])

    async def test_resync_replaces_changes(self):
        subscriber = Subscriber()
        subscriber.note_changed(changed("a", 1))
        subscriber.resync()
        subscriber.note_changed(changed("b", 1))
        self.assertEqual(await subscriber.next(), [ResyncEvent()])

    async def test_waits_for_a_change(self):
        subscriber = Subscriber()
        waiting = asyncio.create_task(subscriber.next())
        await asyncio.sleep(0)
        self.assertFalse(waiting.done())
        subscriber.note_changed(changed("a", 1))
        self.assertEqual(await waiting, [changed("a", 1)])

    async def test_resync_after_changes_while_waiting(self):
        subscriber = Subscriber()
        waiting = asyncio.create_task(subscriber.next())
        await asyncio.sleep(0)
        subscriber.note_changed(changed("a", 1))
        subscriber.resync()
        self.assertEqual(await waiting, [ResyncEvent()])

    async def test_cancelled_next_keeps_working(self):
        subscriber = Subscriber()
        waiting = asyncio.create_task(subscriber.next())
        await asyncio.sleep(0)
        waiting.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await waiting
        subscriber.note_changed(changed("a", 1))
        self.assertEqual(await subscriber.next(), [changed("a", 1)])


class EventHubTestCase(IsolatedAsyncioTestCase):
    """
    Against the triggers in the test database. NOTIFY is sent only on commit,
    so unlike other tests these commit their rows, as the table owner, and
    delete them afterwards.
    """

    async def asyncSetUp(self) -> None:
        # Its pooled connection belongs to the event loop of one test
        self.addAsyncCleanup(owner_engine.dispose)
        self.db = await connect_as_owner()
        self.note_id = uuid4()
        self.other_note_id = uuid4()
        self.addAsyncCleanup(self.delete_rows)
        await self.db.execute(
            "INSERT INTO note (note_id, owner) VALUES ($1, $3), ($2, 'someone')",
            self.note_id,
            self.other_note_id,
            OWNER,
        )
        self.live_link = f"live-{uuid4()}"
        self.revoked_link = f"revoked-{uuid4()}"
        share_id = await self.db.fetchval(
            "INSERT INTO note_share (note_id, access, token) "
            "VALUES ($1, 'write', $2) RETURNING note_share_id",
            self.note_id,
            self.live_link,
        )
        await self.db.execute(
            "INSERT INTO note_share (note_id, access, token, revoked_at) "
            "VALUES ($1, 'read', $2, now())",
            self.note_id,
            self.revoked_link,
        )
        await self.db.execute(
            "INSERT INTO note_member (note_id, member, note_share_id, removed_at) "
            "VALUES ($1, $2, $4, NULL), ($1, $3, $4, now())",
            self.note_id,
            MEMBER,
            REMOVED,
            share_id,
        )

        self.hub = await self.enterAsyncContext(EventHub())
        async with asyncio.timeout(5):
            await self.hub.listening.wait()

    async def delete_rows(self) -> None:
        ids = [self.note_id, self.other_note_id]
        for table in ["note_revision", "note_member", "note_share", "note"]:
            await self.db.execute(
                f"DELETE FROM {table} WHERE note_id = ANY($1::uuid[])", ids
            )
        await self.db.close()

    def subscriber(self, *, user=None, share_token=None) -> Subscriber:
        return self.enterContext(self.hub.subscribe(user=user, share_token=share_token))

    async def add_revision(self, note_id) -> None:
        await self.db.execute(
            "INSERT INTO note_revision (note_id, note_text, version) "
            "SELECT $1, 'x', coalesce(max(version), 0) + 1 "
            "FROM note_revision WHERE note_id = $1",
            note_id,
        )

    async def assert_told(
        self, subscriber: Subscriber, note_id, version=1, title="x"
    ) -> None:
        async with asyncio.timeout(2):
            self.assertEqual(
                await subscriber.next(), [changed(str(note_id), version, title)]
            )

    async def assert_not_told(self, subscriber: Subscriber) -> None:
        with self.assertRaises(TimeoutError):
            async with asyncio.timeout(0.5):
                await subscriber.next()

    async def test_audience(self):
        self.assertEqual(
            await get_audience([str(self.note_id)]),
            {
                str(self.note_id): NoteAudience(
                    users={OWNER, MEMBER}, share_tokens={self.live_link}
                )
            },
        )

    async def test_owner_member_and_link_are_told(self):
        owner = self.subscriber(user=OWNER)
        member = self.subscriber(user=MEMBER)
        link = self.subscriber(share_token=self.live_link)
        await self.add_revision(self.note_id)
        for subscriber in [owner, member, link]:
            await self.assert_told(subscriber, self.note_id)

    async def test_others_are_not_told(self):
        others = [
            self.subscriber(user=REMOVED),
            self.subscriber(user="someone"),
            self.subscriber(share_token=self.revoked_link),
        ]
        await self.add_revision(self.note_id)
        for subscriber in others:
            await self.assert_not_told(subscriber)

    async def test_changes_in_one_transaction_are_one_event(self):
        owner = self.subscriber(user=OWNER)
        async with self.db.transaction():
            await self.add_revision(self.note_id)
            await self.db.execute(
                "UPDATE note SET title = 'Groceries' WHERE note_id = $1", self.note_id
            )
        await self.assert_told(owner, self.note_id, title="Groceries")
        await self.assert_not_told(owner)

    async def test_tells_the_version_of_the_text_and_the_title(self):
        owner = self.subscriber(user=OWNER)
        await self.add_revision(self.note_id)
        await self.assert_told(owner, self.note_id, version=1)
        await self.add_revision(self.note_id)
        await self.assert_told(owner, self.note_id, version=2)
        # A new title keeps the version
        await self.db.execute(
            "UPDATE note SET title = 'Groceries' WHERE note_id = $1", self.note_id
        )
        await self.assert_told(owner, self.note_id, version=2, title="Groceries")

    async def test_resyncs_after_reconnecting(self):
        owner = self.subscriber(user=OWNER)
        self.hub.listening.clear()
        assert self.hub._connection is not None
        # Like the database going away
        self.hub._connection.terminate()
        with patch_sleep():
            async with asyncio.timeout(5):
                await self.hub.listening.wait()
        async with asyncio.timeout(2):
            self.assertEqual(await owner.next(), [ResyncEvent()])


class FailingLookupTestCase(IsolatedAsyncioTestCase):
    async def test_everyone_resyncs_when_the_lookup_fails(self):
        async def failing_lookup(note_ids):
            raise OSError("database is gone")

        hub = EventHub(audience=failing_lookup)
        with hub.subscribe(user=OWNER, share_token=None) as subscriber:
            hub._on_notify(None, 0, "note_changed", str(uuid4()))
            async with asyncio.timeout(2):
                self.assertEqual(await subscriber.next(), [ResyncEvent()])


def patch_sleep():
    """The hub waits a second before connecting again"""
    real_sleep = asyncio.sleep
    return patch("pebbenote.events.hub.asyncio.sleep", lambda s: real_sleep(0))
