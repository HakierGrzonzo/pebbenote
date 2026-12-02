from datetime import UTC, datetime, timedelta
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch
from uuid import UUID

import httpx

from pebbenote import app
from pebbenote.auth import get_current_user
from pebbenote.config import settings
from pebbenote.db import as_user, get_db, get_test_db
from pebbenote.notes.repository import NoteRepository
from pebbenote.notes.schemas import NoteEditModel, NoteModel, NoteUpdateModel

from .dependencies import get_share_db
from .links import create_share_link, verify_share_token


class SharingTestCase(IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.user = "A user"
        self.session = await self.enterAsyncContext(get_test_db(self.user))
        self.repository = NoteRepository(session=self.session)

        # The link is still verified, only the session is the test's
        app.dependency_overrides[get_db] = lambda: self.session
        app.dependency_overrides[get_share_db] = lambda: self.session
        self.addCleanup(app.dependency_overrides.clear)

        self.client = await self.enterAsyncContext(
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            )
        )

    def sign_in(self):
        app.dependency_overrides[get_current_user] = lambda: self.user

    async def create_note(self, content: str = "Groceries\n- milk") -> NoteModel:
        return await self.repository.create_note(NoteEditModel(content=content))

    def path(self, note_id: UUID) -> str:
        return create_share_link(self.user, note_id).path

    def assert_headers(self, response: httpx.Response):
        self.assertTrue(response.headers["Content-Type"].startswith("text/html"))
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.headers["Referrer-Policy"], "no-referrer")
        self.assertEqual(response.headers["X-Robots-Tag"], "noindex")
        self.assertEqual(
            response.headers["Content-Security-Policy"],
            "default-src 'none'; style-src 'unsafe-inline'",
        )

    async def assert_unavailable(self, path: str):
        response = await self.client.get(path)
        self.assertEqual(response.status_code, 404)
        self.assertIn("This link has expired or the note", response.text)
        self.assert_headers(response)


class ViewSharedNoteTestCase(SharingTestCase):
    async def test_shows_the_note_without_login(self):
        note = await self.create_note("Groceries\n- milk\n  - oat")
        await self.repository.set_title(note.note_id, "Shopping list")

        response = await self.client.get(self.path(note.note_id))

        self.assertEqual(response.status_code, 200)
        self.assertIn("<h1>Shopping list</h1>", response.text)
        self.assertIn("Groceries\n- milk\n  - oat</div>", response.text)
        updated_at = note.updated_at.astimezone(UTC).strftime("%Y-%m-%d %H:%M")
        self.assertIn(f"Last updated {updated_at} UTC", response.text)
        self.assertNotIn(str(note.note_id), response.text)
        self.assert_headers(response)

    async def test_shows_the_latest_text(self):
        note = await self.create_note("Old text")
        path = self.path(note.note_id)
        await self.repository.update_note(
            note.note_id, NoteUpdateModel(content="New text")
        )

        response = await self.client.get(path)

        self.assertIn("New text", response.text)
        self.assertNotIn("Old text</div>", response.text)

    async def test_escapes_the_note(self):
        note = await self.create_note("<script>alert('text')</script>")
        await self.repository.set_title(note.note_id, "</title><script>title</script>")

        response = await self.client.get(self.path(note.note_id))

        self.assertEqual(response.status_code, 200)
        self.assertNotIn("<script>", response.text)
        self.assertIn("&lt;script&gt;alert(", response.text)
        self.assertIn("&lt;script&gt;title", response.text)

    async def test_garbage_link(self):
        await self.assert_unavailable("/shared/garbage")

    async def test_expired_link(self):
        note = await self.create_note()
        with patch.object(settings, "SHARE_LINK_DAYS", -1):
            path = self.path(note.note_id)
        await self.assert_unavailable(path)

    async def test_deleted_note(self):
        note = await self.create_note()
        path = self.path(note.note_id)
        await self.repository.delete_note(note.note_id)
        await self.assert_unavailable(path)

    async def test_note_of_another_user(self):
        # Even with a valid signature, row level security hides the note
        async with as_user(self.session, "Someone else"):
            note = await self.create_note()
        await self.assert_unavailable(self.path(note.note_id))


class GetSharedNoteTestCase(SharingTestCase):
    def api_path(self, note_id: UUID) -> str:
        return "/api" + self.path(note_id)

    def assert_api_headers(self, response: httpx.Response):
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.headers["X-Robots-Tag"], "noindex")

    async def assert_not_valid(self, path: str):
        response = await self.client.get(path)
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json(), {"detail": "Share link is not valid"})
        self.assert_api_headers(response)

    async def test_gives_the_note_without_login(self):
        note = await self.create_note("Groceries\n- milk")
        await self.repository.set_title(note.note_id, "Shopping list")

        response = await self.client.get(self.api_path(note.note_id))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "title": "Shopping list",
                "content": "Groceries\n- milk",
                "updated_at": note.updated_at.isoformat().replace("+00:00", "Z"),
            },
        )
        self.assert_api_headers(response)

    async def test_gives_the_latest_text(self):
        note = await self.create_note("Old text")
        path = self.api_path(note.note_id)
        await self.repository.update_note(
            note.note_id, NoteUpdateModel(content="New text")
        )

        response = await self.client.get(path)

        self.assertEqual(response.json()["content"], "New text")

    async def test_garbage_link(self):
        await self.assert_not_valid("/api/shared/garbage")

    async def test_expired_link(self):
        note = await self.create_note()
        with patch.object(settings, "SHARE_LINK_DAYS", -1):
            path = self.api_path(note.note_id)
        await self.assert_not_valid(path)

    async def test_deleted_note(self):
        note = await self.create_note()
        path = self.api_path(note.note_id)
        await self.repository.delete_note(note.note_id)
        await self.assert_not_valid(path)

    async def test_note_of_another_user(self):
        async with as_user(self.session, "Someone else"):
            note = await self.create_note()
        await self.assert_not_valid(self.api_path(note.note_id))


class ShareNoteTestCase(SharingTestCase):
    async def test_needs_login(self):
        note = await self.create_note()
        response = await self.client.post(f"/api/note/{note.note_id}/share")
        self.assertEqual(response.status_code, 401)

    async def test_link_opens_the_note(self):
        self.sign_in()
        note = await self.create_note()

        response = await self.client.post(f"/api/note/{note.note_id}/share")

        self.assertEqual(response.status_code, 200)
        link = response.json()
        self.assertGreater(
            datetime.fromisoformat(link["expires_at"]),
            datetime.now(UTC) + timedelta(days=settings.SHARE_LINK_DAYS - 1),
        )
        page = await self.client.get(link["path"])
        self.assertEqual(page.status_code, 200)
        self.assertIn("- milk", page.text)

    async def test_default_is_resolved_to_the_note(self):
        self.sign_in()
        note = await self.create_note()
        await self.repository.set_default_note(note.note_id)

        response = await self.client.post("/api/note/default/share")

        link = verify_share_token(response.json()["path"].removeprefix("/shared/"))
        self.assertEqual(link.note_id, note.note_id)
        self.assertEqual(link.owner, self.user)

    async def test_path_without_api_still_works(self):
        # Watchapps and CLIs released before the API moved to /api
        self.sign_in()
        note = await self.create_note()

        response = await self.client.post(f"/note/{note.note_id}/share")

        self.assertEqual(response.status_code, 200)

    async def test_cannot_share_another_users_note(self):
        self.sign_in()
        async with as_user(self.session, "Someone else"):
            note = await self.create_note()

        response = await self.client.post(f"/api/note/{note.note_id}/share")

        self.assertEqual(response.status_code, 404)
