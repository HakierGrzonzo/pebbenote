import tempfile
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from .config import settings
from .frontend import (
    IMMUTABLE,
    SHARED_HEADERS,
    mount_frontend,
    watch_redirect_router,
)


class FrontendTestCase(TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        directory = Path(tmp.name)
        (directory / "index.html").write_text("<html>app</html>")
        (directory / "assets").mkdir()
        (directory / "assets" / "index-abc.js").write_text("console.log(1)")

        app = FastAPI()

        @app.get("/note/")
        def list_notes():
            return {"notes": []}

        mount_frontend(app, directory)
        self.client = TestClient(app)

    def test_routes_of_the_frontend_get_index(self):
        for path in ["/", "/notes/abc", "/auth/callback", "/signed-out", "/shared/x"]:
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.text, "<html>app</html>")
                self.assertEqual(response.headers["Cache-Control"], "no-cache")

    def test_assets_are_cached(self):
        response = self.client.get("/assets/index-abc.js")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.text, "console.log(1)")
        self.assertEqual(response.headers["Cache-Control"], IMMUTABLE)

    def test_api_routes_come_first(self):
        response = self.client.get("/note/")
        self.assertEqual(response.json(), {"notes": []})

    def test_shared_notes_keep_their_link_private(self):
        response = self.client.get("/shared/a.b.c")
        self.assertEqual(response.text, "<html>app</html>")
        for name, value in SHARED_HEADERS.items():
            self.assertEqual(response.headers[name], value)

    def test_other_pages_are_not_hidden(self):
        response = self.client.get("/notes/abc")
        self.assertNotIn("X-Robots-Tag", response.headers)


class WatchRedirectTestCase(TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(watch_redirect_router)
        self.client = TestClient(app, follow_redirects=False)

    def test_goes_to_the_frontend_with_the_code(self):
        for query, location in [
            ("?user_code=ABCD-EFGH", "http://localhost:5173/watch?user_code=ABCD-EFGH"),
            ("", "http://localhost:5173/watch"),
        ]:
            with (
                self.subTest(query=query),
                patch.object(settings, "FRONTEND_URL", "http://localhost:5173"),
            ):
                response = self.client.get(f"/watch{query}")

                self.assertEqual(response.status_code, 307)
                self.assertEqual(response.headers["Location"], location)
                self.assertEqual(response.headers["Cache-Control"], "no-store")
