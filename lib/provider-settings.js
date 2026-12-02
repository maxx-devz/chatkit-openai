import "server-only";
import { databasePool } from "./database.js";
import { resolveAiProvider } from "./ai-provider.js";
import { unsealProviderKey, sealProviderKey, validateProvider, validateProviderKey } from "./provider-secrets.js";
import { recordPortalAuditEvent } from './portal-audit.js';
import {reportingBindingMatches, OpenAIReportingError} from "./openai-reporting-pair.js";
import {sealReportingKey,unsealReportingKey} from "./provider-secrets.js";
import { providerSetupMessage } from "./provider-configuration.js";

const pool = databasePool;

export function providerFromKey(id, apiKey, model) {
  validateProvider(id);
  const provider = resolveAiProvider({ ...process.env, OPENAI_API_KEY: id === "openai" ? apiKey : "",
    OPENROUTER_API_KEY: id === "openrouter" ? apiKey : "", OPENAI_MODEL: id === "openai" ? model || "" : "",
    OPENROUTER_MODEL: id === "openrouter" ? model || "" : "" });
  return { ...provider, baseURL: id === "openai" ? "https://api.openai.com/v1" : "https://openrouter.ai/api/v1" };
}

export async function providerState() {
  try {
    const { rows } = await pool.query(`SELECT c.provider,c.encrypted_key,c.key_suffix,to_jsonb(c)->'encrypted_reporting_key' AS encrypted_reporting_key,to_jsonb(c)->'reporting_binding' AS reporting_binding,s.model,to_jsonb(s)->'generation_options' AS generation_options,
      (a.provider=c.provider) AS active FROM portal_ai_credentials c
      LEFT JOIN portal_site_ai_settings s ON s.provider=c.provider
      LEFT JOIN portal_ai_active_provider a ON a.id=1`);
    return { rows, ready: true };
  } catch (error) {
    if (error.code !== "42P01") throw error;
    return { rows: [], ready: false };
  }
}

export async function getRuntimeProvider(id) {
  const { rows } = await providerState();
  const row = id ? rows.find((row) => row.provider === id) : rows.find((row) => row.active);
  if (row) {
    const key=unsealProviderKey(row.provider,row.encrypted_key,process.env.PROVIDER_SETTINGS_SECRET);
    const provider=providerFromKey(row.provider,key,row.model),binding=row.reporting_binding;
    if(row.provider==='openai'&&reportingBindingMatches(binding,key))provider.defaultHeaders={...provider.defaultHeaders,...(binding.organizationId?{'OpenAI-Organization':binding.organizationId}:{}),...(binding.projectId?{'OpenAI-Project':binding.projectId}:{})};
    return {...provider,generationOptions:row.generation_options||{}};
  }
  if (!id) return resolveAiProvider(); // migration compatibility only
  validateProvider(id);
  const key = id === "openrouter" ? process.env.OPENROUTER_API_KEY ||
    (process.env.OPENAI_API_KEY?.startsWith("sk-or-v1-") ? process.env.OPENAI_API_KEY : "")
    : process.env.OPENAI_API_KEY?.startsWith("sk-or-v1-") ? "" : process.env.OPENAI_API_KEY || "";
  return providerFromKey(id, key, id === "openrouter" ? process.env.OPENROUTER_MODEL : process.env.OPENAI_MODEL);
}

export async function publicProviderSettings() {
  const { rows, ready } = await providerState();
  const audit = await pool.query("SELECT to_regclass('public.portal_audit_events') IS NOT NULL AS ready");
  const auditReady = audit.rows[0]?.ready === true;
  const options = await pool.query(`SELECT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='portal_site_ai_settings' AND column_name='generation_options') AS ready`);
  const optionsReady = options.rows[0]?.ready === true;
  const reportingSchema=await pool.query("SELECT count(*)=2 AND EXISTS(SELECT 1 FROM pg_constraint WHERE conname='portal_ai_reporting_pair_valid' AND pg_get_constraintdef(oid) LIKE '%scope%') AS ready FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='portal_ai_credentials' AND column_name IN ('encrypted_reporting_key','reporting_binding')");
  const reportingReady=reportingSchema.rows[0]?.ready===true;
  const encryptionReady = (process.env.PROVIDER_SETTINGS_SECRET?.length || 0) >= 32;
  return { ready: ready && auditReady && encryptionReady && optionsReady,
    setupMessage: providerSetupMessage({ tablesReady: ready && optionsReady, auditReady, encryptionReady }),
    activeProvider: rows.find((row) => row.active)?.provider || resolveAiProvider().id,
    reportingReady,
    providers: ["openai", "openrouter"].map((id) => {
      const row = rows.find((row) => row.provider === id);
      let paired=false;
      if(id==='openai'&&row?.encrypted_reporting_key){try{paired=reportingBindingMatches(row.reporting_binding,unsealProviderKey(id,row.encrypted_key,process.env.PROVIDER_SETTINGS_SECRET));}catch{ /* Unreadable credentials must not look verified. */ }}
      return { id, reporting: id==="openai" ? {paired,scope:row?.reporting_binding?.scope||"organization",projectId:row?.reporting_binding?.projectId||"",organizationId:row?.reporting_binding?.organizationId||"",chatProjectId:row?.reporting_binding?.chatProjectId||""}:undefined, configured: Boolean(row), keySuffix: row?.key_suffix || "", model: row?.model || "",
        generationOptions: row && row.generation_options?.model === row.model ? row.generation_options : {} };
    }), database: { configured: Boolean(process.env.DATABASE_URL), connected: true,
      managedBy: "deployment", note: "The database URL is a startup setting shared by the portal and Python backend. Change it in deployment settings; changing it does not migrate client data." } };
}

