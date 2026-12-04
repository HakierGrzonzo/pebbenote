"""
Tells open WebSockets which notes changed. Triggers on the note tables send a
NOTIFY with the note id when a change commits, whoever made it: a route, the
worker or another API process. One connection per process listens, looks up
who may see each changed note and wakes their sockets.
"""

import asyncio
from collections.abc import Awaitable, Callable, Iterable, Iterator
from contextlib import contextmanager, suppress
from logging import getLogger

import asyncpg
from sqlalchemy.exc import SQLAlchemyError

from pebbenote.config import settings

from .repository import NoteAudience, get_audience
from .schemas import Event, NoteChangedEvent, ResyncEvent

logger = getLogger(__name__)

CHANNEL = "note_changed"
# Changes that come close together, like an action and its title, are sent as
# one event per note
DEBOUNCE_SECONDS = 0.1
RECONNECT_MAX_SECONDS = 30.0

AudienceLookup = Callable[[Iterable[str]], Awaitable[dict[str, NoteAudience]]]


async def connect_as_owner() -> asyncpg.Connection:
    return await asyncpg.connect(
        user=settings.POSTGRES_USER,
        password=settings.POSTGRES_PASSWORD,
        host=settings.POSTGRES_HOST,
        database=settings.POSTGRES_DB,
    )


class Subscriber:
    """
    What one socket still has to be told. Changes of a note pile up into one
    event while the socket is busy sending, so a slow client never makes the
    hub wait or buffer without end.
    """

    def __init__(self) -> None:
        # Done once there is something to tell: the latest event of each
        # changed note, or None when the socket has to resync
        self._pending: asyncio.Future[dict[str, NoteChangedEvent] | None] = (
            _new_future()
        )

    def note_changed(self, event: NoteChangedEvent) -> None:
        if not self._pending.done():
            self._pending.set_result({})
        if (changed := self._pending.result()) is None:
            return
        # A lookup that started earlier may answer later. At the same version
        # the later one wins, like a new title.
        earlier = changed.get(event.note_id)
        if earlier is None or event.version >= earlier.version:
            changed[event.note_id] = event

    def resync(self) -> None:
        # A done result can't change, so a resync replaces it
        if self._pending.done():
            self._pending = _new_future()
        self._pending.set_result(None)

    async def next(self) -> list[Event]:
        # Shielded: a cancelled next() (the token timeout) must not cancel the
        # future that note_changed() still sets
        await asyncio.shield(self._pending)
        # Read after waking, a resync may have replaced the future meanwhile
        pending, self._pending = self._pending, _new_future()
        changed = pending.result()
        if changed is None:
            return [ResyncEvent()]
        return [changed[n] for n in sorted(changed)]


def _new_future() -> asyncio.Future:
    return asyncio.get_running_loop().create_future()


class EventHub:
    def __init__(self, audience: AudienceLookup = get_audience) -> None:
        self._audience = audience
        # ("user", sub) or ("link", share token), so the two never collide
        self._subscribers: dict[tuple[str, str], set[Subscriber]] = {}
        self._pending: set[str] = set()
        self._flush_task: asyncio.Task | None = None
        self._run_task: asyncio.Task | None = None
        self._connection: asyncpg.Connection | None = None
        # Set once the first LISTEN is in place, for tests and startup
        self.listening = asyncio.Event()

    @contextmanager
    def subscribe(
        self, *, user: str | None, share_token: str | None
    ) -> Iterator[Subscriber]:
        """Registers the socket of a signed in user, or of a share link"""
        key = ("user", user) if user is not None else ("link", share_token)
        assert key[1] is not None
        subscriber = Subscriber()
        subscribers = self._subscribers.setdefault(key, set())
        subscribers.add(subscriber)
        try:
            yield subscriber
        finally:
            subscribers.discard(subscriber)
            if not subscribers:
                del self._subscribers[key]

    def dispatch(self, audience: dict[str, NoteAudience]) -> None:
        for note_id, note in audience.items():
            event = NoteChangedEvent(
                note_id=note_id, version=note.version, title=note.title
            )
            keys = [("user", u) for u in note.users]
            keys += [("link", t) for t in note.share_tokens]
            for key in keys:
                for subscriber in self._subscribers.get(key, ()):
                    subscriber.note_changed(event)

    def resync_all(self) -> None:
        for subscribers in self._subscribers.values():
            for subscriber in subscribers:
                subscriber.resync()

    async def __aenter__(self) -> "EventHub":
        self._run_task = asyncio.create_task(self._run())
        return self

    async def __aexit__(self, *exc_info) -> None:
        for task in (self._run_task, self._flush_task):
            if task is not None:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
        if self._connection is not None and not self._connection.is_closed():
            await self._connection.close()

    async def _run(self) -> None:
        """Listens, connecting again with a growing delay when it fails"""
        delay = 1.0
        while True:
            lost = asyncio.Event()
            try:
                self._connection = await connect_as_owner()
                self._connection.add_termination_listener(lambda _: lost.set())
                await self._connection.add_listener(CHANNEL, self._on_notify)
                self.listening.set()
                # Whatever changed while nobody listened is lost. Nobody is
                # subscribed yet on the first connect.
                self.resync_all()
                delay = 1.0
                await lost.wait()
                logger.warning("Lost the connection listening for note changes")
            except (OSError, asyncpg.PostgresError):
                logger.exception("Can't listen for note changes")
            await asyncio.sleep(delay)
            delay = min(delay * 2, RECONNECT_MAX_SECONDS)

    def _on_notify(self, connection, pid: int, channel: str, payload: str) -> None:
        self._pending.add(payload)
        if self._flush_task is None or self._flush_task.done():
            self._flush_task = asyncio.create_task(self._flush())

    async def _flush(self) -> None:
        await asyncio.sleep(DEBOUNCE_SECONDS)
        note_ids, self._pending = self._pending, set()
        try:
            self.dispatch(await self._audience(note_ids))
        except (OSError, SQLAlchemyError):
            # Nobody knows who missed these changes
            logger.exception("Failed to look up who sees notes %s", note_ids)
            self.resync_all()
        # Changes that arrived during the lookup
        if self._pending:
            self._flush_task = asyncio.create_task(self._flush())
