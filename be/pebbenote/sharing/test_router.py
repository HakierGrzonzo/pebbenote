from contextlib import asynccontextmanager
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch
from uuid import UUID

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from pebbenote import app
from pebbenote.auth import get_current_user, get_current_username
from pebbenote.config import settings
from pebbenote.db import as_user, get_db, get_test_db, with_share_token
from pebbenote.notes.repository import NoteRepository
from pebbenote.notes.schemas import NoteEditModel, NoteModel, NoteUpdateModel

from .dependencies import get_share_db
from .router import shared_redirect_router

OWNER = "owner"
FRIEND = "friend"


class SharingTestCase(IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.session = await self.enterAsyncContext(get_test_db(OWNER))
        self.repository = NoteRepository(session=self.session)

        app.dependency_overrides[get_db] = lambda: self.session

        # Like get_share_db: no user, only the token
        async def share_db(token: str):
            async with as_user(self.session, ""), with_share_token(self.session, token):
                yield self.session

        app.dependency_overrides[get_share_db] = share_db
        self.addCleanup(app.dependency_overrides.clear)

        self.client = await self.enterAsyncContext(
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            )
        )

    def sign_in(self, user: str = OWNER):
        app.dependency_overrides[get_current_user] = lambda: user
        app.dependency_overrides[get_current_username] = lambda: f"{user}-name"

    @asynccontextmanager
    async def signed_in_as(self, user: str):
        """Requests and the test's own queries as another user"""
        self.sign_in(user)
        async with as_user(self.session, user):
            yield
        self.sign_in(OWNER)

    async def create_note(self, content: str = "Groceries\n- milk") -> NoteModel:
        return await self.repository.create_note(NoteEditModel(content=content))

    async def link(self, note_id: UUID | str, access: str = "read") -> dict:
        response = await self.client.post(
            f"/api/note/{note_id}/share", json={"access": access}
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    async def join(self, link: dict) -> httpx.Response:
        return await self.client.post(f"/api{link['path']}/join")


class GetSharedNoteTestCase(SharingTestCase):
    def setUp(self):
        self.sign_in()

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
        link = await self.link(note.note_id)

        response = await self.client.get("/api" + link["path"])

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "title": "Shopping list",
                "content": "Groceries\n- milk",
                "updated_at": note.updated_at.isoformat().replace("+00:00", "Z"),
                "access": "read",
            },
        )
        self.assert_api_headers(response)

    async def test_a_write_link_shows_the_note_too(self):
        note = await self.create_note()
        link = await self.link(note.note_id, "write")

        response = await self.client.get("/api" + link["path"])

        self.assertEqual(response.json()["access"], "write")

    async def test_gives_the_latest_text(self):
        note = await self.create_note("Old text")
        link = await self.link(note.note_id)
        await self.repository.update_note(
            note.note_id, NoteUpdateModel(content="New text")
        )

        response = await self.client.get("/api" + link["path"])

        self.assertEqual(response.json()["content"], "New text")

    async def test_garbage_link(self):
        await self.assert_not_valid("/api/shared/garbage")

    async def test_revoked_link(self):
        note = await self.create_note()
        link = await self.link(note.note_id)
        await self.client.delete(
            f"/api/note/{note.note_id}/share/{link['note_share_id']}"
        )
        await self.assert_not_valid("/api" + link["path"])

    async def test_private_note(self):
        note = await self.create_note()
        link = await self.link(note.note_id)
        await self.client.delete(f"/api/note/{note.note_id}/share")
        await self.assert_not_valid("/api" + link["path"])

    async def test_deleted_note(self):
        note = await self.create_note()
        link = await self.link(note.note_id)
        await self.repository.delete_note(note.note_id)
        await self.assert_not_valid("/api" + link["path"])


class ShareNoteTestCase(SharingTestCase):
    async def test_needs_login(self):
        note = await self.create_note()
        response = await self.client.post(f"/api/note/{note.note_id}/share")
        self.assertEqual(response.status_code, 401)

    async def test_without_a_body_the_link_is_read_only(self):
        # Watchapps and CLIs from before write links
        self.sign_in()
        note = await self.create_note()

        response = await self.client.post(f"/api/note/{note.note_id}/share")

        self.assertEqual(response.status_code, 200)
        link = response.json()
        self.assertEqual(link["access"], "read")
        self.assertIsNone(link["expires_at"])
        # The frontend asks the API about the path it gets
        page = await self.client.get("/api" + link["path"])
        self.assertEqual(page.json()["content"], "Groceries\n- milk")

    async def test_the_same_link_until_revoked(self):
        self.sign_in()
        note = await self.create_note()

        first = await self.link(note.note_id)
        again = await self.link(note.note_id)
        write = await self.link(note.note_id, "write")
        await self.client.delete(
            f"/api/note/{note.note_id}/share/{first['note_share_id']}"
        )
        new = await self.link(note.note_id)

        self.assertEqual(first, again)
        self.assertNotEqual(first["path"], write["path"])
        self.assertNotEqual(first["path"], new["path"])

    async def test_default_is_resolved_to_the_note(self):
        self.sign_in()
        note = await self.create_note()
        await self.repository.set_default_note(note.note_id)

        link = await self.link("default")

        self.assertEqual(link, await self.link(note.note_id))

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

    async def test_lists_links_and_members(self):
        self.sign_in()
        note = await self.create_note()
        read = await self.link(note.note_id)
        write = await self.link(note.note_id, "write")
        async with self.signed_in_as(FRIEND):
            await self.join(write)

        response = await self.client.get(f"/api/note/{note.note_id}/share")

        sharing = response.json()
        self.assertEqual(sharing["links"], [read, write])
        self.assertEqual(
            [m["member_name"] for m in sharing["members"]], ["friend-name"]
        )


