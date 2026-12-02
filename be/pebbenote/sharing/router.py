from datetime import UTC
from pathlib import Path

from fastapi import APIRouter, Request, Response, status
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.templating import Jinja2Templates

from pebbenote.notes.exceptions import NoteDoesNotExist

from .dependencies import CurrentShareLink, SharedNoteRepository
from .exceptions import InvalidShareLink
from .schemas import SharedNoteModel

# Opened in a browser by people without an account, so not behind the login
# and not in the schema the API clients are generated from
shared_router = APIRouter(prefix="/shared", include_in_schema=False)

# Escapes what it puts into .html templates
# No login either, the signed link in the path is what gives access
shared_api_router = APIRouter(prefix="/shared", tags=["Sharing"])

templates = Jinja2Templates(directory=Path(__file__).parent / "templates")

HEADERS = {
    "Cache-Control": "no-store",
    # The URL is all it takes to read the note, keep it from spreading
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
}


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


@shared_router.get("/{token}", response_class=HTMLResponse)
async def view_shared_note(
    request: Request,
    link: CurrentShareLink,
    repository: SharedNoteRepository,
) -> HTMLResponse:
    try:
        note = await repository.get_note_by_id(link.note_id)
    except NoteDoesNotExist as e:
        raise InvalidShareLink from e

    return templates.TemplateResponse(
        request, "note.html", {"note": note, "utc": UTC}, headers=HEADERS
    )


async def invalid_share_link_handler(
    request: Request, exc: InvalidShareLink
) -> Response:
    """The same answer whatever is wrong with the link"""
    if request.url.path.startswith("/api/"):
        return JSONResponse(
            status_code=status.HTTP_404_NOT_FOUND,
            content={"detail": "Share link is not valid"},
            headers=API_HEADERS,
        )
    return templates.TemplateResponse(
        request,
        "unavailable.html",
        status_code=status.HTTP_404_NOT_FOUND,
        headers=HEADERS,
    )
