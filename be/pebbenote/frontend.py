from pathlib import Path

from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.types import Scope

from .config import settings

# Vite puts a hash of the content in these names
IMMUTABLE = "public, max-age=31536000, immutable"

# The token of a shared note is in the URL, keep it from spreading
SHARED_HEADERS = {
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
}


class SPAStaticFiles(StaticFiles):
    """The built frontend, with index.html for the paths of its own router."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            response = await super().get_response(path, scope)
        except HTTPException as e:
            if e.status_code != 404:
                raise
            response = await super().get_response("index.html", scope)
        if path.startswith("assets/") and response.status_code == 200:
            response.headers["Cache-Control"] = IMMUTABLE
        else:
            # index.html names the current assets, check it every time
            response.headers["Cache-Control"] = "no-cache"
        if path.startswith("shared/"):
            response.headers.update(SHARED_HEADERS)
        return response


def mount_frontend(app: FastAPI, directory: Path) -> None:
    app.mount("/", SPAStaticFiles(directory=directory, html=True), name="frontend")


# Without the built frontend (in dev), the links the watch opens on the backend
# go to the frontend's dev server
watch_redirect_router = APIRouter(include_in_schema=False)


@watch_redirect_router.get("/watch")
def redirect_watch_to_frontend(request: Request) -> RedirectResponse:
    query = request.url.query
    return RedirectResponse(
        f"{settings.FRONTEND_URL}/watch" + (f"?{query}" if query else ""),
        headers={"Cache-Control": "no-store"},
    )
