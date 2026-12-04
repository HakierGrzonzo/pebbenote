import json
import logging
import weakref
from unittest import TestCase

from .telemetry import DropWebsocketAttribute, JsonBodyFormatter


class Connection:
    pass


def make_record(msg: str, *args, **extra) -> logging.LogRecord:
    record = logging.LogRecord("test", logging.INFO, __file__, 1, msg, args, None)
    record.__dict__.update(extra)
    return record


class DropWebsocketAttributeTestCase(TestCase):
    def test_drops_the_proxy(self):
        connection = Connection()
        record = make_record("connection open", websocket=weakref.proxy(connection))
        exported = DropWebsocketAttribute().filter(record)
        self.assertIsInstance(exported, logging.LogRecord)
        self.assertFalse(hasattr(exported, "websocket"))
        self.assertEqual(exported.getMessage(), "connection open")
        # Other handlers still get the original record
        self.assertTrue(hasattr(record, "websocket"))

    def test_keeps_other_records(self):
        record = make_record("hello", user="alice")
        self.assertTrue(DropWebsocketAttribute().filter(record))
        self.assertEqual(record.user, "alice")


class JsonBodyFormatterTestCase(TestCase):
    def test_formats_args(self):
        record = make_record('%s - "%s %s"', "1.2.3.4:0", "GET", "/api/note/default")
        body = json.loads(JsonBodyFormatter().format(record))
        self.assertEqual(body, {"message": '1.2.3.4:0 - "GET /api/note/default"'})

    def test_quotes_and_newlines(self):
        message = 'say "hi"\nand {bye}'
        body = json.loads(JsonBodyFormatter().format(make_record(message)))
        self.assertEqual(body["message"], message)
