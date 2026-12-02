import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

test("settings load safely with only one connected provider and preserve model-bound options", async () => {
  const row = { provider: "openai", model: "gpt-6-luna", key_suffix: "test", active: true,
    generation_options: { model: "gpt-6-luna", reasoningEffort: "low" } };
  const mocks = { databasePool: { query: async sql => ({ rows: sql.includes("SELECT c.provider") ? [row] : [{ ready: true }] }) },
    resolveAiProvider: () => ({ id: "openai", model: "gpt-6-luna" }),
    unsealProviderKey: () => "private-test-key", sealProviderKey: () => "sealed",
    validateProvider: () => {}, validateProviderKey: () => {}, recordPortalAuditEvent: () => {},
    providerSetupMessage: () => "" };
  const key = "provider_state_" + randomUUID();
  globalThis[key] = mocks;
  const oldSecret = process.env.PROVIDER_SETTINGS_SECRET;
  process.env.PROVIDER_SETTINGS_SECRET = "synthetic-secret-only-12345678901234567890";
  try {
    const source = await readFile(new URL("../lib/provider-settings.js", import.meta.url), "utf8");
    const code = `const {${Object.keys(mocks).join(",")}}=globalThis[${JSON.stringify(key)}];\n`
      + source.replace(/^import .*;\r?\n/gm, "");
    const providerModule = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
    const settings = await providerModule.publicProviderSettings();
    assert.equal(settings.ready, true);
    assert.equal(settings.providers[1].configured, false);
    assert.deepEqual(settings.providers[1].generationOptions, {});
    assert.equal(settings.providers[0].generationOptions.reasoningEffort, "low");
    assert.doesNotMatch(JSON.stringify(settings), /private-test-key|encrypted_key/);
    row.model = "gpt-other";
    assert.deepEqual((await providerModule.publicProviderSettings()).providers[0].generationOptions, {});
  } finally {
    delete globalThis[key];
    if (oldSecret === undefined) delete process.env.PROVIDER_SETTINGS_SECRET;
    else process.env.PROVIDER_SETTINGS_SECRET = oldSecret;
  }
});


test("runtime headers apply verified organization-only and project scopes without forwarding a stale binding",async()=>{
 const {reportingBindingMatches,chatKeyFingerprint}=await import('../lib/openai-reporting-pair.js');
 const privateKey='synthetic-runtime-key';
 const row={provider:'openai',encrypted_key:'sealed-fixture',model:'gpt-6-luna',active:true};
 const mocks={databasePool:{query:async()=>({rows:[row]})},resolveAiProvider:env=>({id:'openai',apiKey:env.OPENAI_API_KEY,model:'gpt-6-luna'}),
  unsealProviderKey:()=>privateKey,sealProviderKey:()=>{},validateProvider:()=>{},validateProviderKey:()=>{},recordPortalAuditEvent:()=>{},
  reportingBindingMatches,OpenAIReportingError:Error,sealReportingKey:()=>{},unsealReportingKey:()=>{},providerSetupMessage:()=>{}};
 const key='provider_scope_'+randomUUID();globalThis[key]=mocks;
 try{
  const source=await readFile(new URL('../lib/provider-settings.js',import.meta.url),'utf8');
  const module=await import(`data:text/javascript;base64,${Buffer.from(`const {${Object.keys(mocks)}}=globalThis[${JSON.stringify(key)}];\n`+source.replace(/^import .*;\r?\n/gm,'')).toString('base64')}`);
  for(const [binding,expected] of [
   [{scope:'organization',organizationId:'org-A',chatKeyHash:chatKeyFingerprint(privateKey)},{'OpenAI-Organization':'org-A'}],
   [{scope:'project',organizationId:'org-A',projectId:'proj_A',chatKeyHash:chatKeyFingerprint(privateKey)},{'OpenAI-Organization':'org-A','OpenAI-Project':'proj_A'}],
   [{scope:'project',organizationId:'org-A',projectId:'proj_A',chatKeyHash:'stale'},{}],
  ]){row.reporting_binding=binding;assert.deepEqual((await module.getRuntimeProvider('openai')).defaultHeaders||{},expected);}
 }finally{delete globalThis[key];}
});
