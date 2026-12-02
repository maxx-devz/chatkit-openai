import { load } from "cheerio";
import robotsParser from "robots-parser";
import { normalizeApprovedWebsiteUrl } from "./client-website.js";
import { crawlUrl } from "./website-insights/policy.js";
import { publicGet } from "./website-insights/public-http.js";

const WEBSITE_TOPIC = /\b(?:website|webpage|web page|homepage|home page|storefront|product page|landing page|online store)\b|\b(?:my|our|approved|client'?s?) site\b/i;
const HTML_READ_TOPIC = /\b(?:inspect|check|read|look up|find|text|contents?|contains?|what|which|show|match|does|is there)\b/i;
const SELECTOR_TOPIC = /\b(?:css selector|selector|class(?:\s+(?:of|name))?|element id)\b/i;
const SIMPLE_SELECTOR = /^(?:[.#][a-zA-Z_][\w-]*|[a-zA-Z][\w-]*(?:[.#][a-zA-Z_][\w-]*)?)$/;
const URL_TEXT = /https?:\/\/[^\s<>"'()[\]\x60]+/gi;
const IMPLICIT_SELECTOR = /(?:^|[\s(\x60"'])([.#][a-z_][\w-]*)(?=$|[\s.,!?;)\x60"'])/i;
const LABELED_SELECTOR = /\b(selector|class(?:\s+(?:of|name))?|element id)\s*(?:[:=]\s*|\s+)([\x60"'][^\x60"']+[\x60"']|[^\s,;?!]+)/i;
const MAX_MATCHES = 5;

export function websiteQuestion(text) {
  return WEBSITE_TOPIC.test(text) || /\b(?:css selector|css class|html element)\b/i.test(text);
}

export function requestedWebsiteSelector(text) {
  const urls = [...text.matchAll(URL_TEXT)];
  const question = text.replace(URL_TEXT, " ");
  const website = websiteQuestion(question) || urls.length > 0;
  const labeled = LABELED_SELECTOR.exec(question);
  const implicit = IMPLICIT_SELECTOR.exec(question)?.[1];
  const explicit = labeled?.[2]?.replace(/[.:]+$/, "").replace(/^[\x60"']|[\x60"']$/g, "").trim();
  const namedSelector = /^[.#][a-z_]/i.test(explicit || "");
  const readingElement = implicit && /\b(?:text|contents?|element|heading|say)\b/i.test(question);
  if (!HTML_READ_TOPIC.test(question)
    || (!website && !namedSelector && !readingElement && !/\b(?:css selector|element id)\b/i.test(question))
    || (!SELECTOR_TOPIC.test(question) && !implicit)) return null;
  let selector = explicit || implicit || "";
  if (labeled && /^[a-z_][\w-]*$/i.test(selector)) {
    if (labeled[1].toLowerCase().startsWith("class")) selector = "." + selector;
    if (labeled[1].toLowerCase() === "element id") selector = "#" + selector;
  }
  // Reject compound or ambiguous selectors instead of evaluating a prefix.
  if (selector.length > 80 || !SIMPLE_SELECTOR.test(selector)
    || /(?:\.[\w-]+|#[\w-]+)(?:\s*[>+~]|\s+[.#][\w-])/.test(question)) selector = "";
  return {
    selector,
    page: urls[0]?.[0].replace(/[.,;!?]+$/, "") || "",
    ambiguousPage: urls.length > 1,
  };
}

function publicPage(candidate, root) {
  try {
    if (typeof candidate !== "string" || candidate.length > 1000) return null;
    const page = new URL(candidate);
    const decoded = decodeURIComponent(page.pathname);
    if (/[%\\;\x00-\x20]/.test(decoded) || !crawlUrl(page.href, root)
      || !crawlUrl(new URL(decoded, page.origin).href, root)) return null;
    return crawlUrl(page.href, root);
  } catch { return null; }
}

export async function lookupWebsiteSelector(approvedUrl, lookup, { signal, read = publicGet } = {}) {
  const selector = typeof lookup.selector === "string" && lookup.selector.length <= 80
    && SIMPLE_SELECTOR.test(lookup.selector) ? lookup.selector : "";
  const result = (status, page = null, match_count = 0, texts = []) =>
    ({ status, page, selector, match_count, texts });
  if (!selector) return result("invalid_selector");
  let root;
  try { root = normalizeApprovedWebsiteUrl(approvedUrl); }
  catch { return result("not_configured"); }
  if (!root) return result("not_configured");
  const page = !lookup.ambiguousPage && publicPage(lookup.page || root, root);
  if (!page) return result("outside_website");

  const deadline = AbortSignal.timeout(10_000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const robotsUrl = new URL("/robots.txt", root).href;
    const robots = await read(robotsUrl, {
      root, signal: requestSignal, maxBytes: 150_000, timeout: 3500,
      allowed: candidate => publicPage(candidate, root) !== null && new URL(candidate).pathname === "/robots.txt",
    });
    if (![200, 404, 410].includes(robots.status)) return result("blocked", page);
    const parser = robotsParser(robotsUrl, robots.status === 200 ? robots.text : "");
    const allowed = candidate => publicPage(candidate, root) !== null
      && parser.isAllowed(candidate, "AOCWebsiteInsights") !== false;
    if (!allowed(page)) return result("blocked", page);

    const html = await read(page, { root, signal: requestSignal, allowed, maxBytes: 750_000 });
    if (!allowed(html.url) || html.status !== 200
      || !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(html.headers["content-type"] || "")) {
      return result("unavailable", page);
    }
    const $ = load(html.text);
    $("script, style, template, noscript, [hidden], [aria-hidden='true']").remove();
    const matches = $(selector);
    const texts = matches.slice(0, MAX_MATCHES).map((_, element) =>
      $(element).text().replace(/\s+/g, " ").trim().slice(0, 500)).get();
    return result(matches.length ? "matched" : "no_match", html.url, matches.length, texts);
  } catch (error) {
    return result(error?.code === "robots_excluded" ? "blocked" : "unavailable", page);
  }
}
