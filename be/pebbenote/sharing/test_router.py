from datetime import UTC, datetime, timedelta
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch
from uuid import UUID

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from pebbenote import app
from pebbenote.auth import get_current_user
from pebbenote.config import settings
from pebbenote.db import as_user, get_db, get_test_db
from pebbenote.notes.repository import NoteRepository
from pebbenote.notes.schemas import NoteEditModel, NoteModel, NoteUpdateModel

from .dependencies import get_share_db
from .links import create_share_link, verify_share_token
from .router import shared_redirect_router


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
        # The frontend asks the API about the path it gets
        page = await self.client.get("/api" + link["path"])
        self.assertEqual(page.status_code, 200)
        self.assertEqual(page.json()["content"], "Groceries\n- milk")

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


class RedirectToFrontendTestCase(TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(shared_redirect_router)
        self.client = TestClient(app, follow_redirects=False)

    def test_goes_to_the_frontend(self):
        with patch.object(settings, "FRONTEND_URL", "http://localhost:5173"):
            response = self.client.get("/shared/a.b.c")

        self.assertEqual(response.status_code, 307)
        self.assertEqual(
            response.headers["Location"], "http://localhost:5173/shared/a.b.c"
        )
        self.assertEqual(response.headers["Referrer-Policy"], "no-referrer")
        self.assertEqual(response.headers["Cache-Control"], "no-store")