class JoinTestCase(SharingTestCase):
    async def asyncSetUp(self) -> None:
        await super().asyncSetUp()
        self.sign_in()
        self.note = await self.create_note("Shared")
        self.write = await self.link(self.note.note_id, "write")

    async def test_needs_login(self):
        app.dependency_overrides.pop(get_current_user)
        app.dependency_overrides.pop(get_current_username)
        response = await self.join(self.write)
        self.assertEqual(response.status_code, 401)

    async def test_the_note_joins_the_members_notes(self):
        async with self.signed_in_as(FRIEND):
            response = await self.join(self.write)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["access"], "write")

            notes = (await self.client.get("/api/note/")).json()
            self.assertEqual(
                [(n["content"], n["access"]) for n in notes], [("Shared", "write")]
            )

    async def test_joining_again_changes_nothing(self):
        async with self.signed_in_as(FRIEND):
            await self.join(self.write)
            response = await self.join(self.write)
            self.assertEqual(response.status_code, 200)
        sharing = (await self.client.get(f"/api/note/{self.note.note_id}/share")).json()
        self.assertEqual(len(sharing["members"]), 1)

    async def test_the_owner_joining_changes_nothing(self):
        response = await self.join(self.write)

        self.assertEqual(response.json()["access"], "owner")
        sharing = (await self.client.get(f"/api/note/{self.note.note_id}/share")).json()
        self.assertEqual(sharing["members"], [])

    async def test_a_read_link_cannot_be_joined(self):
        read = await self.link(self.note.note_id)
        async with self.signed_in_as(FRIEND):
            response = await self.join(read)
            self.assertEqual(response.status_code, 404)
            self.assertEqual((await self.client.get("/api/note/")).json(), [])

    async def test_a_revoked_link_cannot_be_joined(self):
        await self.client.delete(
            f"/api/note/{self.note.note_id}/share/{self.write['note_share_id']}"
        )
        async with self.signed_in_as(FRIEND):
            response = await self.join(self.write)
            self.assertEqual(response.status_code, 404)

    async def test_members_stay_when_their_link_is_revoked(self):
        async with self.signed_in_as(FRIEND):
            await self.join(self.write)
        await self.client.delete(
            f"/api/note/{self.note.note_id}/share/{self.write['note_share_id']}"
        )
        async with self.signed_in_as(FRIEND):
            notes = (await self.client.get("/api/note/")).json()
            self.assertEqual(len(notes), 1)

    async def test_a_member_edits_the_note(self):
        # Through the repository: the route commits, the test's transaction too
        async with self.signed_in_as(FRIEND):
            await self.join(self.write)
            await self.repository.update_note(
                self.note.note_id,
                NoteUpdateModel(content="Shared\n- edited", base_version=1),
            )
        note = await self.repository.get_note_by_id(self.note.note_id)
        self.assertEqual(note.content, "Shared\n- edited")

    async def test_a_member_cannot_manage_the_note(self):
        async with self.signed_in_as(FRIEND):
            await self.join(self.write)
            note_path = f"/api/note/{self.note.note_id}"
            for response in [
                await self.client.delete(note_path),
                await self.client.put(f"{note_path}/default"),
                await self.client.post(f"{note_path}/share"),
                await self.client.get(f"{note_path}/share"),
                await self.client.delete(f"{note_path}/share"),
            ]:
                self.assertEqual(response.status_code, 404, response.request.url)

    async def test_the_owners_default_is_not_the_members(self):
        await self.repository.set_default_note(self.note.note_id)
        async with self.signed_in_as(FRIEND):
            await self.join(self.write)
            default = (await self.client.get("/api/note/default")).json()
            self.assertEqual(default["access"], "owner")
            self.assertNotEqual(default["note_id"], str(self.note.note_id))
        note = await self.repository.get_note_by_id(self.note.note_id)
        self.assertTrue(note.is_default)

    async def test_a_removed_member_loses_the_note(self):
        async with self.signed_in_as(FRIEND):
            await self.join(self.write)
        sharing = (await self.client.get(f"/api/note/{self.note.note_id}/share")).json()
        member_id = sharing["members"][0]["note_member_id"]

        response = await self.client.delete(
            f"/api/note/{self.note.note_id}/member/{member_id}"
        )

        self.assertEqual(response.status_code, 204)
        async with self.signed_in_as(FRIEND):
            self.assertEqual((await self.client.get("/api/note/")).json(), [])
            response = await self.client.get(f"/api/note/{self.note.note_id}")
            self.assertEqual(response.status_code, 404)

    async def test_making_the_note_private_removes_everyone(self):
        async with self.signed_in_as(FRIEND):
            await self.join(self.write)

        response = await self.client.delete(f"/api/note/{self.note.note_id}/share")

        self.assertEqual(response.status_code, 204)
        sharing = (await self.client.get(f"/api/note/{self.note.note_id}/share")).json()
        self.assertEqual(sharing, {"links": [], "members": []})
        async with self.signed_in_as(FRIEND):
            self.assertEqual((await self.client.get("/api/note/")).json(), [])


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
