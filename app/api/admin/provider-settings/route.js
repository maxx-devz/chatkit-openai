import {verifyOpenAIReportingPair,OpenAIReportingError} from "@/lib/openai-reporting-pair";
import {withAdminAudit} from '@/lib/admin-audited-handler';
import { resolveAdminContext, adminErrorResponse } from "@/lib/admin-data";
import { assertTrustedOrigin, readJsonRequest, requestSecurityErrorResponse } from "@/lib/request-security";
import { publicProviderSettings, getRuntimeProvider, providerFromKey, saveProviderConfiguration } from "@/lib/provider-settings";
import { validateProvider, validateProviderKey } from "@/lib/provider-secrets";
import { getModelCatalog } from "@/lib/openai-models";
import { validateSiteModel } from "@/lib/site-ai-repository";
import { missingProviderSchemaMessage } from "@/lib/provider-configuration";
import { validateGenerationOptions } from "@/lib/provider-generation-options";
import { checkOpenRouterAccount, OpenRouterSetupError } from "@/lib/openrouter-setup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };

function failure(error) {
  if(error instanceof OpenAIReportingError)return Response.json({error:error.message},{status:error.status,headers});
  if (error instanceof OpenRouterSetupError) return Response.json({ error: error.message }, { status: error.status, headers });
  if (error?.publicDetails) return adminErrorResponse(error);
  return requestSecurityErrorResponse(error) || Response.json({ error:
    missingProviderSchemaMessage(error)
      || "Could not verify or save this configuration. Check the key, provider access, and server encryption setup." },
  { status: 400, headers });
}

async function auditGET(request) {
  try {
    await resolveAdminContext(request.headers);
    return Response.json(await publicProviderSettings(), { headers });
  } catch (error) { return failure(error); }
}

async function configure(request, save, modelOnly = false) {
  try {
    assertTrustedOrigin(request.headers);
    const { admin } = await resolveAdminContext(request.headers);
    const settings = await publicProviderSettings();
    if (!settings.ready) return Response.json({ error: settings.setupMessage }, { status: 503, headers });
    const body = await readJsonRequest(request, 6000);
    const id = validateProvider(body.provider);
    if (modelOnly) {
      if (Object.keys(body).some(key => !["provider", "model", "generationOptions"].includes(key))) {
        return Response.json({ error: "Only the active model and reasoning effort can be changed here." }, { status: 400, headers });
      }
      if (id !== settings.activeProvider || !settings.providers.find(item => item.id === id)?.configured) {
        return Response.json({ error: "The active connection changed. Reload models before saving." }, { status: 409, headers });
      }
    }
    const key = body.apiKey ? validateProviderKey(id, body.apiKey) : "";
    const provider = key ? providerFromKey(id, key) : await getRuntimeProvider(id);
    if (!provider.apiKey) return Response.json({ error: "Enter an API key for this provider." }, { status: 400, headers });
    let reporting=null;
    if(id==='openai' && (save||body.reporting)){
      if(!settings.reportingReady)throw new OpenAIReportingError('Run npm run site-ai:migrate against the approved database to enable paired reporting.',503);
      const saved=settings.providers.find(item=>item.id==='openai')?.reporting;
      if((key||body.reporting?.projectId||body.reporting?.organizationId)&&!body.reporting?.adminKey)throw new OpenAIReportingError('Enter the organization Admin key when replacing the OpenAI chat key.');
      if(body.reporting?.adminKey){
        reporting=await verifyOpenAIReportingPair({chatKey:provider.apiKey,adminKey:body.reporting.adminKey,organizationId:body.reporting.organizationId??'',projectId:body.reporting.projectId??''},{signal:request.signal});
        provider.defaultHeaders={...provider.defaultHeaders,...(reporting.binding.organizationId?{'OpenAI-Organization':reporting.binding.organizationId}:{}),...(reporting.binding.projectId?{'OpenAI-Project':reporting.binding.projectId}:{})};
      }else if(!saved?.paired)throw new OpenAIReportingError('Connect the organization Admin key and project before saving OpenAI settings.');
    }
    const account = id === "openrouter" ? await checkOpenRouterAccount(provider) : undefined;
    const catalog = await getModelCatalog(provider, { fresh: true });
    if (save) {
      let model, generationOptions;
      try {
        model = validateSiteModel(body.model, catalog);
        generationOptions = validateGenerationOptions(id, catalog.models.find(item => item.id === model), body.generationOptions);
      }
      catch (error) { return Response.json({ error: error.message }, { status: 400, headers }); }
      if (request.signal.aborted) return Response.json({ error: "Saving was cancelled." }, { status: 409, headers });
      await resolveAdminContext(request.headers);
      await saveProviderConfiguration(id, key, model, admin.id, generationOptions, reporting, ...(modelOnly ? [provider] : []));
      return Response.json({ ...await publicProviderSettings(), account,
        activation: { provider: id, id: model, generationOptions, generationTested: false } }, { headers });
    }
    return Response.json({ ...catalog, account, savedModel: provider.model, ...(reporting?{reporting:{scope:reporting.binding.scope,organizationId:reporting.binding.organizationId,projectId:reporting.binding.projectId||'',chatProjectId:reporting.binding.chatProjectId||'',organizationMatch:reporting.binding.organizationMatch}}:{} ) }, { headers });
  } catch (error) { return failure(error); }
}

async function auditPOST(request) { return configure(request, false); }
async function auditPUT(request) { return configure(request, true); }

export const GET=withAdminAudit("admin.provider_settings",auditGET);

export const POST=withAdminAudit("admin.provider_settings",auditPOST);

export const PUT=withAdminAudit("admin.provider_settings",auditPUT);

// AI Usage quick controls cannot rotate keys or switch providers.
async function auditPATCH(request) { return configure(request, true, true); }
export const PATCH=withAdminAudit("admin.provider_settings",auditPATCH);
