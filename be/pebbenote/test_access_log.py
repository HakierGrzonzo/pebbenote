from unittest import TestCase

from starlette.applications import Starlette
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.testclient import TestClient

from .access_log import AccessLogMiddleware


async def hello(request):
    return PlainTextResponse("hello", status_code=201)


async def broken(request):
    raise RuntimeError("broken")


app = Starlette(routes=[Route("/hello", hello), Route("/broken", broken)])
app.add_middleware(AccessLogMiddleware)


class AccessLogTestCase(TestCase):
    def request(self, path: str, **headers):
        client = TestClient(app, raise_server_exceptions=False)
        with self.assertLogs("pebbenote.access", "INFO") as logs:
            client.get(path, headers=headers)
        self.assertEqual(len(logs.records), 1)
        return logs.records[0]

    def test_fields(self):
        record = self.request("/hello?secret=1", **{"User-Agent": "Pebble/1.0"})
        self.assertEqual(getattr(record, "client.address"), "testclient")
        self.assertEqual(getattr(record, "http.request.method"), "GET")
        self.assertEqual(getattr(record, "url.path"), "/hello")
        self.assertEqual(getattr(record, "http.response.status_code"), 201)
        self.assertEqual(getattr(record, "user_agent.original"), "Pebble/1.0")
        self.assertEqual(record.getMessage(), 'testclient - "GET /hello" 201')

    def test_failed_request_is_500(self):
        record = self.request("/broken")
        self.assertEqual(getattr(record, "http.response.status_code"), 500)
