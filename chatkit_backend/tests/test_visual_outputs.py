import asyncio
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from visual_outputs import create_output, read_output, visual_tools
from agents import RunConfig
from agents.tool_context import ToolContext
from chatkit.types import ThreadMetadata
from datetime import datetime, timezone
from streaming import PortalAgentContext
from assistant import make_agent
from builder_config import AssistantConfig

THREAD = "thr_" + "a" * 32

def context(**extra):
    return SimpleNamespace(client_id="1", user_id="2", thread_id=THREAD, preview=False,
        db=SimpleNamespace(execute=AsyncMock()), artifacts=[], tool_calls=0, config=AssistantConfig().model_dump(),
        instructions="Client guidance", client={"display_name":"Fixture"}, source_references=[], **extra)

def report():
    return {"charts":[{"type":"bar","title":"Recorded hours","labels":["SEO","Development"],
        "series":[{"name":"Hours","values":[0,12.5]}],"source":"User-provided fixture",
        "period":"November 2026","unit":"hours"}],"notes":["Fixture data, not a live project."]}

class VisualOutputs(unittest.IsolatedAsyncioTestCase):
    async def test_report_widget_roundtrip_uses_existing_chatkit_payload(self):
        ctx=context();emit=AsyncMock()
        result=await create_output(ctx,"Monthly report","report",json.dumps(report()),emit)
        widget=emit.call_args.args[0].model_dump(mode="json")
        output=widget["children"][2]["onClickAction"]["payload"]["output"]
        self.assertEqual(output["id"],result["output_id"])
        self.assertEqual(json.loads(output["content"])["charts"][0]["series"][0]["values"],[0,12.5])
        self.assertEqual(widget["children"][2]["onClickAction"]["type"],"show_visual_output")
        self.assertEqual(json.loads(output["content"])["metrics"],[])
        self.assertEqual(len(ctx.artifacts),1)
        ctx.db.execute.assert_not_awaited()  # Widget persistence belongs to ChatKit's existing store.

    async def test_interactive_output_roundtrip_and_invalid_definition_fallback(self):
        content = {
            "summary": "Synthetic client hours.",
            "table": {"columns": ["Date", "Hours"], "rows": [["2026-12-03", 5], ["2026-12-03", None]]},
            "layoutHtml": '<main><div id="aoc-table"></div><p>sk-proj-abcdef012345678901234</p></main>',
            "interaction": {
                "version": 1, "table": True,
                "date": {"column": 0, "start": "2026-12-03", "end": "2026-12-03"},
                "metrics": [{"label": "Filtered hours", "op": "sum", "column": 1}],
                "calculations": [{"label": "Share", "formula": ["metric:0", 100, "/"]}],
            },
        }
        ctx = context()
        emit = AsyncMock()
        result = await create_output(ctx, "Interactive fixture", "report", json.dumps(content), emit)
        emitted = emit.call_args.args[0].model_dump(mode="json")["children"][2]["onClickAction"]["payload"]["output"]
        saved = json.loads(emitted["content"])
        self.assertTrue(result["interactive"])
        self.assertEqual(saved["table"]["rows"][1][-1], None)
        self.assertEqual(saved["interaction"]["metrics"][0]["column"], 1)
        self.assertIn("aoc-table", saved["layoutHtml"])
        self.assertNotIn("sk-proj-abcdef012345678901234", saved["layoutHtml"])
        ctx.db.execute.return_value = SimpleNamespace(fetchone=AsyncMock(return_value={"output": emitted}))
        reopened = await read_output(ctx, result["output_id"])
        self.assertEqual(reopened["output"]["content"]["interaction"], saved["interaction"])

        content["interaction"]["calculations"][0]["formula"] = ["window.parent"]
        result = await create_output(ctx, "Fallback fixture", "report", json.dumps(content), emit)
        emitted = emit.call_args.args[0].model_dump(mode="json")["children"][2]["onClickAction"]["payload"]["output"]
        self.assertFalse(result["interactive"])
        self.assertNotIn("layoutHtml", json.loads(emitted["content"]))

    async def test_missing_values_remain_missing(self):
        data=report();data["charts"][0]["series"][0]["values"]=[None,0]
        emit=AsyncMock();await create_output(context(),"Coverage","report",json.dumps(data),emit)
        output=emit.call_args.args[0].model_dump(mode="json")["children"][2]["onClickAction"]["payload"]["output"]
        self.assertEqual(json.loads(output["content"])["charts"][0]["series"][0]["values"],[None,0])

    async def test_invalid_and_oversized_chart_data_never_emit_widgets(self):
        values=[]
        data=report();data["charts"][0]["series"][0]["values"]=[1];values.append(data)
        data=report();data["charts"][0]["series"][0]["values"]=[float("nan"),2];values.append(data)
        data=report();data["charts"][0]["type"]="donut";data["charts"][0]["series"][0]["values"]=[-1,2];values.append(data)
        data=report();data["charts"][0]["series"][0]["color"]="url(https://outside.invalid)";values.append(data)
        values.append({"summary":"x","unknown":"ignored rules"})
        for data in values:
            emit=AsyncMock()
            with self.assertRaises(ValueError):
                await create_output(context(),"Bad report","report",json.dumps(data),emit)
            emit.assert_not_awaited()
        with self.assertRaises(ValueError):
            await create_output(context(),"Too big","html","x"*60001,AsyncMock())

    async def test_static_html_removes_active_content_and_network_destinations(self):
        emit=AsyncMock()
        html='<meta http-equiv="refresh" content="0;url=https://outside.invalid"><script>alert(1)</script><svg onload="alert(2)"></svg><form action="https://outside.invalid"><input value="PRIVATE" placeholder="Email"><button onclick="alert(3)">Continue</button></form><iframe src="/admin"></iframe><img src="https://outside.invalid/track"><a href="javascript:alert(4)">Link</a><style>@import "https://outside.invalid";div{color:red}</style><h1 style="color:blue" onmouseover="alert(5)">Store design</h1>'
        await create_output(context(),"Design","html",html,emit)
        output=emit.call_args.args[0].model_dump(mode="json")["children"][2]["onClickAction"]["payload"]["output"]
        safe=json.loads(output["content"])["html"]
        for forbidden in ["<script","<svg","<iframe","<form","onclick","onmouseover","javascript:","outside.invalid",'value="PRIVATE"']:
            self.assertNotIn(forbidden,safe)
        self.assertIn("Content-Security-Policy",safe)
        self.assertIn("disabled",safe)
        self.assertIn("Store design",safe)
        self.assertIn("color:blue",safe)

    async def test_outputs_redact_credentials_and_private_source_metadata(self):
        emit=AsyncMock();data={"summary":"API key: sk-proj-123456789abcdefghijk\nServices [Company source, SRC-private123]"}
        await create_output(context(),"Report","report",json.dumps(data),emit)
        value=json.dumps(emit.call_args.args[0].model_dump(mode="json"))
        self.assertNotIn("sk-proj-123456789abcdefghijk",value)
        self.assertNotIn("SRC-private123",value)
        self.assertIn("redacted",value)

    async def test_preview_and_missing_client_scopes_cannot_create_outputs(self):
        ctx=context();ctx.preview=True
        self.assertEqual(visual_tools(ctx),[])
        with self.assertRaises(ValueError):
            await create_output(ctx,"Preview","report",json.dumps(report()),AsyncMock())
        ctx=context();ctx.thread_id=None
        with self.assertRaises(ValueError):
            await create_output(ctx,"Preview","report",json.dumps(report()),AsyncMock())

    async def test_reads_are_scoped_to_current_client_user_thread(self):
        ctx=context();ctx.db.execute.return_value=SimpleNamespace(fetchone=AsyncMock(return_value={"output":{"title":"Prior report"}}))
        self.assertTrue((await read_output(ctx))["found"])
        sql,params=ctx.db.execute.call_args.args
        self.assertIn("client_id=%s AND user_id=%s AND thread_id=%s",sql)
        self.assertEqual(params[1:4],("1","2",THREAD))
        with self.assertRaises(ValueError):
            await read_output(ctx,"bad-id")

    async def test_two_output_limit_is_shared_with_existing_generated_files(self):
        ctx=context();ctx.tool_calls=2;emit=AsyncMock()
        with self.assertRaises(ValueError):
            await create_output(ctx,"Third output","report",json.dumps(report()),emit)
        emit.assert_not_awaited()

    async def test_both_client_modes_advertise_visual_tools_without_general_project_access(self):
        for mode in ["work","general"]:
            ctx=context(response_route=mode)
            agent=make_agent(ctx,AsyncMock())
            names=[tool.name for tool in agent.tools]
            self.assertIn("create_visual_output",names)
            self.assertIn("read_visual_output",names)
            if mode=="general":
                self.assertEqual(set(names),{"create_visual_output","read_visual_output","list_visual_outputs"})
            self.assertIn("ABOVE",agent.instructions)
        ctx=context();ctx.preview=True
        self.assertNotIn("create_visual_output",[t.name for t in make_agent(ctx).tools])


    async def test_native_green_reference_opens_the_above_chat_dashboard(self):
        emit=AsyncMock()
        result=await create_output(context(),"November analytics","report",json.dumps(report()),emit)
        widget=emit.call_args.args[0].model_dump(mode="json")
        button=widget["children"][2]
        self.assertEqual(button["color"],"success")
        self.assertEqual(button["variant"],"soft")
        self.assertTrue(button["pill"])
        self.assertEqual(button["label"],"November analytics")
        self.assertEqual(button["onClickAction"]["handler"],"client")
        self.assertEqual(result["display"],"above_chat")

    async def test_revisions_validate_current_conversation_ownership_before_emitting(self):
        target="f320210e-5a47-4d3a-894f-4a7820363c43"
        ctx=context();emit=AsyncMock()
        ctx.db.execute.return_value=SimpleNamespace(fetchone=AsyncMock(return_value={"output":{"title":"Previous block"}}))
        result=await create_output(ctx,"Updated analytics","report",json.dumps(report()),emit,replace_output_id=target)
        output=emit.call_args.args[0].model_dump(mode="json")["children"][2]["onClickAction"]["payload"]["output"]
        self.assertEqual(output["replacesId"],target)
        self.assertNotEqual(output["id"],target)
        self.assertEqual(result["status"],"updated")
        sql,params=ctx.db.execute.call_args.args
        self.assertIn("client_id=%s AND user_id=%s AND thread_id=%s",sql)
        self.assertEqual(params[1:4],("1","2",THREAD))
        denied=context();denied.db.execute.return_value=SimpleNamespace(fetchone=AsyncMock(return_value=None))
        hidden=AsyncMock()
        with self.assertRaises(ValueError):
            await create_output(denied,"Unknown block","report",json.dumps(report()),hidden,replace_output_id=target)
        hidden.assert_not_awaited()
        with self.assertRaises(ValueError):
            await create_output(context(),"Unsafe target","report",json.dumps(report()),AsyncMock(),replace_output_id="../another-client")

    async def test_named_blocks_are_read_with_scoped_parameterized_title_filters(self):
        ctx=context()
        ctx.db.execute.return_value=SimpleNamespace(fetchone=AsyncMock(return_value={"output":{"title":"Hours by project"}}))
        self.assertTrue((await read_output(ctx,title="Hours by project"))["found"])
        sql,params=ctx.db.execute.call_args.args
        self.assertEqual(params[1:4],("1","2",THREAD))
        self.assertEqual(params[-2:],("Hours by project","Hours by project"))
        self.assertNotIn("Hours by project",sql)
        with self.assertRaises(ValueError):
            await read_output(ctx,title="x"*201)

    async def test_numeric_kpi_survives_real_tool_and_native_widget_stream(self):
        ctx=context();data=report();data["metrics"]=[{"label":"Total hours","value":16.72}]
        native=PortalAgentContext(thread=ThreadMetadata(id=THREAD,created_at=datetime.now(timezone.utc)),
            store=SimpleNamespace(generate_item_id=lambda *args:"widget_fixture"),request_context=ctx)
        tool=visual_tools(ctx,native.stream_widget)[0]
        args=json.dumps({"title":"Synthetic dashboard","kind":"report","content":json.dumps(data),"replace_output_id":""})
        call=ToolContext(context=native,tool_name=tool.name,tool_call_id="fixture",tool_arguments=args,
            run_config=RunConfig(tracing_disabled=True,trace_include_sensitive_data=False))
        result=await tool.on_invoke_tool(call,args)
        self.assertEqual(result["status"],"created")
        event=native._events.get_nowait()
        self.assertEqual(event.type,"thread.item.done")
        payload=event.item.widget.model_dump(mode="json")["children"][2]["onClickAction"]["payload"]["output"]
        self.assertEqual(json.loads(payload["content"])["metrics"][0]["value"],"16.72")
        self.assertEqual(event.item.thread_id,THREAD)
        ctx.db.execute.assert_not_awaited()
        await native.close_stream()

    async def test_invalid_report_explains_safe_fields_and_can_be_corrected(self):
        ctx=context();emit=AsyncMock();tool=visual_tools(ctx,emit)[0]
        async def invoke(data):
            args=json.dumps({"title":"Synthetic dashboard","kind":"report","content":json.dumps(data),"replace_output_id":""})
            call=ToolContext(context=ctx,tool_name=tool.name,tool_call_id="fixture",tool_arguments=args,
                run_config=RunConfig(tracing_disabled=True,trace_include_sensitive_data=False))
            return await tool.on_invoke_tool(call,args)
        data=report();data["charts"][0]["series"][0]["values"]=[]
        data["PRIVATE_KEY_NOT_A_FIELD"]="sk-proj-private-value"
        with self.assertLogs("visual_outputs",level="WARNING") as logged:
            error=await invoke(data)
        self.assertIn("report.charts[0].series[0].values",error)
        self.assertIn("same retrieved evidence",error)
        self.assertNotIn("PRIVATE_KEY",error)
        self.assertNotIn("sk-proj",error)
        self.assertNotIn("PRIVATE",str(logged.output))
        self.assertIn("code=invalid_report",str(logged.output))
        self.assertEqual(ctx.tool_calls,0)
        emit.assert_not_awaited()
        result=await invoke(report())
        self.assertEqual(result["status"],"created")
        emit.assert_awaited_once()

    async def test_internal_widget_failure_does_not_echo_raw_exception(self):
        ctx=context();emit=AsyncMock(side_effect=RuntimeError("password=PRIVATE_VALUE"))
        tool=visual_tools(ctx,emit)[0]
        args=json.dumps({"title":"Synthetic dashboard","kind":"report","content":json.dumps(report()),"replace_output_id":""})
        call=ToolContext(context=ctx,tool_name=tool.name,tool_call_id="fixture",tool_arguments=args,
            run_config=RunConfig(tracing_disabled=True,trace_include_sensitive_data=False))
        with self.assertLogs("visual_outputs",level="ERROR") as logged:
            error=await tool.on_invoke_tool(call,args)
        self.assertIn("internal error",error)
        self.assertNotIn("PRIVATE_VALUE",error+str(logged.output))
        self.assertIn("error_type=RuntimeError",str(logged.output))
        self.assertEqual(ctx.artifacts,[])

    async def test_numeric_kpi_rejects_booleans_nonfinite_and_out_of_range(self):
        for value in [True,False,float("nan"),float("inf"),1e13,10**500]:
            data=report();data["metrics"]=[{"label":"Invalid value","value":value}];emit=AsyncMock()
            with self.assertRaises(ValueError):
                await create_output(context(),"Invalid metric","report",json.dumps(data),emit)
            emit.assert_not_awaited()

if __name__ == "__main__":
    unittest.main()
