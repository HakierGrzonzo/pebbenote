from fastapi import APIRouter, Request, Response, status
from fastapi.responses import JSONResponse, RedirectResponse

from pebbenote.config import settings
from pebbenote.notes.exceptions import NoteDoesNotExist

from .dependencies import CurrentShareLink, SharedNoteRepository
from .exceptions import InvalidShareLink
from .schemas import SharedNoteModel

# No login, the signed link in the path is what gives access
shared_api_router = APIRouter(prefix="/shared", tags=["Sharing"])

# Links are /shared/{token} on the backend's URL. The web frontend shows them,
# from the same origin when the backend serves it. Without it, as in dev, they
# go to where the dev server runs.
shared_redirect_router = APIRouter(prefix="/shared", include_in_schema=False)

API_HEADERS = {
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
}


@shared_api_router.get(
    "/{token}",
    responses={status.HTTP_404_NOT_FOUND: {"description": "Link not valid"}},
)
async def get_shared_note(
    response: Response,
    link: CurrentShareLink,
    repository: SharedNoteRepository,
) -> SharedNoteModel:
    """The note a share link points to, as it is now"""
    try:
        note = await repository.get_note_by_id(link.note_id)
    except NoteDoesNotExist as e:
        raise InvalidShareLink from e
    response.headers.update(API_HEADERS)
    return SharedNoteModel(
        title=note.title, content=note.content, updated_at=note.updated_at
    )


@shared_redirect_router.get("/{token}")
def redirect_to_frontend(token: str) -> RedirectResponse:
    # The frontend checks the token, a redirect doesn't need to
    return RedirectResponse(
        f"{settings.FRONTEND_URL}/shared/{token}",
        headers={"Referrer-Policy": "no-referrer", "Cache-Control": "no-store"},
    )


async def invalid_share_link_handler(
    request: Request, exc: InvalidShareLink
) -> JSONResponse:
    """The same answer whatever is wrong with the link"""
    return JSONResponse(
        status_code=status.HTTP_404_NOT_FOUND,
        content={"detail": "Share link is not valid"},
        headers=API_HEADERS,
    )
