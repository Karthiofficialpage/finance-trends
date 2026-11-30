import json
import logging

from app.core.logging import JsonFormatter


def _record(**extra: object) -> logging.LogRecord:
    record = logging.makeLogRecord({"name": "app.test", "levelno": logging.WARNING, "levelname": "WARNING"})
    record.msg, record.args = "hello %s", ("world",)
    for key, value in extra.items():
        setattr(record, key, value)
    return record


def test_json_line_has_core_fields_and_extras() -> None:
    entry = json.loads(JsonFormatter().format(_record(status=404, query=None)))
    assert entry["level"] == "warning"
    assert entry["service"] == "api"
    assert entry["logger"] == "app.test"
    assert entry["msg"] == "hello world"
    assert entry["status"] == 404
    assert "query" not in entry  # None extras are dropped
    assert entry["ts"].endswith("Z")


def test_exception_is_one_line_with_stack() -> None:
    try:
        raise ValueError("boom")
    except ValueError:
        import sys

        record = _record()
        record.exc_info = sys.exc_info()
    line = JsonFormatter().format(record)
    assert "\n" not in line
    entry = json.loads(line)
    assert entry["error"]["type"] == "ValueError"
    assert "boom" in entry["error"]["stack"]
