from typing import Annotated

from fastapi import APIRouter, Depends, Response, status

from pebbenote.actions.action_service import NoteActionService
from pebbenote.actions.schemas import ActionAcceptedModel, ActionEditModel
from pebbenote.actions.tasks import apply_action_task
from pebbenote.auth import CurrentUser
from pebbenote.db import DbSession

action_router = APIRouter(prefix="/action", tags=["Actions"])


@action_router.post(
    "/",
    status_code=status.HTTP_202_ACCEPTED,
    response_description="Queued, the note changes once it is applied",
)
async def apply_action(
    service: Annotated[NoteActionService, Depends()],
    session: DbSession,
    user: CurrentUser,
    payload: ActionEditModel,
    response: Response,
) -> ActionAcceptedModel:
    action, start_id = await service.enqueue_action(payload)
    # The worker uses its own connection, so the action must be visible first
    await session.commit()

    # An action behind others is started by the one before it
    if start_id is not None:
        await apply_action_task.kiq(action_id=str(start_id), owner=user)

    response.headers["Location"] = f"/api/note/{action.note_id}"
    return ActionAcceptedModel(action=action)
