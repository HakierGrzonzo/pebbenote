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
        self._changed: set[str] = set()
        self._resync = False
        self._wake = asyncio.Event()

    def note_changed(self, note_id: str) -> None:
        self._changed.add(note_id)
        self._wake.set()

    def resync(self) -> None:
        self._resync = True
        self._wake.set()

    async def next(self) -> list[Event]:
        await self._wake.wait()
        self._wake.clear()
        if self._resync:
            self._resync = False
            self._changed.clear()
            return [ResyncEvent()]
        changed, self._changed = self._changed, set()
        return [NoteChangedEvent(note_id=n) for n in sorted(changed)]


class EventHub:
    def __init__(self, audience: AudienceLookup = get_audience) -> None:
        self._audience = audience
        self._users: dict[str, set[Subscriber]] = {}
        self._tokens: dict[str, set[Subscriber]] = {}
        self._pending: set[str] = set()
        self._flush_task: asyncio.Task | None = None
        self._run_task: asyncio.Task | None = None
        self._connection: asyncpg.Connection | None = None
        # Set once the first LISTEN is in place, for tests and startup
        self.listening = asyncio.Event()

    @contextmanager
    def subscribe(
        self, subscriber: Subscriber, *, user: str | None, share_token: str | None
    ) -> Iterator[None]:
        """Registers the socket of a signed in user, or of a share link"""
        registry, key = (
            (self._users, user) if user is not None else (self._tokens, share_token)
        )
        assert key is not None
        registry.setdefault(key, set()).add(subscriber)
        try:
            yield
        finally:
            subscribers = registry[key]
            subscribers.discard(subscriber)
            if not subscribers:
                del registry[key]

    def dispatch(self, note_id: str, audience: NoteAudience) -> None:
        for user in audience.users:
            for subscriber in self._users.get(user, ()):
                subscriber.note_changed(note_id)
        for token in audience.share_tokens:
            for subscriber in self._tokens.get(token, ()):
                subscriber.note_changed(note_id)

    def resync_all(self) -> None:
        for registry in (self._users, self._tokens):
            for subscribers in registry.values():
                for subscriber in subscribers:
                    subscriber.resync()

    async def start(self) -> None:
        self._run_task = asyncio.create_task(self._run())

    async def stop(self) -> None:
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
        first = True
        while True:
            lost = asyncio.Event()
            try:
                self._connection = await connect_as_owner()
                self._connection.add_termination_listener(lambda _: lost.set())
                await self._connection.add_listener(CHANNEL, self._on_notify)
                self.listening.set()
                if not first:
                    # Whatever changed while nobody listened is lost
                    self.resync_all()
                first = False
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
            audience = await self._audience(note_ids)
        except (OSError, SQLAlchemyError):
            # Nobody knows who missed these changes
            logger.exception("Failed to look up who sees notes %s", note_ids)
            self.resync_all()
        else:
            for note_id in note_ids:
                self.dispatch(note_id, audience.get(note_id, NoteAudience()))
        # Changes that arrived during the lookup
        if self._pending:
            self._flush_task = asyncio.create_task(self._flush())
