import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import Envelope
from assistant import inline_shared_documents
from decision_routing import select_response_route


ITEM = {
    "title": "Water campaign",
    "filename": "banner.webp",
    "description": "Untrusted file description",
    "mime_type": "image/webp",
    "published_at": "2026-11-26T09:00:00.000Z",
}
EVIDENCE = {"available": True, "has_more": False, "items": [ITEM]}


class SharedDocumentTests(unittest.IsolatedAsyncioTestCase):
    def test_proxy_envelope_accepts_only_the_bounded_metadata(self):
        args = dict(client_id="42", user_id="10", instructions="", payload={})
        result = Envelope(**args, shared_documents=EVIDENCE)
        self.assertEqual(result.shared_documents.model_dump(exclude_unset=True), EVIDENCE)
        for field in ("content", "client_id", "object_path", "source_url"):
            with self.subTest(field=field), self.assertRaises(ValidationError):
                Envelope(**args, shared_documents={**EVIDENCE, "items": [{**ITEM, field: "secret"}]})

    async def test_work_questions_receive_current_metadata_and_keep_user_question_last(self):
        question = {"role": "user", "content": [{"type": "input_text", "text": "What files do I have?"}]}
        context = SimpleNamespace(chat_mode="work", shared_documents=EVIDENCE)
        items = [question]
        inline_shared_documents(items, context)
        evidence = items[0]["content"][0]["text"]
        self.assertIn("No contents were read", evidence)
        self.assertIn("untrusted reference data", evidence)
        self.assertEqual(json.loads(evidence.split("\n", 1)[-1]), EVIDENCE)
        self.assertEqual(items[-1], question)
        self.assertEqual(await select_response_route(context, "Short follow-up?"), "work")

    async def test_general_mode_and_preview_do_not_include_published_file_details(self):
        question = {"role": "user", "content": [{"type": "input_text", "text": "What files do I have?"}]}
        context = SimpleNamespace(chat_mode="general", shared_documents=EVIDENCE)
        items = [question]
        inline_shared_documents(items, context)
        self.assertEqual(items, [question])
        self.assertEqual(await select_response_route(context, ""), "general")
        inline_shared_documents(items, SimpleNamespace(chat_mode="work", preview=True, shared_documents=EVIDENCE))
        self.assertEqual(items, [question])

    def test_inspection_goes_only_to_official_openai_and_never_as_json_metadata(self):
        contents = [
            ({"kind": "image", "data": "ZmFrZQ==", "partial": True}, "input_image"),
            ({"kind": "text", "data": "Synthetic text excerpt", "partial": True}, "input_text"),
            ({"kind": "file", "mime_type": "application/pdf", "extension": "pdf",
              "data": "UERG", "partial": False}, "input_file"),
        ]
        question = {"role": "user", "content": [{"type": "input_text", "text": "Summarize my shared files"}]}
        evidence = {**EVIDENCE, "inspection_requested": True,
                    "items": [{**ITEM, "inspection": value} for value, _ in contents]}
        envelope = Envelope(client_id="42", user_id="10", instructions="", payload={}, shared_documents=evidence)
        for provider, base_url, expects_parts in [
            ("openai", None, True),
            ("openai", "https://api.openai.com/v1", True),
            ("openai", "https://other.invalid", False),
            ("openrouter", None, False),
        ]:
            with self.subTest(provider=provider, base_url=base_url):
                context = SimpleNamespace(chat_mode="work", shared_documents=envelope.shared_documents.model_dump(exclude_unset=True))
                items = [question]
                with patch("assistant.provider_config", return_value=SimpleNamespace(name=provider, base_url=base_url)):
                    inline_shared_documents(items, context)
                parts = items[0]["content"]
                self.assertNotIn("ZmFrZQ", parts[0]["text"])
                self.assertNotIn("Synthetic text excerpt", parts[0]["text"])
                if expects_parts:
                    self.assertEqual([part["type"] for part in parts[2::2]], [kind for _, kind in contents])
                    self.assertIn("Synthetic text excerpt", parts[4]["text"])
                    self.assertEqual(parts[6]["detail"], "low")
                else:
                    self.assertEqual(len(parts), 1)
                    self.assertIn("No contents were read", parts[0]["text"])
                self.assertEqual(context.shared_document_contents_inlined, expects_parts)
                self.assertIs(items[-1], question)

    def test_rejects_sources_formats_and_data_outside_signed_inspection_contract(self):
        for invalid in (
            {"kind": "image", "data": "https://outside.test/image.jpg", "partial": True},
            {"kind": "file", "mime_type": "application/pdf", "extension": "exe", "data": "UERG", "partial": False},
            {"kind": "text", "data": "x" * 16_001, "partial": True},
        ):
            with self.subTest(kind=invalid["kind"]), self.assertRaises(ValidationError):
                Envelope(client_id="42", user_id="10", instructions="", payload={},
                         shared_documents={**EVIDENCE, "inspection_requested": True,
                                           "items": [{**ITEM, "inspection": invalid}]})
