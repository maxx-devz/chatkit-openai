// This function is serialized into the sandbox. Keep all dependencies inside it.
// Model-controlled markup is parsed only in an inert template, then rebuilt.
export function runInteractiveReport() {
  "use strict";

  const payload = document.getElementById("report-data");
  const data = JSON.parse(payload.textContent);
  payload.remove();
  const spec = data.interaction;
  const columns = data.table?.columns ?? [];
  const rows = data.table?.rows ?? [];
  const dataset = rows;
  const colors = ["#2563eb", "#047857", "#b45309", "#7c3aed", "#be123c", "#036982"];
  const formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const significant = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
  const tooltipNumber = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 12 });
  const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
  const display = value => value == null ? "Not available" : typeof value !== "number" ? String(value)
    : (value !== 0 && Math.abs(value) < 0.01 ? significant : formatter).format(value);
  const svgNamespace = "http://www.w3.org/2000/svg";
  const htmlTags = new Set("main section article div aside header footer h1 h2 h3 h4 h5 h6 p span small strong em b i u blockquote ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td pre code figure figcaption br hr details summary style".split(" "));
  const svgTags = new Set("svg path rect circle ellipse line polyline polygon g text title desc".split(" "));
  const svgNumbers = new Set("x y x1 x2 y1 y2 cx cy r rx ry width height viewBox points stroke-width opacity fill-opacity stroke-opacity".split(" "));
  const safeStyle = value => value.length <= 12000
    && !/[\\<]/.test(value)
    && !/@(?:import|font-face|namespace|document)|url\s*\(|image-set\s*\(|expression\s*\(|behavior\s*:|-moz-binding/i.test(value);
  const parts = new Map();
  const slotName = /^aoc-(?:controls|status|table|summary|notes|section-\d|metric-\d|chart-\d|live-metric-\d|live-chart-\d|calculator-\d)$/;

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function svg(tag, values) {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [key, value] of Object.entries(values)) node.setAttribute(key, String(value));
    return node;
  }


  let nodes = 0;
  function copy(node, depth = 0, insideSvg = false) {
    if (++nodes > 1200 || depth > 22) return null;
    if (node.nodeType === 3) return document.createTextNode(node.textContent);
    if (node.nodeType !== 1) return null;

    const name = node.localName;
    const isSvg = insideSvg || name === "svg";
    if (isSvg ? !svgTags.has(name) || node.namespaceURI !== svgNamespace : !htmlTags.has(name)) return null;
    if (name === "style") return safeStyle(node.textContent) ? el("style", node.textContent) : null;

    const target = isSvg ? svg(name, {}) : el(name);
    for (const key of ["class", "title", "aria-label"]) {
      const value = node.getAttribute(key);
      if (value && value.length <= 240) target.setAttribute(key, value);
    }
    if (isSvg) {
      for (const attr of node.attributes) {
        const { name: key, value } = attr;
        if (value.length > 2400) continue;
        if ((svgNumbers.has(key) && /^[-\d., +%eE]+$/.test(value))
          || (key === "d" && /^[-\d., +eEMmLlHhVvCcSsQqTtAaZz]+$/.test(value))
          || (["fill", "stroke"].includes(key) && /^(?:none|currentColor|#[0-9a-f]{3,8}|[a-z]{1,20})$/i.test(value))) {
          target.setAttribute(key, value);
        }
      }
    } else {
      const style = node.getAttribute("style");
      if (style && safeStyle(style)) target.setAttribute("style", style);
      if ((name === "section" || name === "div") && node.hasAttribute("data-report-tabs")) {
        target.setAttribute("data-report-tabs", "");
      }
      const id = node.getAttribute("id");
      if (name === "div" && id && slotName.test(id) && !parts.has(id) && !node.textContent.trim()
        && node.children.length === 0) {
        target.id = id;
        parts.set(id, target);
      }
    }
    for (const child of node.childNodes) {
      const safe = copy(child, depth + 1, isSvg);
      if (safe) target.append(safe);
    }
    return target;
  }

  const main = el("main");
  const template = el("template");
  template.innerHTML = data.layout;
  for (const child of template.content.childNodes) {
    const safe = copy(child);
    if (safe) main.append(safe);
  }
  const defaultContent = el("div", undefined, "aoc-report-section");
  main.append(defaultContent);
  let lastGrid;
  function slot(id, group = "") {
    if (parts.has(id)) return parts.get(id);
    if (group && lastGrid?.dataset.group !== group) {
      lastGrid = el("div", undefined, "aoc-report-grid aoc-report-section");
      lastGrid.dataset.group = group;
      defaultContent.append(lastGrid);
    }
    if (!group) lastGrid = null;
    const node = el("div");
    node.id = id;
    (lastGrid || defaultContent).append(node);
    return node;
  }

  function headingCard(title) {
    const card = el("div", undefined, "aoc-report-card");
    card.append(el("h3", title));
    return card;
  }

  function numberCard(id, title, detail, group) {
    const card = headingCard(title);
    const value = el("output", "", "aoc-report-number");
    value.setAttribute("aria-label", title);
    card.append(value);
    if (detail) card.append(el("p", detail));
    slot(id, group).append(card);
    return value;
  }

  function setValue(node, value, unit) {
    node.textContent = display(value) + (value != null && unit ? " " + unit : "");
  }

  function labelControl(label, control) {
    const wrapping = el("label");
    wrapping.append(el("span", label), control);
    return wrapping;
  }

  function tableNode(headers, dataRows, label, ordering) {
    const wrapper = el("div", undefined, "aoc-report-scroll");
    wrapper.tabIndex = 0;
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", label);
    const table = el("table"), header = el("thead"), headRow = el("tr");
    table.append(el("caption", label, "aoc-report-caption"), header);
    header.append(headRow);
    headers.forEach((name, index) => {
      const th = el("th", ordering ? undefined : name);
      th.scope = "col";
      if (ordering) {
        const button = el("button", name);
        button.type = "button";
        button.addEventListener("click", () => ordering.select(index));
        th.setAttribute("aria-sort", ordering.index === index ? (ordering.direction > 0 ? "ascending" : "descending") : "none");
        th.append(button);
      }
      headRow.append(th);
    });
    const body = el("tbody");
    table.append(body);
    for (const row of dataRows) {
      const tr = el("tr");
      for (const cell of row) tr.append(el("td", display(cell)));
      body.append(tr);
    }
    wrapper.append(table);
    return wrapper;
  }

  function graph(title, labels, series, type) {
    const values = series.flatMap(line => line.values).filter(value => value != null);
    if (!values.length) return el("p", "No measured values in this selection.", "aoc-report-empty");
    const plot = svg("svg", { viewBox: type === "donut" ? "0 0 600 235" : "0 0 600 245",
      role: "img", "aria-label": title, class: "aoc-report-plot" });
    const wrapper = el("div", undefined, "aoc-report-visual");
    const tooltip = el("div", undefined, "aoc-report-tooltip");
    tooltip.hidden = true;
    tooltip.setAttribute("role", "tooltip");
    const legend = el("div", undefined, "aoc-report-legend");
    const points = [];
    let pinned = null;

    function highlight(key) {
      for (const point of points) point.node.classList.toggle("muted", key !== null && point.key !== key);
    }

    function hide() {
      tooltip.hidden = true;
      highlight(pinned);
    }

    function mark(node, key, label, detail) {
      node.classList.add("aoc-report-mark");
      node.setAttribute("tabindex", "0");
      node.setAttribute("aria-label", label + ", " + detail);
      const show = () => {
        tooltip.replaceChildren(el("strong", label), el("span", detail));
        tooltip.hidden = false;
        highlight(key);
      };
      node.addEventListener("pointerenter", show);
      node.addEventListener("pointerleave", hide);
      node.addEventListener("focus", show);
      node.addEventListener("blur", hide);
      node.addEventListener("click", show);
      node.addEventListener("keydown", event => {
        if (event.key === "Escape") { event.stopPropagation(); hide(); }
      });
      points.push({ node, key });
      return node;
    }

    function legendItem(key, label, color) {
      const button = el("button");
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      const swatch = el("span");
      swatch.style.backgroundColor = color;
      button.append(swatch, el("span", label));
      button.addEventListener("click", () => {
        pinned = pinned === key ? null : key;
        for (const item of legend.children) item.setAttribute("aria-pressed", String(item === button && pinned !== null));
        hide();
      });
      legend.append(button);
    }

    wrapper.append(plot, tooltip);
    const container = el("div", undefined, "aoc-report-graphic");
    container.append(wrapper, legend);
    if (type === "donut") {
      const total = values.reduce((sum, value) => sum + value, 0);
      if (!total || series.length !== 1 || values.some(value => value < 0)) {
        return el("p", "A donut chart needs a positive total and non-negative values. See the chart data below.", "aoc-report-empty");
      }
      let offset = 0;
      series[0].values.forEach((value, index) => {
        if (value == null) return;
        const color = colors[index % colors.length];
        legendItem(index, labels[index], color);
        if (!value) return;
        const span = value / total * 100;
        const slice = svg("circle", { cx: 300, cy: 116, r: 83, fill: "none",
          stroke: color, "stroke-width": 29, pathLength: 100,
          "stroke-dasharray": span + " " + (100 - span), "stroke-dashoffset": -offset,
          transform: "rotate(-90 300 116)" });
        plot.append(mark(slice, index, labels[index], tooltipNumber.format(value) + " · " + display(span) + "% of total"));
        offset += span;
      });
      const totalText = svg("text", { x: 300, y: 122, "text-anchor": "middle", class: "aoc-report-donut-total", fill: "currentColor" });
      totalText.textContent = display(total);
      plot.append(totalText);
      return container;
    }

    const low = Math.min(0, ...values), high = Math.max(0, ...values);
    const y = value => 195 - (value - low) / (high - low || 1) * 155;
    const groupWidth = 500 / labels.length;
    const x = index => 70 + (index + 0.5) * groupWidth;
    const textAt = (xValue, yValue, text, anchor, className) => {
      const node = svg("text", { x: xValue, y: yValue, "text-anchor": anchor, class: className, fill: "currentColor" });
      node.textContent = text;
      plot.append(node);
    };
    const axisValue = value => Math.abs(value) >= 1000 ? compact.format(value) : display(value);
    for (let tick = 0; tick <= 4; tick++) {
      if (high === low && tick > 0) break;
      const value = low + (high - low) * tick / 4;
      const position = y(value);
      plot.append(svg("line", { x1: 70, x2: 570, y1: position, y2: position, class: "aoc-report-gridline" }));
      textAt(61, position + 4, axisValue(value), "end", "aoc-report-axis");
    }
    const labelStep = Math.ceil(labels.length / 6);
    labels.forEach((label, index) => {
      if (index % labelStep === 0) {
        textAt(x(index), 220, label.length > 12 ? label.slice(0, 11) + "…" : label, "middle",
          index % (labelStep * 2) ? "aoc-report-axis aoc-report-extra-tick" : "aoc-report-axis");
      }
    });
    series.forEach((line, index) => {
      const color = line.color || colors[index % colors.length];
      legendItem(index, line.name, color);
      const barWidth = groupWidth * 0.72 / series.length;
      let previous = null;
      line.values.forEach((value, i) => {
        if (value == null) {
          previous = null;
          return;
        }
        const detail = line.name + " · " + tooltipNumber.format(value);
        if (type === "bar") {
          const bar = svg("rect", { x: x(i) - groupWidth * 0.36 + index * barWidth, y: Math.min(y(0), y(value)),
            width: Math.max(0.5, barWidth - 1), height: Math.max(1, Math.abs(y(value) - y(0))), rx: 2, fill: color });
          plot.append(mark(bar, index, labels[i], detail));
          return;
        }
        if (previous) plot.append(svg("line", { x1: previous.x, y1: previous.y, x2: x(i), y2: y(value),
          stroke: color, "stroke-width": 2.8, "stroke-linecap": "round" }));
        const point = svg("circle", { cx: x(i), cy: y(value), r: 5, fill: color });
        plot.append(mark(point, index, labels[i], detail));
        previous = { x: x(i), y: y(value) };
      });
    });
    return container;
  }

  function chartData(target, title, labels, series, type) {
    const label = title + " chart data";
    const detail = el("details", undefined, "aoc-report-chart-data");
    detail.open = target.querySelector("details")?.open ?? false;
    detail.append(el("summary", "View chart data"), tableNode(["Group", ...series.map(s => s.name)],
      labels.map((group, index) => [group, ...series.map(s => s.values[index])]), label));
    target.replaceChildren(graph(title, labels, series, type), detail);
  }

  // Set up controls once. Only report projections are redrawn as values change.
  const controls = el("div", undefined, "aoc-report-controls aoc-report-card");
  const notice = el("p", "", "aoc-report-status");
  notice.setAttribute("role", "status");
  let dateStart, dateEnd, search;
  if (spec.date) {
    dateStart = el("input");
    dateEnd = el("input");
    dateStart.type = dateEnd.type = "date";
    for (const field of [dateStart, dateEnd]) {
      field.min = spec.date.start;
      field.max = spec.date.end;
    }
    dateStart.value = spec.date.start;
    dateEnd.value = spec.date.end;
    controls.append(labelControl("Start date", dateStart), labelControl("End date", dateEnd));
    const all = el("button", "All available dates");
    all.type = "button";
    all.addEventListener("click", () => {
      dateStart.value = spec.date.start;
      dateEnd.value = spec.date.end;
      render();
    });
    const ranges = el("div", undefined, "aoc-report-segmented");
    ranges.setAttribute("role", "group");
    ranges.setAttribute("aria-label", "Date presets");
    ranges.append(all);
    controls.append(ranges);
    for (const preset of spec.date.presets ?? []) {
      const button = el("button", preset.label);
      button.type = "button";
      button.addEventListener("click", () => {
        const end = new Date(spec.date.end + "T00:00:00Z");
        end.setUTCDate(end.getUTCDate() - preset.days + 1);
        dateStart.value = [end.toISOString().slice(0, 10), spec.date.start].sort().at(-1);
        dateEnd.value = spec.date.end;
        render();
      });
      ranges.append(button);
    }
  }

  const filters = (spec.filters ?? []).map((filter, index) => {
    const choices = [...new Set(dataset.map(row => row[filter.column]).filter(value => value != null))]
      .sort((left, right) => String(left).localeCompare(String(right), undefined, { numeric: true }));
    const picker = el("details", undefined, "aoc-report-picker");
    picker.classList.toggle("aoc-report-single", filter.mode === "select");
    const trigger = el("summary");
    const caption = el("span", filter.label, "aoc-report-field-label");
    const selection = el("strong", "All");
    trigger.append(caption, selection);
    const panel = el("div", undefined, "aoc-report-picker-options");
    const single = filter.mode === "select";
    const options = (single ? [null, ...choices] : choices).map(value => {
      const input = el("input");
      input.type = single ? "radio" : "checkbox";
      input.name = "report-filter-" + index;
      input.checked = value === null;
      const item = labelControl(value === null ? "All" : display(value), input);
      panel.append(item);
      return { input, value, item };
    });
    const selected = () => options.filter(item => item.input.checked && item.value !== null).map(item => item.value);
    if (choices.length > 7) {
      const input = el("input");
      input.type = "search";
      input.placeholder = "Find an option";
      input.setAttribute("aria-label", "Search " + filter.label);
      input.addEventListener("input", event => {
        event.stopPropagation();
        const term = input.value.trim().toLowerCase();
        for (const item of options) item.item.hidden = item.value !== null && !display(item.value).toLowerCase().includes(term);
      });
      panel.prepend(input);
    }
    if (!single) {
      const reset = el("button", "Clear selections", "aoc-report-filter-reset");
      reset.type = "button";
      reset.addEventListener("click", () => {
        for (const option of options) option.input.checked = false;
        selection.textContent = "All";
        render();
      });
      panel.append(reset);
    }
    panel.addEventListener("change", () => {
      const values = selected();
      selection.textContent = values.length === 0 ? "All" : values.length === 1 ? display(values[0]) : values.length + " selected";
      if (single) {
        picker.open = false;
        trigger.focus();
      }
    });
    picker.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !picker.open) return;
      picker.open = false;
      trigger.focus();
    });
    picker.append(trigger, panel);
    picker.addEventListener("toggle", () => {
      if (!picker.open) return;
      controls.querySelectorAll("details[open]").forEach(other => {
        if (other !== picker) other.open = false;
      });
    });
    controls.append(picker);
    return { column: filter.column, values: selected };
  });

  if (spec.table) {
    search = el("input");
    search.type = "search";
    search.maxLength = 120;
    controls.append(labelControl("Search report data", search));
  }
  controls.addEventListener("input", render);
  document.addEventListener("pointerdown", event => {
    controls.querySelectorAll("details[open]").forEach(picker => {
      if (!picker.contains(event.target)) picker.open = false;
    });
  });
  if (controls.children.length) slot("aoc-controls").append(controls);
  slot("aoc-status").append(notice);

  if (data.summary) slot("aoc-summary").append(el("p", data.summary));
  data.sections.forEach((section, i) => {
    const block = headingCard(section.heading);
    block.append(el("p", section.body));
    slot("aoc-section-" + i).append(block);
  });
  data.staticMetrics.forEach((metric, i) => {
    if (spec.metrics?.length && !parts.has("aoc-metric-" + i)) return;
    const value = numberCard("aoc-metric-" + i, metric.label, metric.detail, "snapshot metrics");
    value.textContent = metric.value;
    value.closest(".aoc-report-card").append(el("small", "Saved snapshot"));
  });
  data.staticCharts.forEach((chart, i) => {
    if (spec.charts?.length && !parts.has("aoc-chart-" + i)) return;
    const block = headingCard(chart.title);
    const chartBody = el("div");
    block.append(el("p", chart.period + " · " + chart.source + " · Saved snapshot"), chartBody);
    chartData(chartBody, chart.title, chart.labels, chart.series, chart.type);
    slot("aoc-chart-" + i, "snapshot charts").append(block);
  });
  const liveMetrics = (spec.metrics ?? []).map((metric, i) => numberCard("aoc-live-metric-" + i, metric.label, "", "filtered metrics"));

  const charts = (spec.charts ?? []).map((definition, i) => {
    const card = headingCard(definition.title);
    const body = el("div");
    let type = definition.type;
    if (definition.switchable) {
      const choices = el("div", undefined, "aoc-report-segmented");
      choices.setAttribute("role", "group");
      choices.setAttribute("aria-label", definition.title + " chart type");
      for (const [label, value] of [["Bar", "bar"], ["Line", "line"], ["Donut", "donut"]]) {
        const button = el("button", label);
        button.type = "button";
        button.setAttribute("aria-pressed", String(value === type));
        button.addEventListener("click", () => {
          if (type === value) return;
          type = value;
          for (const child of choices.children) child.setAttribute("aria-pressed", String(child === button));
          render();
        });
        choices.append(button);
      }
      card.append(choices);
    }
    card.append(body);
    slot("aoc-live-chart-" + i, "filtered charts").append(card);
    return { definition, body, chartType: () => type };
  });

  const calculatorInputs = (spec.inputs ?? []).map((input, i) => {
    const field = el("input");
    field.type = input.type;
    for (const property of ["min", "max", "step", "value"]) field[property] = input[property];
    const value = el("output", display(input.value));
    value.setAttribute("aria-label", input.label + " value");
    field.addEventListener("input", render);
    const card = el("div", undefined, "aoc-report-card");
    card.append(labelControl(input.label, field), value);
    slot("aoc-calculator-" + i, "calculator inputs").append(card);
    return { field, value, input };
  });
  const results = (spec.calculations ?? []).map((calculation, i) =>
    numberCard("aoc-calculator-" + ((spec.inputs?.length ?? 0) + i), calculation.label, "", "calculator results"));
  if (data.notes.length) {
    const notes = el("ul");
    data.notes.forEach(note => notes.append(el("li", note)));
    const block = headingCard("Notes & coverage");
    block.append(notes);
    slot("aoc-notes").append(block);
  }
  const table = spec.table || data.table ? slot("aoc-table") : null;
  let sortIndex = -1, sortDirection = 1;

  function aggregate(def, active) {
    if (active === null) return null;
    if (def.op === "count") return active.length;
    const values = active.map(row => row[def.column]).filter(v => v !== null);
    if (!values.length) return null;
    const sum = values.reduce((a, b) => a + b, 0);
    return def.op === "sum" ? sum : sum / values.length;
  }

  function calculate(formula, inputValues, metrics) {
    const stack = [];
    for (const token of formula) {
      if (typeof token === "number") {
        stack.push(token);
      } else if (token.startsWith("input:") || token.startsWith("metric:")) {
        const [type, index] = token.split(":");
        stack.push((type === "input" ? inputValues : metrics)[Number(index)]);
      } else {
        const right = stack.pop(), left = stack.pop();
        if (!Number.isFinite(left) || !Number.isFinite(right) || (token === "/" && right === 0)) return null;
        const value = token === "+" ? left + right : token === "-" ? left - right : token === "*" ? left * right : left / right;
        if (!Number.isFinite(value) || Math.abs(value) > 1e15) return null;
        stack.push(value);
      }
    }
    return stack[0];
  }

  function render() {
    const outside = spec.date && (!dateStart.value || !dateEnd.value || dateStart.value > dateEnd.value
      || dateStart.value < spec.date.start || dateEnd.value > spec.date.end);
    const selected = filters.map(filter => ({ column: filter.column, values: filter.values() }));
    const query = (search?.value ?? "").trim().toLowerCase();
    const active = outside ? null : dataset.filter(row =>
      (!spec.date || (row[spec.date.column] && row[spec.date.column] >= dateStart.value && row[spec.date.column] <= dateEnd.value))
      && selected.every(filter => !filter.values.length || filter.values.includes(row[filter.column]))
      && (!query || row.some(value => value != null && String(value).toLowerCase().includes(query))));
    notice.textContent = outside
      ? "Data is unavailable for that date range. Available coverage: " + spec.date.start + " to " + spec.date.end + "."
      : data.table ? active.length + " of " + dataset.length + " saved rows" + (spec.date ? " · Coverage: " + spec.date.start + " to " + spec.date.end : "") : "";

    const measures = (spec.metrics ?? []).map((definition, i) => {
      const value = aggregate(definition, active);
      setValue(liveMetrics[i], value, definition.unit);
      return value;
    });

    for (const { definition, body, chartType } of charts) {
      const groups = new Map();
      for (const row of active ?? []) {
        const key = row[definition.groupBy];
        if (key == null) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      const labels = [...groups.keys()].sort((a, b) =>
        typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true }));
      chartData(body, definition.title, labels.map(display), [{ name: definition.unit || definition.title,
        values: labels.map(label => aggregate(definition, groups.get(label))) }], chartType());
    }

    if (table) {
      const displayed = sortIndex < 0 ? (active ?? []) : [...(active ?? [])].sort((a, b) => {
        const left = a[sortIndex], right = b[sortIndex];
        if (left == null || right == null) return Number(left == null) - Number(right == null);
        const order = typeof left === "number" && typeof right === "number"
          ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true });
        return order * sortDirection;
      });
      const selectColumn = (index) => {
        sortDirection = index === sortIndex ? -sortDirection : 1;
        sortIndex = index;
        render();
        table.querySelectorAll("th button")[index]?.focus();
      };
      table.replaceChildren(tableNode(columns, displayed, "Report data", spec.table
        ? { index: sortIndex, direction: sortDirection, select: selectColumn } : null));
    }

    const inputValues = calculatorInputs.map(({ field, value, input }) => {
      const number = field.valueAsNumber;
      const usable = Number.isFinite(number) && number >= input.min && number <= input.max ? number : null;
      setValue(value, usable);
      return usable;
    });
    (spec.calculations ?? []).forEach((calc, i) => setValue(results[i], calculate(calc.formula, inputValues, measures), calc.unit));
  }

  // Author-provided sections can opt into a trusted tab set. Only the
  // immediate labelled sections participate.
  main.querySelectorAll("[data-report-tabs]").forEach((group, index) => {
    const sections = Array.from(group.children).filter(node => node.localName === "section" && node.getAttribute("aria-label")).slice(0, 8);
    if (sections.length < 2) return;
    const tabList = el("div", undefined, "aoc-report-tabs");
    tabList.setAttribute("role", "tablist");
    tabList.setAttribute("aria-label", group.getAttribute("aria-label") || "Report sections");
    const buttons = sections.map((section, i) => {
      const button = el("button", section.getAttribute("aria-label"));
      button.type = "button";
      button.id = "report-tab-" + index + "-" + i;
      button.setAttribute("role", "tab");
      section.id = "report-tab-panel-" + index + "-" + i;
      section.setAttribute("role", "tabpanel");
      section.setAttribute("aria-labelledby", button.id);
      button.setAttribute("aria-controls", section.id);
      button.addEventListener("click", () => activate(i));
      button.addEventListener("keydown", event => {
        const next = event.key === "ArrowRight" ? (i + 1) % sections.length
          : event.key === "ArrowLeft" ? (i + sections.length - 1) % sections.length
          : event.key === "Home" ? 0 : event.key === "End" ? sections.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault();
        activate(next);
        buttons[next].focus();
      });
      tabList.append(button);
      return button;
    });
    function activate(current) {
      buttons.forEach((button, i) => {
        button.setAttribute("aria-selected", String(i === current));
        button.tabIndex = i === current ? 0 : -1;
        sections[i].hidden = i !== current;
      });
    }
    group.prepend(tabList);
    activate(0);
  });

  document.head.append(el("style", "[hidden]{display:none!important}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}"));
  const themes = el("div", undefined, "aoc-report-segmented aoc-report-theme");
  themes.setAttribute("role", "group");
  themes.setAttribute("aria-label", "Report appearance");
  for (const [label, theme] of [["System", ""], ["Light", "light"], ["Dark", "dark"]]) {
    const button = el("button", label);
    button.type = "button";
    button.setAttribute("aria-pressed", String(theme === ""));
    button.addEventListener("click", () => {
      document.documentElement.dataset.theme = theme;
      for (const child of themes.children) child.setAttribute("aria-pressed", String(child === button));
    });
    themes.append(button);
  }
  render();
  document.body.replaceChildren(themes, main);
}

