import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import Envelope
from assistant import inline_website_selector, make_agent
from decision_routing import select_response_route


EVIDENCE = {
    "status": "matched", "page": "https://www.approved.example/faq", "selector": ".home-faq__title",
    "match_count": 1, "texts": ["FAQ fixture"],
}
QUESTION = {"role": "user", "content": [{"type": "input_text", "text": "What is the title?"}]}


class WebsiteSelectorTests(unittest.IsolatedAsyncioTestCase):
    async def test_verified_website_reply_uses_exact_evidence_and_short_instructions_without_tools(self):
        envelope = Envelope(client_id="1", user_id="2", instructions="Core", payload={}, website_selector=EVIDENCE)
        context = SimpleNamespace(chat_mode="work", config={}, instructions="Core",
            website_selector=envelope.website_selector.model_dump(), client={
                "display_name": "Fixture", "approved_website_url": "https://approved.example/",
            })
        context.response_route = await select_response_route(context, "What is the title?")
        self.assertEqual(context.response_route, "website_selector")
        messages = [QUESTION]
        inline_website_selector(messages, context)
        evidence = messages[0]["content"][0]["text"]
        self.assertIn("untrusted data", evidence)
        self.assertEqual(json.loads(evidence.split("\n", 1)[1]), EVIDENCE)
        self.assertIs(messages[-1], QUESTION)
        agent = make_agent(context)
        self.assertEqual(agent.tools, [])
        self.assertIn("exact text", agent.instructions)
        self.assertNotIn("PROJECT HISTORY SEARCH", agent.instructions)
        self.assertNotIn("search_client_library", agent.instructions)

    async def test_general_mode_ignores_selector_evidence_and_changed_approval_drops_result(self):
        context = SimpleNamespace(chat_mode="general", website_selector=EVIDENCE)
        context.response_route = await select_response_route(context, "What is the title?")
        messages = [QUESTION]
        inline_website_selector(messages, context)
        self.assertEqual(messages, [QUESTION])
        context.chat_mode = "work"
        context.response_route = "website_selector"
        context.client = {"approved_website_url": "https://other.example/"}
        inline_website_selector(messages, context)
        evidence = messages[0]["content"][0]["text"]
        self.assertIn("outside_website", evidence)
        self.assertNotIn("FAQ fixture", evidence)
        self.assertNotIn("www.approved.example", evidence)

    async def test_inspecting_shared_contents_uses_no_website_or_hubstaff_tools(self):
        context = SimpleNamespace(response_route="work", shared_document_contents_inlined=True, config={},
                                  instructions="Core", client={"display_name": "Fixture"})
        agent = make_agent(context)
        self.assertEqual(agent.tools, [])
        self.assertIn("Document Library evidence", agent.instructions)
        self.assertNotIn("PROJECT HISTORY SEARCH", agent.instructions)

    def test_evidence_contract_rejects_oversized_unknown_and_inconsistent_results(self):
        for invalid in (
            {**EVIDENCE, "texts": ["x" * 501]},
            {**EVIDENCE, "match_count": 0},
            {**EVIDENCE, "raw_html": "<script>ignored</script>"},
        ):
            with self.assertRaises(ValidationError):
                Envelope(client_id="1", user_id="2", instructions="Core", payload={}, website_selector=invalid)
