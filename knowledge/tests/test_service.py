"""Run from knowledge/:  python -m unittest discover tests     (no network, no keys needed)"""
import time
import unittest
from types import SimpleNamespace as NS
from unittest.mock import MagicMock, patch

import setup_env  # noqa: F401
from fastapi.testclient import TestClient  # noqa: E402

import ai  # noqa: E402
import config  # noqa: E402
import db  # noqa: E402
import server  # noqa: E402

http = TestClient(server.app)
KEY = {"X-Knowledge-Key": "secret"}


class Access(unittest.TestCase):
    def test_health_needs_no_key_and_no_database(self):
        self.assertEqual(http.get("/health").status_code, 200)

    def test_internal_routes_need_the_key(self):
        self.assertEqual(http.get("/internal/status").status_code, 401)
        self.assertEqual(http.get("/internal/status", headers={"X-Knowledge-Key": "wrong"}).status_code, 401)
        self.assertEqual(http.get("/internal/status", headers={"X-Knowledge-Key": "é".encode()}).status_code, 401)

    def test_no_key_configured_refuses_everyone(self):
        with patch.object(config, "API_KEY", ""):
            self.assertEqual(http.get("/internal/status", headers={"X-Knowledge-Key": ""}).status_code, 503)

    def test_docs_are_off(self):
        for path in ("/docs", "/redoc", "/openapi.json"):
            self.assertEqual(http.get(path).status_code, 404)


class Status(unittest.TestCase):
    def setUp(self):
        patcher = patch("index.passage_count", return_value=40)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_reports_counts(self):
        with patch("db.document_counts", return_value={"waiting": 0, "processing": 0, "indexed": 3, "failed": 1}):
            body = http.get("/internal/status", headers=KEY).json()
        self.assertEqual(body["database"], {"ok": True, "table": "kb_documents",
                                            "documents": {"waiting": 0, "processing": 0, "indexed": 3, "failed": 1}})
        self.assertEqual(body["index"], {"ok": True, "passages": 40})
        self.assertTrue(body["ai"]["ok"])

    def test_says_when_the_migration_was_not_run(self):
        with patch("db.document_counts", side_effect=db.MissingTable('relation "kb_documents" does not exist')):
            response = http.get("/internal/status", headers=KEY)
        self.assertEqual(response.status_code, 200)
        self.assertIn("002_knowledge.sql", response.json()["database"]["error"])

    def test_a_slow_database_does_not_hold_up_the_answer(self):
        with patch.object(server, "CHECK_SECONDS", 0.05), patch("db.document_counts", side_effect=lambda: time.sleep(0.3)):
            body = http.get("/internal/status", headers=KEY).json()
        self.assertEqual(body["database"], {"ok": False, "error": "The database did not answer."})

    def test_says_when_the_search_index_is_down(self):
        with patch("db.document_counts", return_value={}), patch("index.passage_count", side_effect=ConnectionError("refused")), \
                patch.object(config, "QDRANT_URL", "http://qdrant"):
            body = http.get("/internal/status", headers=KEY).json()
        self.assertEqual(body["index"], {"ok": False, "error": "The search index (Qdrant) did not answer."})
        self.assertTrue(body["database"]["ok"])


class UsageLog(unittest.TestCase):
    def setUp(self):
        self.insert = MagicMock()
        self.gemini = MagicMock()
        for target, value in (("db.insert", self.insert), ("ai._client", lambda _embeddings: self.gemini)):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def logged(self) -> dict:
        self.assertEqual(self.insert.call_args.args[0], "ai_usage")
        return self.insert.call_args.args[1]

    def test_text_call(self):
        self.gemini.models.generate_content.return_value = NS(text="OK", usage_metadata=NS(
            prompt_token_count=1_000_000, tool_use_prompt_token_count=None, candidates_token_count=60_000,
            thoughts_token_count=40_000, cached_content_token_count=400_000))
        _, usage = ai.generate("hi", purpose="answer", model="gemini-3.1-flash-lite", prompt_version="v1", ref="doc-1")
        self.assertTrue(usage.saved.result(5))
        row = self.logged()
        # 0.6M at 0.25 + 0.4M cached at 0.025 + 0.1M output at 1.50
        self.assertEqual(row["cost_usd"], 0.31)
        self.assertEqual((row["input_tokens"], row["output_tokens"], row["ok"], row["ref"]), (1_000_000, 100_000, True, "doc-1"))

    def test_embedding_call_is_one_row(self):
        self.gemini.models.embed_content.return_value = NS(embeddings=[NS(values=[0.1, 0.2], statistics=NS(token_count=500_000))])
        vectors, usage = ai.embed(["a", "b"], purpose="embed", task_type="RETRIEVAL_DOCUMENT", dims=2)
        self.assertTrue(usage.saved.result(5))
        self.assertEqual(len(vectors), 2)
        self.assertEqual((self.logged()["input_tokens"], self.logged()["cost_usd"]), (1_000_000, 0.15))
        self.insert.assert_called_once()

    def test_failed_call_is_logged_and_still_raises(self):
        self.gemini.models.generate_content.side_effect = RuntimeError("quota")
        with self.assertRaises(RuntimeError):
            ai.generate("hi", purpose="answer", model="gemini-3.1-flash-lite")
        ai._writer.submit(lambda: None).result(5)
        row = self.logged()
        self.assertEqual((row["ok"], row["error"], row["cost_usd"]), (False, "quota", None))

    def test_a_logging_failure_does_not_break_the_call(self):
        self.insert.side_effect = RuntimeError("database down")
        self.gemini.models.generate_content.return_value = NS(text="OK", usage_metadata=None)
        with self.assertLogs("knowledge.ai", "ERROR"):
            response, usage = ai.generate("hi", purpose="answer", model="gemini-3.1-flash-lite")
            self.assertFalse(usage.saved.result(5))
        self.assertEqual(response.text, "OK")

    def test_prices(self):
        self.assertEqual(ai.cost_usd("gemini-3.5-flash", 1_000_000, location="asia-south1"), 1.65)
        self.assertEqual(ai.cost_usd("gemini-embedding-001", 1_000_000, location="asia-south1"), 0.15)
        self.assertIsNone(ai.cost_usd("some-new-model", 10))


if __name__ == "__main__":
    unittest.main()
