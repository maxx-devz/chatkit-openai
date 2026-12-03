import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { interactiveOutput } from "./interactive-report-fixture.mjs";
import { addInteractiveReport, interactiveReportDocument, validInteractiveReport } from "../lib/interactive-report.js";
import { adminVisualTool, parseAdminVisual, ADMIN_VISUAL_TOOL } from "../lib/admin-assistant-visuals.js";
import { createAdminSavedOutputs } from "../lib/admin-saved-outputs.js";
import { validOutput } from "../lib/assistant-output-format.js";

test("interactive definitions are bounded and limited to approved local operations", () => {
  assert.ok(validInteractiveReport(interactiveOutput.content));
  for (const mutate of [
    value => { value.interaction.filters[0].column = 80; },
    value => { value.interaction.fetch = "/api/private"; },
    value => { value.interaction.calculations[0].formula.push("window.parent"); },
    value => { value.interaction.calculations[0].formula = ["metric:2"]; },
    value => { value.interaction.date.end = "2026-02-30"; },
    value => { value.interaction.date.start = "2026-12-02"; },
    value => { value.interaction.metrics[0].column = 1; },
    value => { value.interaction.inputs[0].step = 0; },
    value => { value.layoutHtml = "x".repeat(24001); },
  ]) {
    const value = structuredClone(interactiveOutput.content);
    mutate(value);
    assert.equal(validInteractiveReport(value), false);
  }
  const base = structuredClone(interactiveOutput.content);
  delete base.interaction;
  assert.equal(addInteractiveReport(base, { version: 1, table: true, api: "/api/private" }), base);
  assert.ok(validOutput({ ...interactiveOutput, content: base }));
});

test("authored data cannot close the JSON block and the frame allows only the fixed runtime hash", async () => {
  const content = structuredClone(interactiveOutput.content);
  content.layoutHtml += '</script><script nonce="some-predictable-value">window.unsupported=1</script>';
  const source = await interactiveReportDocument(content, "ZmFrZS1kb2N1bWVudC1ub25jZQ==");
  assert.match(source, /connect-src 'none'; img-src 'none'/);
  assert.match(source, /form-action 'none'/);
  assert.doesNotMatch(source, /<script nonce="some-predictable-value">/);
  assert.equal([...source.matchAll(/<script\b/g)].length, 2);
  const runtime = /<script nonce="[^"]+">([\s\S]*)<\/script><\/body>/.exec(source)[1];
  const hash = createHash("sha256").update(runtime).digest("base64");
  assert.ok(source.includes("script-src 'sha256-" + hash + "'"));
  assert.equal(await interactiveReportDocument(content, 'bad"nonce'), null);
});

test("admin generation, credential filtering, and saved-output reopening retain interactions", () => {
  const raw = structuredClone(interactiveOutput);
  const secret = "fixture-secret-not-a-credential";
  raw.content.layoutHtml += "<p>" + secret + "</p>";
  const input = { ...raw.content, status: "ready", kind: "report", title: raw.title,
    interactionJson: JSON.stringify(raw.content.interaction) };
  delete input.interaction;
  const output = parseAdminVisual({ name: ADMIN_VISUAL_TOOL, arguments: JSON.stringify(input) }, "", [secret]);
  assert.ok(validInteractiveReport(output.content));
  assert.ok(adminVisualTool().parameters.required.includes("interactionJson"));
  assert.ok(!JSON.stringify(output).includes(secret));
  const result = createAdminSavedOutputs([output]).read({ operation: "read", query: output.id, offset: 0 });
  assert.equal(result.available, true);
  const content = JSON.parse(result.content);
  assert.deepEqual(content.interaction, output.content.interaction);
  assert.match(content.layoutHtml, /report-designed/);
});

