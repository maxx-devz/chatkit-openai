export const OPENAI_BILLING_URL = "https://platform.openai.com/settings/organization/billing/overview";
export const OPENROUTER_BILLING_URL = "https://openrouter.ai/settings/credits";

export function providerBillingUrl(provider) {
  return provider === "openrouter" ? OPENROUTER_BILLING_URL : OPENAI_BILLING_URL;
}

const issues = {
  credit_balance_exhausted: {
    title: "OpenAI credits exhausted",
    message: "OpenAI blocked this request because the API account has no available credits. Add API credits in OpenAI billing, then retry. Increasing the portal allowance will not resolve this.",
    billing: true, retryLabel: "Retry after adding credits", httpStatus: 429,
  },
  insufficient_quota: {
    title: "OpenAI API quota or billing limit reached",
    message: "OpenAI blocked this request because an API quota or billing limit was reached. Check available credits and usage limits in OpenAI, then retry. ChatGPT Business does not fund API requests.",
    billing: true, retryLabel: "Retry after checking billing", httpStatus: 429,
  },
  rate_limit_exceeded: {
    title: "Temporary OpenAI rate limit",
    message: "OpenAI received too many requests or tokens in a short time. Wait briefly, then retry. This response does not confirm that your credits are exhausted.",
    retryLabel: "Retry request", httpStatus: 429,
  },
  authentication_failed: {
    title: "OpenAI API credentials need attention",
    message: "OpenAI rejected the server's API credentials. Check the configured API key and its permissions, then retry.",
    retryLabel: "Retry after updating credentials", httpStatus: 503,
  },
  model_unavailable: {
    title: "OpenAI model access unavailable",
    message: "The API project cannot access this model or resource. Check its permissions or choose an available model, then retry.",
    retryLabel: "Retry after checking access", httpStatus: 503,
  },
  output_limit: {
    title: "Reply reached its output limit",
    message: "The reply stopped at its output limit. Ask for a shorter answer or retry. This is not an API billing limit.",
    retryLabel: "Retry response", httpStatus: 502,
  },
  response_incomplete: {
    title: "Reply was interrupted",
    message: "The reply ended without a usable completed response. Please retry.",
    retryLabel: "Retry response", httpStatus: 502,
  },
  response_content_filtered: {
    title: "The provider stopped the reply",
    message: "The provider stopped this response because of a content restriction. Adjust the request before trying again.",
    retryLabel: "Revise request", httpStatus: 422,
  },
  provider_context_limit: {
    title: "The request reached the model's context limit",
    message: "Start a new conversation or request a smaller set of records to reduce the context needed.",
    retryLabel: "Try a shorter request", httpStatus: 422,
  },
  admin_lookup_failed: {
    title: "Portal record lookup failed",
    message: "The assistant could not read the requested portal records. Retry the response. If the problem continues, check the Admin logs using the request reference.",
    retryLabel: "Retry response", httpStatus: 503,
  },
  admin_lookup_limit: {
    title: "Portal record lookup limit reached",
    message: "This reply reached its record lookup limit. Ask about one area at a time, such as credits, documents, or recent activity.",
    retryLabel: "Retry response", httpStatus: 502,
  },
  admin_continuation_failed: {
    title: "OpenAI could not complete the reply after the lookup",
    message: "Portal records were checked, but OpenAI could not finish the reply. Retry the response or use the request reference to check the Admin logs.",
    retryLabel: "Retry response", httpStatus: 502,
  },
  admin_reply_timeout: {
    title: "Admin assistant reply timed out",
    message: "The assistant ran out of time. Retry or ask about a smaller set of records.",
    retryLabel: "Retry response", httpStatus: 504,
  },
  admin_reply_access_denied: {
    title: "Admin access could not be confirmed",
    message: "The portal could not confirm your access to continue this reply. Check the selected workspace and sign in again if needed.",
    retryLabel: "Retry response", httpStatus: 403,
  },
  request_failed: {
    title: "OpenAI request could not finish",
    message: "The request could not finish. Try again; if it persists, check the server connection and OpenAI service status.",
    retryLabel: "Retry response", httpStatus: 502,
  },
};

function forProvider(issue, provider) {
  if (provider !== "openrouter") return issue;
  return {
    ...issue,
    title: issue.title.replaceAll("OpenAI", "OpenRouter"),
    message: issue.message.replaceAll("OpenAI", "OpenRouter"),
  };
}

export function openaiIssue(error, provider = "openai") {
  let code = error?.code || error?.error?.code || error?.body?.error?.code;
  const status = error?.status || error?.status_code;
  if (error?.name === "APIConnectionTimeoutError" || status === 408 || status === 504) code ||= "admin_reply_timeout";
  if (["billing_hard_limit_reached", "billing_not_active", "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded", "organization_usage_limit_exceeded"].includes(code)
    || error?.type === "insufficient_quota" || error?.error?.type === "insufficient_quota") code = "insufficient_quota";
  if (["context_length_exceeded", "model_context_window_exceeded", "input_tokens_exceeded", "max_messages"].includes(code)) code = "provider_context_limit";
  if (["content_filter", "content_policy_violation"].includes(code)) code = "response_content_filtered";
  if (!Object.hasOwn(issues, code)) {
    if (status === 429) code = "rate_limit_exceeded";
    else if (status === 401 || code === "invalid_api_key") code = "authentication_failed";
    else if (status === 403 || status === 404 || code === "model_not_found") code = "model_unavailable";
    else code = "request_failed";
  }
  // Only curated messages reach the browser or database; provider errors can
  // contain credentials, internal resource identifiers, or user input.
  return forProvider({ code, billing: false, ...issues[code] }, provider);
}

export function providerStatus(code, provider = "openai") {
  if (code === "ready") return { code, title: "Last API request succeeded", message: "The last recorded request completed. This does not guarantee credit availability for the next request." };
  if (!code) return { code: "unknown", title: "API access not checked yet", message: "Send an admin assistant request to record its result. Loading a model list does not check billing." };
  return openaiIssue({ code }, provider);
}
