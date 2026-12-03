import test from "node:test";
import assert from "node:assert/strict";
import { modelReasoningEfforts, validateGenerationOptions, runtimeGenerationOptions } from "../lib/provider-generation-options.js";
import { modelBlocked } from "../lib/model-availability.js";

test("Luna effort uses the exact API field; Auto and changed models omit optional parameters", () => {
  const model = { id: "gpt-6-luna" };
  for (const reasoningEffort of ["low", "medium", "high", "xhigh"]) {
    const generationOptions = validateGenerationOptions("openai", model, { reasoningEffort });
    assert.deepEqual(runtimeGenerationOptions({ id: "openai", model: model.id, generationOptions }), { reasoning: { effort: reasoningEffort } });
    assert.deepEqual(runtimeGenerationOptions({ id: "openai", model: "gpt-other", generationOptions }), {});
  }
  assert.deepEqual(runtimeGenerationOptions({ id: "openai", model: model.id,
    generationOptions: validateGenerationOptions("openai", model) }), {});
  assert.deepEqual(modelReasoningEfforts("openai", { id: "gpt-unknown" }), ["auto"]);
});

test("OpenRouter choices follow model metadata, dynamic routers keep provider defaults", () => {
  const model = { id: "vendor/model:free", reasoning: { supported_efforts: ["medium", "high"] } };
  assert.deepEqual(modelReasoningEfforts("openrouter", model), ["auto", "medium", "high"]);
  assert.throws(() => validateGenerationOptions("openrouter", model, { reasoningEffort: "low" }));
  assert.deepEqual(runtimeGenerationOptions({ id: "openrouter", model: model.id,
    generationOptions: validateGenerationOptions("openrouter", model, { reasoningEffort: "medium" }) }), {
    provider: { max_price: { prompt: 0, completion: 0, request: 0, image: 0 } }, reasoning: { effort: "medium" } });
  assert.deepEqual(modelReasoningEfforts("openrouter", { id: "openrouter/free" }), ["auto"]);
});

test("free inference has a zero-price cap even without reasoning settings; paid models are not changed", () => {
  for (const model of ["openrouter/free", "vendor/model:free"]) {
    assert.deepEqual(runtimeGenerationOptions({ id: "openrouter", model }),
      { provider: { max_price: { prompt: 0, completion: 0, request: 0, image: 0 } } });
  }
  assert.deepEqual(runtimeGenerationOptions({ id: "openrouter", model: "vendor/paid" }), {});
});

test("temporary throttling never locks a listed model; real incompatibility remains blocked", () => {
  assert.equal(modelBlocked({ availability: { status: "temporary" } }), false);
  assert.equal(modelBlocked({ supportsTools: false }), true);
  assert.equal(modelBlocked({ availability: { status: "blocked" } }), true);
});

test("documented reasoning families support Extra high and unknown models reject it", () => {
  for (const id of ["gpt-6-luna", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-luna-2026-01-01"]) {
    const generationOptions = validateGenerationOptions("openai", { id }, { reasoningEffort: "xhigh" });
    assert.deepEqual(runtimeGenerationOptions({ id: "openai", model: id, generationOptions }), { reasoning: { effort: "xhigh" } });
  }
  assert.throws(() => validateGenerationOptions("openai", { id: "gpt-unknown" }, { reasoningEffort: "xhigh" }));
  assert.throws(() => validateGenerationOptions("openrouter", { id: "vendor/model", reasoning: { supported_efforts: ["low"] } }, { reasoningEffort: "xhigh" }));
  assert.deepEqual(modelReasoningEfforts("openrouter", { id: "vendor/model", reasoning: { supported_efforts: ["xhigh"] } }), ["auto", "xhigh"]);
});
