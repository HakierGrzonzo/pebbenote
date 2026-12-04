from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, patch
from uuid import UUID

import httpx

from pebbenote import app
from pebbenote.auth import get_current_user
from pebbenote.db import get_db
from pebbenote.tables import ActionStatus, utc_now

from .action_service import NoteActionService
from .schemas import ActionModel

NOTE_ID = UUID("00000000-0000-0000-0000-00000000000a")
ACTION_ID = UUID("00000000-0000-0000-0000-00000000000b")
EARLIER_ID = UUID("00000000-0000-0000-0000-00000000000c")


class ApplyActionTestCase(IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        now = utc_now()
        self.action = ActionModel(
            note_action_id=ACTION_ID,
            note_id=NOTE_ID,
            action="add milk",
            status=ActionStatus.pending,
            created_at=now,
            updated_at=now,
        )
        self.service = AsyncMock(spec=NoteActionService)
        self.session = AsyncMock()

        app.dependency_overrides[NoteActionService] = lambda: self.service
        app.dependency_overrides[get_db] = lambda: self.session
        app.dependency_overrides[get_current_user] = lambda: "a user"
        self.addCleanup(app.dependency_overrides.clear)

        self.kiq = self.enterContext(
            patch("pebbenote.actions.router.apply_action_task.kiq", AsyncMock())
        )
        # The worker has its own connection, it must see the action
        self.kiq.side_effect = lambda **_: self.session.commit.assert_awaited_once()
        self.client = await self.enterAsyncContext(
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            )
        )

    async def post(self) -> httpx.Response:
        return await self.client.post(
            "/api/action/", json={"note_id": "default", "action": "add milk"}
        )

    async def test_queues_the_action_and_answers_at_once(self):
        self.service.enqueue_action.return_value = (self.action, ACTION_ID)

        response = await self.post()

        self.assertEqual(response.status_code, 202, response.text)
        self.assertEqual(response.json()["action"]["note_action_id"], str(ACTION_ID))
        self.assertEqual(response.headers["Location"], f"/api/note/{NOTE_ID}")
        self.kiq.assert_awaited_once_with(action_id=str(ACTION_ID), owner="a user")

    async def test_starts_a_lost_head_of_the_queue(self):
        self.service.enqueue_action.return_value = (self.action, EARLIER_ID)

        response = await self.post()

        self.assertEqual(response.status_code, 202, response.text)
        self.kiq.assert_awaited_once_with(action_id=str(EARLIER_ID), owner="a user")

    async def test_leaves_an_action_behind_others_to_the_queue(self):
        self.service.enqueue_action.return_value = (self.action, None)

        response = await self.post()

        self.assertEqual(response.status_code, 202, response.text)
        self.session.commit.assert_awaited_once()
        self.kiq.assert_not_awaited()
