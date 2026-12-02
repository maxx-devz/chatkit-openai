import hashlib
import hmac
import json
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from hubstaff_reads import project_read_tools, read_project, bridge_origin

def context(**changes):
    values=dict(client_id="1",user_id="2",chat_mode="work",preview=False,portal_origin="http://127.0.0.1:3000",
        client={"display_name":"Fixture","hubstaff_project_url":"https://tasks.hubstaff.com/app/organizations/1/projects/7"},
        config={},instructions="",response_route="hubstaff")
    values.update(changes)
    return SimpleNamespace(**values)

class ReadTests(unittest.IsolatedAsyncioTestCase):
    def test_work_tools_are_available_without_snapshot_and_never_let_model_choose_a_project(self):
        tools=project_read_tools(context())
        self.assertEqual({tool.name for tool in tools},{"read_hubstaff_time","read_hubstaff_budget_history","read_hubstaff_task","read_hubstaff_project_overview"})
        for tool in tools:
            params=tool.params_json_schema["properties"]
            for forbidden in ("project_id","client_id","user_id","url","api_key","headers"):
                self.assertNotIn(forbidden,params)
        self.assertEqual(project_read_tools(context(chat_mode="general")),[])
        self.assertEqual(project_read_tools(context(preview=True)),[])

    async def test_bridge_signs_only_server_scope_and_uses_the_authenticated_portal_origin(self):
        response=SimpleNamespace(status_code=200,content=b"{}",json=lambda:{"available":True,"daily":[]})
        client=SimpleNamespace(post=AsyncMock(return_value=response))
        manager=AsyncMock()
        manager.__aenter__.return_value=client
        with patch.dict(os.environ,{"CHATKIT_BACKEND_SECRET":"fixture-secret-"*4,"PORTAL_ORIGIN":"","BETTER_AUTH_URL":""}),patch("hubstaff_reads.httpx.AsyncClient",return_value=manager):
            result=await read_project(context(),"daily_time",start="2026-11-01",stop="2026-11-30")
        self.assertTrue(result["available"])
        args,kw=client.post.call_args
        self.assertEqual(args[0],"http://127.0.0.1:3000/api/chatkit/hubstaff/read")
        body=kw["content"];payload=json.loads(body)
        self.assertEqual(payload["clientId"],"1");self.assertEqual(payload["userId"],"2")
        timestamp=kw["headers"]["x-aoc-tool-timestamp"]
        expected=hmac.new(("fixture-secret-"*4).encode(),b"aoc-hubstaff-read-v1\n"+timestamp.encode()+b"\n"+body,hashlib.sha256).hexdigest()
        self.assertEqual(kw["headers"]["x-aoc-tool-signature"],expected)

    async def test_limits_and_wrong_origins_do_not_make_network_calls(self):
        with patch.dict(os.environ,{"PORTAL_ORIGIN":"https://other.example"}):
            with self.assertRaises(ValueError):bridge_origin(context())
        with patch("hubstaff_reads.httpx.AsyncClient") as client:
            self.assertFalse((await read_project(context(chat_mode="general"),"overview"))["available"])
            self.assertFalse((await read_project(context(hubstaff_read_calls=10),"overview"))["available"])
            client.assert_not_called()

    def test_unexpected_work_wording_keeps_tools_and_general_chat_does_not(self):
        from assistant import make_agent
        with patch("assistant.agent_model",return_value="fixture"),patch("assistant.agent_model_settings",return_value={}),patch("assistant.visual_tools",return_value=[]),patch("assistant.generation_tools",return_value=[]),patch("assistant.client_library_tools",return_value=[]),patch("assistant.website_tools",return_value=[]),patch("assistant.hubstaff_tools",return_value=[]),patch("assistant.project_index_tools",return_value=[]):
            agent=make_agent(context(response_route="general"))
            self.assertIn("read_hubstaff_time",{tool.name for tool in agent.tools})
            general=make_agent(context(response_route="general",chat_mode="general"))
            self.assertEqual(general.tools,[])
