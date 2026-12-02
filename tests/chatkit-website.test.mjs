import test from "node:test";
import assert from "node:assert/strict";
import { lookupWebsiteSelector, requestedWebsiteSelector } from "../lib/chatkit-website.js";

const root = "https://approved.example/";
const prompt = "can you inspect my website that what is the text that has a class of .home-faq__title";
const html = '<div class="home-faq__title">Frequently asked questions</div><script class="home-faq__title">hidden()</script>';
function mockRead({ robots = null, body = html, responseUrl = root } = {}) {
  const calls = [];
  const read = async (url, options) => {
    calls.push(url);
    assert.equal(options.root, root);
    assert.equal(options.allowed(new URL("/%61dmin", root).href), false);
    assert.equal(options.allowed("https://foreign.example/"), false);
    return url.endsWith("/robots.txt")
      ? { status: robots === null ? 404 : 200, text: robots }
      : { status: 200, url: responseUrl, headers: { "content-type": "text/html; charset=UTF-8" }, text: body };
  };
  return { calls, read };
}

test("exact screenshot wording reads the approved homepage and returns only the matching public text", async () => {
  const { calls, read } = mockRead();
  assert.deepEqual(requestedWebsiteSelector(prompt), { selector: ".home-faq__title", page: "", ambiguousPage: false });
  const result = await lookupWebsiteSelector(root, requestedWebsiteSelector(prompt), { read });
  assert.deepEqual(calls, [root + "robots.txt", root]);
  assert.deepEqual(result, { status: "matched", selector: ".home-faq__title", page: root, match_count: 1,
    texts: ["Frequently asked questions"] });
});

test("a follow-up can name a CSS class without repeating the website", async () => {
  const direct = { selector: ".home-faq__title", page: "", ambiguousPage: false };
  const screenshot = "i mean tell me and search what is text that using class of .home-faq__title? what it is text";
  for (const message of [screenshot, "Read the text in class .home-faq__title.", "What text is in .home-faq__title?"]) {
    assert.deepEqual(requestedWebsiteSelector(message), direct);
  }
  const { calls, read } = mockRead();
  const result = await lookupWebsiteSelector(root, requestedWebsiteSelector(screenshot), { read });
  assert.deepEqual(result.texts, ["Frequently asked questions"]);
  assert.deepEqual(calls, [root + "robots.txt", root]);
  assert.equal(requestedWebsiteSelector("What text is in my shared PDF annual-report.pdf?"), null);
  assert.equal(requestedWebsiteSelector("Show me the class Video in the Python file"), null);
});

test("looks up a same-site page, preserves case, and distinguishes empty elements from absent HTML", async () => {
  const page = root + "faq";
  const { calls, read } = mockRead({ responseUrl: page, body: "<div id='FaqTitle'></div>" });
  const request = requestedWebsiteSelector("Find element id FaqTitle on " + page);
  const result = await lookupWebsiteSelector(root, request, { read });
  assert.equal(result.status, "matched");
  assert.deepEqual(result.texts, [""]);
  const missing = await lookupWebsiteSelector(root, { ...request, selector: "#Other" }, { read });
  assert.equal(missing.status, "no_match");
  assert.deepEqual(missing.texts, []);
  assert.deepEqual(calls.filter(url => !url.endsWith("/robots.txt")), [page, page]);
});

test("unapproved targets, compound selectors and missing approvals never fetch a page", async () => {
  const { calls, read } = mockRead();
  for (const suffix of [" https://foreign.example/", " https://approved.example/%61dmin", " https://approved.example/?secret=x",
    " https://approved.example/ https://approved.example/faq"]) {
    assert.equal((await lookupWebsiteSelector(root, requestedWebsiteSelector(prompt + suffix), { read })).status,
      "outside_website");
  }
  const compound = requestedWebsiteSelector("Inspect CSS selector .main > div on my website");
  assert.equal((await lookupWebsiteSelector(root, compound, { read })).status, "invalid_selector");
  assert.equal((await lookupWebsiteSelector("", requestedWebsiteSelector(prompt), { read })).status, "not_configured");
  assert.equal(requestedWebsiteSelector("How do I add a class on my website?"), null);
  assert.equal(requestedWebsiteSelector("What is the website image banner.webp about?"), null);
  assert.deepEqual(calls, []);
});

test("robots restrictions and unverifiable responses return a safe status", async () => {
  const denied = mockRead({ robots: "User-agent: AOCWebsiteInsights\nDisallow: /" });
  assert.equal((await lookupWebsiteSelector(root, requestedWebsiteSelector(prompt), { read: denied.read })).status, "blocked");
  assert.deepEqual(denied.calls, [root + "robots.txt"]);
  const redirected = mockRead({ responseUrl: "https://other.example/" });
  const result = await lookupWebsiteSelector(root, requestedWebsiteSelector(prompt), { read: redirected.read });
  assert.equal(result.status, "unavailable");
  assert.equal(result.page, root);
  assert.deepEqual(result.texts, []);
});
