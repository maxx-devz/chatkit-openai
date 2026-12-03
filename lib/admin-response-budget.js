// Per-attempt limits for the Admin Assistant, below the deployment ceiling.
// The documented OpenAI models below support 128,000 output tokens.
const documentedOutputLimit = /^gpt-(?:6-luna|6\.2-(?:astra|sol)|6\.1-(?:sol|terra)|5\.4(?:-mini|-nano|-pro)?)(?:-\d{4}-\d{2}-\d{2})?$/;
const budgets = { chat: 4096, report: 12288, interactive: 24576 };
const minimumRecoveryTimeMs = 12000;

export function adminStreamDiagnostic(error, { model, tokens, round, elapsedMs, attempt, reference, phase }) {
  const info = error.termination ?? {};
  return {
    reference, phase, model: /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(model) ? model : "unavailable",
    continuationRound: round,
    attempt,
    elapsedMs,
    terminalEvent: info.event ?? null,
    incompleteReason: info.reason ?? null,
    effectiveMaxOutputTokens: info.maxOutputTokens ?? tokens,
    requestedMaxOutputTokens: tokens,
    inputTokens: info.inputTokens ?? null,
    outputTokens: info.outputTokens ?? null,
    reasoningTokens: info.reasoningTokens ?? null,
  };
}

export function adminResponseBudget({ prompt, widgetType, provider, ceiling }) {
  const interactive = /\b(?:interactive|calculator|filterable|sortable|sliders?|date (?:filter|selector|preset)|contributor filter)\b/i.test(prompt);
  const report = widgetType || /\b(?:report|chart|graph|(?:line|bar)graph|dashboard|plot|timeline|visuali[sz]e)\b/i.test(prompt);
  const kind = interactive ? "interactive" : report ? "report" : "chat";
  const strongReasoning = ["high", "xhigh", "max"].includes(provider.generationOptions?.reasoningEffort)
    && provider.generationOptions?.model === provider.model;
  const knownLimit = provider.id === "openai" && documentedOutputLimit.test(provider.model) ? 128000 : null;
  // The Models API does not guarantee per-model output metadata. Without a
  // confirmed limit, keep a conservative budget and never auto-increase it.
  const max = Math.min(ceiling, knownLimit ?? 2048);
  const requested = budgets[kind] + (strongReasoning && kind !== "interactive" ? 4096 : 0);
  return { kind, tokens: Math.min(max, requested), max };
}

export function adminRecoveryTokens(termination, budget, attemptedTokens, remainingMs) {
  if (remainingMs < minimumRecoveryTimeMs || !termination) return null;
  if (termination.reason === "max_output_tokens") {
    const effective = termination.maxOutputTokens ?? attemptedTokens;
    const target = Math.min(budget.max, Math.max(attemptedTokens + 1024, attemptedTokens * 2));
    // The provider can enforce a smaller limit than the requested one.
    return target > attemptedTokens && effective >= attemptedTokens ? target : null;
  }
  return ["stream_eof", "completed_without_output"].includes(termination.event) ? attemptedTokens : null;
}
