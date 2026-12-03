
import { load } from "cheerio";
import { sanitizeOutputHtml } from "./assistant-output-html.js";
import { validReport } from "./assistant-output-format.js";

import {
  adminReportSlots,
  adminLayoutBindings,
  MAX_ADMIN_LAYOUT_LENGTH,
} from "./admin-report-layout.js";

const reservedId =
  /^aoc-(summary|metric-\d+|chart-\d+|horizontal-chart-\d+|section-\d+|table|notes)$/i;

const safeParents = new Set([
  "body", "main", "div", "section",
  "article", "aside", "header", "footer",
  "nav", "figure", "blockquote", "li",
  "dd", "td", "th", "details",
]);

const normalizeId = value =>
  String(value || "").trim().toLowerCase();

function fallback(reason) {
  console.warn("[Admin report layout]", {
    status: "fallback",
    reason,
  });

  return "";
}

export function sanitizeAdminReportLayout(
  raw,
  content,
  title
) {
  if (!validReport(content)) {
    return fallback("invalid_report_data");
  }

  if (
    typeof raw !== "string" ||
    !raw.trim() ||
    raw.length > MAX_ADMIN_LAYOUT_LENGTH
  ) {
    return fallback("invalid_layout_size");
  }

  try {
    // Preserve the existing security restrictions.
    const sanitized = sanitizeOutputHtml(raw, title);
    const $ = load(sanitized);

    const slots = adminReportSlots(content);
    const aliases = new Map();
    const seen = new Set();

    for (const slot of slots) {
      aliases.set(slot.id, slot);

      if (slot.alternate) {
        aliases.set(slot.alternate, slot);
      }
    }

    // Comments must not count as real data slots.
    $("*")
      .contents()
      .filter((_, node) => node.type === "comment")
      .remove();

    const elements = $("body [id]").toArray();

    for (const node of elements) {
      const element = $(node);

      // Ignore elements removed by an earlier repair.
      if (!element.parents("body").length) {
        continue;
      }

      const id = normalizeId(element.attr("id"));

      if (!reservedId.test(id)) {
        continue;
      }

      const slot = aliases.get(id);

      if (!slot) {
        element.removeAttr("id");
        continue;
      }

      const nestedSlot = element
        .find("[id]")
        .toArray()
        .some(child =>
          aliases.has(normalizeId(child.attribs.id))
        );

      // Preserve nested data blocks.
      if (nestedSlot) {
        element.removeAttr("id");
        continue;
      }

      // Remove duplicated placeholders.
      if (seen.has(slot.id)) {
        element.remove();
        continue;
      }

      const parentTag =
        node.parent?.name || "";

      if (!safeParents.has(parentTag)) {
        element.removeAttr("id");
        continue;
      }

      const canonical = $("<div></div>")
        .attr("id", id);

      const className = element.attr("class");
      const inlineStyle = element.attr("style");

      // Preserve AI-generated styling in a wrapper.
      if (className || inlineStyle) {
        const wrapper = $("<div></div>");

        if (className) {
          wrapper.attr("class", className);
        }

        if (inlineStyle) {
          wrapper.attr("style", inlineStyle);
        }

        wrapper.append(canonical);
        element.replaceWith(wrapper);
      } else {
        element.replaceWith(canonical);
      }

      seen.add(slot.id);
    }

    // Do not use layouts with no usable data bindings.
    if (!seen.size) {
      return fallback("no_valid_data_slots");
    }

    // Restore missing blocks instead of rejecting
    // the entire AI-generated layout.
    const missing = slots.filter(
      slot => !seen.has(slot.id)
    );

    if (missing.length) {
      const additional = $("<section></section>")
        .attr("class", "aoc-additional-data")
        .attr(
          "style",
          "display:grid;gap:20px;margin-top:24px;"
        );

      for (const slot of missing) {
        additional.append(
          $("<div></div>").attr("id", slot.id)
        );
      }

      $("body").append(additional);

      console.info("[Admin report layout]", {
        status: "repaired",
        restoredSlots: missing.length,
      });
    }

    const repaired = $.html();

    if (repaired.length > MAX_ADMIN_LAYOUT_LENGTH) {
      return fallback("repaired_layout_too_large");
    }

    const bindings = adminLayoutBindings(
      repaired,
      content
    );

    if (!bindings) {
      return fallback("data_binding_validation_failed");
    }

    // Final verification of actual DOM placeholders.
    for (const slot of bindings) {
      const nodes = $(
        "body div[id='" + slot.markerId + "']"
      );

      if (
        nodes.length !== 1 ||
        nodes[0].children.length ||
        Object.keys(nodes[0].attribs).length !== 1
      ) {
        return fallback("invalid_canonical_slot");
      }
    }

    return repaired;
  } catch {
    return fallback("layout_processing_failed");
  }
}