export async function saveProviderConfiguration(id, key, model, adminId, generationOptions = {}, reporting = null, expectedProvider = null) {
  validateProvider(id);
  if (key) validateProviderKey(id, key);
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Serialize first setup too, and reject an out-of-date pairing after key rotation.
    await db.query("SELECT pg_advisory_xact_lock(8642101)");
    if (expectedProvider) {
      // Recheck under the same lock as credential saves: verification against a
      // previous key/provider must never activate settings on a new connection.
      const current = (await db.query(`SELECT c.provider,c.encrypted_key,s.model,
        to_jsonb(s)->'generation_options' AS generation_options
        FROM portal_ai_active_provider a JOIN portal_ai_credentials c ON c.provider=a.provider
        JOIN portal_site_ai_settings s ON s.provider=c.provider WHERE a.id=1 FOR UPDATE OF a,c,s`)).rows[0];
      if (!current || current.provider !== id || current.model !== expectedProvider.model
        || unsealProviderKey(id,current.encrypted_key,process.env.PROVIDER_SETTINGS_SECRET) !== expectedProvider.apiKey
        || (current.generation_options?.reasoningEffort || "auto") !== (expectedProvider.generationOptions?.reasoningEffort || "auto")) {
        throw new OpenAIReportingError("The AI connection or model changed while saving. Reload models and try again.",409);
      }
    }
    if(id==='openai'){
      const current=await db.query("SELECT encrypted_key,to_jsonb(portal_ai_credentials)->'reporting_binding' AS reporting_binding,to_jsonb(portal_ai_credentials)->'encrypted_reporting_key' AS encrypted_reporting_key FROM portal_ai_credentials WHERE provider='openai' FOR UPDATE");
      const effective=key||(current.rows[0]&&unsealProviderKey('openai',current.rows[0].encrypted_key,process.env.PROVIDER_SETTINGS_SECRET));
      if(reporting&&(!effective||!reportingBindingMatches(reporting.binding,effective)))throw new OpenAIReportingError('The chat key changed during verification. Reload and verify again.',409);
      if(!reporting&&(!current.rows[0]?.encrypted_reporting_key||!effective||!reportingBindingMatches(current.rows[0]?.reporting_binding,effective)))throw new OpenAIReportingError('Pair this chat key before saving OpenAI settings.');
    }
    if(id==='openai' && key && !reporting)throw new OpenAIReportingError('Changing the OpenAI chat key requires its organization Admin key.');
    if (key) {
      await db.query(`INSERT INTO portal_ai_credentials(provider,encrypted_key,key_suffix,updated_by)
        VALUES($1,$2,$3,$4) ON CONFLICT(provider) DO UPDATE SET encrypted_key=$2,key_suffix=$3,
        updated_by=$4,updated_at=NOW()`, [id, sealProviderKey(id, key, process.env.PROVIDER_SETTINGS_SECRET), key.slice(-4), adminId]);
    } else if (!(await db.query("SELECT provider FROM portal_ai_credentials WHERE provider=$1 FOR UPDATE", [id])).rows.length) {
      throw new Error("Enter an API key before saving this provider.");
    }
    if(id==='openai' && reporting){
      await db.query("UPDATE portal_ai_credentials SET encrypted_reporting_key=$1,reporting_binding=$2::jsonb,updated_by=$3,updated_at=NOW() WHERE provider='openai'",[sealReportingKey(reporting.adminKey,process.env.PROVIDER_SETTINGS_SECRET),JSON.stringify(reporting.binding),adminId]);
    }
    await db.query(`INSERT INTO portal_site_ai_settings(provider,model,updated_by,generation_options) VALUES($1,$2,$3,$4::jsonb)
      ON CONFLICT(provider) DO UPDATE SET model=$2,updated_by=$3,generation_options=$4::jsonb,updated_at=NOW()`,
    [id, model, adminId, JSON.stringify(generationOptions)]);
    await db.query(`INSERT INTO portal_ai_active_provider(id,provider,updated_by) VALUES(1,$1,$2)
      ON CONFLICT(id) DO UPDATE SET provider=$1,updated_by=$2,updated_at=NOW()`, [id, adminId]);
    await recordPortalAuditEvent(db, { audience: 'aoc_admin', actorUserId: adminId,
      action: 'aoc.provider.update', targetType: 'provider', targetId: id });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally { db.release(); }
}
