from datetime import UTC
from pathlib import Path

from fastapi import APIRouter, Request, status
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates

from pebbenote.notes.exceptions import NoteDoesNotExist

from .dependencies import CurrentShareLink, SharedNoteRepository
from .exceptions import InvalidShareLink

# Opened in a browser by people without an account, so not behind the login
# and not in the schema the API clients are generated from
shared_router = APIRouter(prefix="/shared", include_in_schema=False)

# Escapes what it puts into .html templates
templates = Jinja2Templates(directory=Path(__file__).parent / "templates")

HEADERS = {
    "Cache-Control": "no-store",
    # The URL is all it takes to read the note, keep it from spreading
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
}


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
) -> HTMLResponse:
    """The same page whatever is wrong with the link"""
    return templates.TemplateResponse(
        request,
        "unavailable.html",
        status_code=status.HTTP_404_NOT_FOUND,
        headers=HEADERS,
    )
