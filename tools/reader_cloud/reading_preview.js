// The preview shell is shared by static pages and full-corpus routes.
const panel = document.getElementById("preview");
const button = document.getElementById("open");
const automatic = mode === "auto";
let savedSession;
button.hidden = false;
if (automatic) {
  try {
    const entry = JSON.parse(localStorage.getItem("flutter.reader.session.v1"));
    const saved = typeof entry === "string" ? JSON.parse(entry) : entry;
    savedSession = saved;
    if (Number.isFinite(saved?.marginOffset))
      panel.style.setProperty("--offset", saved.marginOffset + "px");
    const rail = JSON.parse(localStorage.getItem("flutter.reader.library.width"));
    if (Number.isFinite(rail)) panel.style.setProperty("--library-width", rail + "px");
    if (JSON.parse(localStorage.getItem("flutter.reader.bookmarks.bar")) !== false)
      panel.classList.add("bookmarks-enabled");
    if (localStorage.getItem("flutter.reader.library.commentaries") === "false")
      panel.classList.add("no-companions");
    const font = JSON.parse(localStorage.getItem("flutter.romanFontName"));
    if (font === "Literata" || font === "TPR Serif" || font === "System Font")
      panel.style.setProperty(
        "--roman",
        font === "Literata"
          ? "Literata"
          : font === "TPR Serif"
            ? "TPRRoman"
            : "system-ui",
      );
    if (
      JSON.parse(localStorage.getItem("flutter.reader.centerText")) ??
      saved?.chant
    )
      panel.classList.add("centered");
    if (saved?.textSize >= 12 && saved.textSize <= 64)
      panel.style.setProperty("--size", saved.textSize + "px");
    if (saved?.lineSpacing >= 1 && saved.lineSpacing <= 3)
      panel.style.setProperty("--leading", saved.lineSpacing);
  } catch {
    /* Keep the default typography when storage is unavailable. */
  }
}
const rowsById = new Map(
  Array.from(panel.querySelectorAll("article [id]"), (row) => [row.id, row]),
);
const sharedUrl = new URL(location.href);
if (sharedUrl.searchParams.has("via")) {
  sharedUrl.searchParams.delete("via");
  history.replaceState(history.state, "", sharedUrl.href);
}
if (typeof history.state?.tpr === "string")
  panel.dataset.entry = history.state.tpr;
const normalizedUrl = new URL(sharedUrl);
if (normalizedUrl.pathname.startsWith("/web/read/"))
  normalizedUrl.pathname = normalizedUrl.pathname.slice(4);
const address = parseReadingAddress(normalizedUrl, [previewRecord]);
function openingTabCount() {
  let session = savedSession;
  try {
    session = JSON.parse(sessionStorage.getItem("tpr.trail")) ?? session;
  } catch {
    // Use the saved session when browser storage is restricted.
  }
  const tabs = session?.tabs;
  if (!Array.isArray(tabs) || !tabs.length) return 1;
  // Match the reader's restore, blank-tab reuse and new document paths.
  const tab = tabs[session.selected];
  const current = tab?.trail?.[tab.index];
  if (!current?.at || (current.searching && current.title === "New tab" && !current.page))
    return tabs.length;
  if (panel.dataset.entry && tabs.some(t =>
    Array.isArray(t?.trail) && t.trail.some(loc => loc?.entryId === panel.dataset.entry)))
    return tabs.length;
  const from = address?.from || `p${previewRecord.start}-1`;
  const place = previewRecord.book + ":" + from.slice(1).replace("-", ":");
  return tabs.length + Number(current.searching || current.at !== place);
}
const articleView = panel.querySelector("article");
if (automatic) {
  for (const a of panel.querySelectorAll(".shelf nav a")) {
    if (a.pathname === "/read/" + previewRecord.key)
      a.setAttribute("aria-current", "page");
  }
  for (const row of rowsById.values()) {
    if (row.firstElementChild?.textContent.trim().endsWith("?"))
      row.firstElementChild.classList.add("question");
    // As in pali_quotes.dart, tighten printed spaces without changing the
    // textContent or UTF-16 boundaries used for selections, highlights and audio.
    const line = row.firstElementChild;
    if (line?.lang === "pi" && line.childElementCount === 0 && !row.matches("h2")) {
      const text = line.textContent;
      if (!text.includes("’") && !text.includes("‘")) continue;
      let start = 0;
      for (const match of text.matchAll(/ /g)) {
        const i = match.index;
        if (text[i + 1] !== "’" && text[i - 1] !== "‘" &&
            !(text[i - 1] === "’" && text[i - 2] !== "’")) continue;
        if (!start) line.textContent = "";
        const space = document.createElement("span");
        space.hidden = true;
        space.textContent = " ";
        line.append(text.slice(start, match.index), space);
        start = match.index + 1;
      }
      if (start) line.append(text.slice(start));
    }
  }
}
// Keep the bilingual HTML readable while fetching only selected layers.
function staticTranslations() {
  const node = document.getElementById("translation-data");
  if (!node || !address) return null;
  const { translations, ids, revisions } = JSON.parse(node.textContent);
  let { primary, secondary, layout, widths } = address.options;
  if (!primary) {
    try {
      const saved = JSON.parse(
        localStorage.getItem("flutter.reader.layout.v1"),
      );
      const pref = typeof saved === "string" ? JSON.parse(saved) : saved;
      if (pref?.mode === "interleaved" && !pref.language && !pref.category) {
        primary = pref.second;
        secondary = JSON.parse(
          localStorage.getItem("flutter.reader.secondaryTranslation"),
        );
      }
    } catch {
      /* HTML defaults remain available. */
    }
  }
  if (!primary) return null;
  const available = (lang) =>
    lang === "en" || Object.hasOwn(translations, lang);
  if (!available(primary)) return null;
  const langs = [primary];
  if (secondary && secondary !== primary && available(secondary))
    langs.push(secondary);
  const languages = ["pi", ...langs],
    extra = {};
  const columns = layout === "columns" || layout === "split";
  const sizes = widths?.split(",").map(Number);
  const weights =
    sizes?.length === languages.length ? sizes : languages.map(() => 1);
  async function showLayers() {
    await Promise.all(langs.filter(lang => lang !== "en").map(async lang => {
      const response = await fetch(translations[lang]);
      if (!response.ok) throw Error("Translation unavailable");
      const lines = await response.json();
      if (!Array.isArray(lines) || lines.length !== ids.length)
        throw Error("Incorrect translation length");
      translations[lang] = lines;
    }));
    if (!panel.isConnected || !getSelection()?.isCollapsed) return;
    articleView.classList.toggle("parallel", columns);
    articleView.style.setProperty(
      "--columns",
      weights.map((n) => n + "fr").join(" "),
    );
    ids.forEach((id, i) => {
      const row = rowsById.get(id);
      if (!row) return;
      const original = row.querySelector("[lang=pi]");
      const english = row.querySelector("[lang=en]")?.textContent || "";
      row.replaceChildren();
      if (original) {
        original.dataset.layer = "pi";
        row.append(original);
      }
      for (const lang of langs) {
        const text = lang === "en" ? english : translations[lang][i];
        if (lang === langs[1] && text) extra[id] = text;
        if (!text && !columns) continue;
        const el = document.createElement("span");
        el.lang = lang;
        el.dataset.layer = lang;
        el.textContent = text || "";
        row.append(el);
      }
    });
    if (target && !navigated) target.scrollIntoView({ block: "start" });
  }
  // Flutter resolves the same language choices independently from its packs.
  showLayers().catch(() => readingMetric("translation", "unavailable"));
  return {
    languages,
    widths: weights,
    layout: columns ? "columns" : "interleaved",
    extra,
    revisions,
    spans: [],
    status: "none",
  };
}
const view =
  JSON.parse(articleView.dataset.view || "null") || staticTranslations();
if (automatic && view?.languages.length === 1)
  articleView.classList.add("single-language");
if (view) {
  window.tprSelectionLink = (payload) =>
    selectionLink(previewRecord, view, JSON.parse(payload));
  view.url = normalizedUrl.pathname + sharedUrl.search + sharedUrl.hash;
  articleView.dataset.view = JSON.stringify(view);
}
// Match the opening and controls used by the reader while it starts.
const firstPassage = rowsById.values().next().value;
const opening =
  automatic && articleView.classList.contains("titled") && firstPassage?.matches("h2")
    ? firstPassage
    : null;
if (automatic) {
  const name = previewRecord.title || articleView.querySelector("h1").textContent;
  const [ref, title] = name.split(/ {2,}/);
  const selected = panel.querySelector(".work-row[aria-current]");
  const previous = panel.querySelector(".work-row[data-previous]");
  if (previous) {
    const link = document.createElement("a");
    link.className = "previous";
    link.href = previous.href;
    for (const part of previous.dataset.previous.split(/ {2,}/)) {
      const name = document.createElement("span");
      name.textContent = part;
      link.append(name);
    }
    articleView.prepend(link);
  }
  if (opening) {
    if (!title) articleView.querySelector("h1").hidden = true;
    // Preserve the text and UTF-16 offsets used by highlights and shares.
    const line = opening.querySelector('[data-layer="pi"]');
    const text = line?.firstChild;
    if (text?.nodeType === Node.TEXT_NODE && !line.querySelector("mark")) {
      const number = text.data.match(/^(?:\(\d+\)\s*(?:\d+\s*)?|\d+(?:\s*[-–—]\s*\d+)*)\.\s*(?=[^\d\s])/);
      if (number) {
        text.splitText(number[0].length);
        const prefix = document.createElement("span");
        prefix.hidden = true;
        text.before(prefix);
        prefix.append(text);
      }
    }
  }
  const header = panel.querySelector("header");
  const tools = header.querySelector(".tools");
  const appearance = tools.querySelector('[data-tool="appearance"]');
  const codes = {annya_chant_daily:"DC",annya_chant_meditators:"CM",annya_chant_safeguards:"SR",
    annya_iit_chants:"IIT",annya_sbs_chants:"SBS",annya_chant_dhammayut:"DhG",
    annya_chant_nissarana:"NV",annya_chant_nauyana:"NU",annya_chant_bhavana:"BV"};
  const words = ref.split(/[\s_-]+/).filter(Boolean);
  const book = previewRecord.book;
  const code = title ? (ref.length > 7 ? ref.replaceAll(" ", "") : ref)
    : codes[book] || (book.length <= 7 && !book.includes("_") ? book
      : words.length > 1 ? words.slice(0, 4).map(w => Array.from(w)[0]).join("").toUpperCase()
      : Array.from(ref).slice(0, 4).join(""));
  const mobile = document.createElement("div");
  mobile.className = "phone-nav";
  function tool(label, intent, path) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", label);
    if (intent) {
      b.dataset.tool = intent;
      b.hidden = true;
    } else b.disabled = true;
    if (path) b.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>';
    return b;
  }
  const section = tool("Sections", "sections", "m7 10 5 5 5-5");
  const label = document.createElement("span");
  label.textContent = code;
  section.prepend(label);
  tools.prepend(section);
  const address = tools.querySelector("a span");
  address.textContent = selected?.querySelector("span")?.textContent || title || ref;
  const voice = tool("Voice and playback", "voice", "M3 10h4l5-5v14l-5-5H3z M16 9q3 3 0 6 M19 6q5 6 0 12");
  appearance.before(voice);
  const dots = "M4 12h1m6.5 0h1m6.5 0h1";
  const back = "M15.5 5l-7 7 7 7";
  const forward = "M8.5 5l7 7-7 7";
  const close = "M6 6l12 12M18 6 6 18";
  const chat = "M3 4h18v13H7l-4 4z";
  const counter = tool("Tabs", "tabs");
  counter.append(labelNode("span", String(openingTabCount())));
  mobile.append(
    tool("Back", "back", back),
    tool("Forward", null, forward),
    tool("Library", "library", "M4 4v16 M9 4v16 M14 4v16 M17 4l4 16"),
    counter,
    tool("Feedback", "feedback", chat),
    tool("More", "more", dots)
  );
  header.append(mobile);

  // Match the single opening tab and the responsive navigation controls.
  // These use the same queued actions as the phone toolbar during startup.
  const strip = header.querySelector(".strip");
  const tab = strip.querySelector("span");
  tab.className = name.length > 24 ? "long-tab" : "";
  tab.textContent = "";
  function labelNode(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  }
  if (title) tab.append(labelNode("small", ref));
  tab.append(labelNode("span", title || ref), tool("Close tab", "close-tab", close));
  strip.prepend(tool("Search tabs", "tabs", "M6 9l6 6 6-6"));
  strip.append(tool("New tab", "new-tab", "M4 12h16M12 4v16"));
  const field = address.parentElement;
  field.before(tool("Back", "back", back), tool("Forward", null, forward));
  field.after(tool("Reading layout", "layout", "M12 4v16 M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3Z"));
  tools.append(tool("Bookmark", "bookmark", "M5 3h14v18l-7-5-7 5Z"), tool("More", "more", dots));
  if (title) address.before(labelNode("strong", ref));
  field.append(labelNode("kbd", /Mac/.test(navigator.platform) ? "⌘ L" : "Ctrl L"));
  const feedback = tool("Feedback", "feedback", chat);
  feedback.className = "feedback";
  feedback.append(labelNode("span", "Feedback"));
  header.append(feedback);

  const shelf = panel.querySelector(".reader-library");
  if (shelf && selected) {
    const nav = shelf.querySelector("nav");
    const head = shelf.querySelector(".library-head");
    head.append(tool("Library settings", "library-settings", dots), tool("Close library", "library", close));
    const groups = {
      "Sutta Piṭaka": "Discourses", "Vinaya Piṭaka": "Monastic Discipline",
      "Abhidhamma Piṭaka": "Higher Teachings", "Dīgha Nikāya": "Long Discourses",
      "Majjhima Nikāya": "Middle-Length Discourses", "Saṃyutta Nikāya": "Connected Discourses",
      "Aṅguttara Nikāya": "Numbered Discourses", "Khuddaka Nikāya": "Minor Collection",
      "Aṭṭhakathā": "Commentary", "Ṭīkā": "Subcommentary", "Añña": "Other Works",
    };
    const path = JSON.parse(nav.dataset.path || "[]").map(key => groups[key] || key);
    if (path.length) {
      const crumbs = document.createElement("div");
      crumbs.className = "crumbs";
      for (const part of path) crumbs.append(labelNode("bdi", part));
      field.prepend(crumbs);
    }
    const inset = /^(SN|AN) /.test(ref) ? 100 : /^(MN|DN) /.test(ref) || !/\d/.test(ref) ? 48 : 86;
    nav.style.setProperty("--ref-width", inset + "px");
    const companions = JSON.parse(nav.dataset.companions || "[]");
    if (companions.length && !panel.classList.contains("no-companions")) {
      const links = document.createElement("div");
      links.className = "companions";
      companions.forEach((key, i) => {
        const label = groups[key] || key;
        const link = tool(label, "companion:" + i);
        link.textContent = label;
        links.append(link);
      });
      selected.after(links);
    }
    // Mirror libraryStart, including the ancestors visible near the beginning.
    const preceding = Array.from(nav.querySelectorAll(".work-row")).indexOf(selected);
    const chanting = previewRecord.source === "tpr-chanting";
    if (chanting) panel.classList.add("chanting");
    if (path.length && preceding < 8) {
      const roots = ["Monastic Discipline", "Discourses", "Higher Teachings", "Commentary",
        "Subcommentary", "Other Works", "Chanting"];
      const ancestors = roots.slice(0, Math.max(0, roots.indexOf(path[0]))).concat(path);
      nav.prepend(...ancestors.map((text) => {
        const el = labelNode("a", text);
        el.className = "group" + (path.includes(text) ? " expanded" : "");
        el.href = "/library";
        return el;
      }));
    }
    function alignLibrary() {
      if (!shelf.clientWidth) return;
      const count = Math.min(8, Math.max(0, Math.floor((innerHeight - 200) / 130)));
      let first = selected;
      for (let i = 0; i < count && first.previousElementSibling; ++i)
        first = first.previousElementSibling;
      shelf.scrollTop = Math.min(first.offsetTop - nav.firstElementChild.offsetTop,
        nav.offsetTop + nav.offsetHeight + 12 - shelf.clientHeight);
    }
    alignLibrary();
    const sizes = new ResizeObserver(alignLibrary);
    sizes.observe(shelf);
    panel.addEventListener("tpr-visible", () => sizes.disconnect(), {once:true});
  }
}
// Local User Timing entries only. No location, text, query or revision.
function readingMetric(stage, outcome) {
  performance.mark("tpr.reader." + stage, { detail: { outcome } });
}
const target = rowsById.get(view?.spans[0]?.id || address?.from);
// Volumes without a discourse reference use the current section above
// the phone's scrolling pane. Match that inset before anchoring the link.
if (automatic && target && previewRecord.key.startsWith("vol/") && !opening) {
  const container = target.closest(".passage-group") || target;
  let heading = container.previousElementSibling;
  while (heading && !heading.matches("h2")) heading = heading.previousElementSibling;
  const section = heading?.querySelector('[data-layer="pi"]')?.textContent;
  if (section) {
    const header = panel.querySelector("header");
    header.dataset.section = section;
    const label = heading.querySelector('[data-layer="en"]')?.textContent;
    if (label) header.querySelector(".tools a span").textContent = label.replace(/^\d+\.\s+/, "");
  }
}
if (
  !address ||
  (address.from && !target) ||
  (address.to && !rowsById.has(address.to))
) {
  const notice = document.createElement("p");
  notice.textContent =
    "This link could not be matched to a passage. The full document is available below.";
  panel.querySelector("article").prepend(notice);
  button.hidden = true;
}
const valid = !button.hidden;
if (automatic) button.hidden = true;
readingMetric("resolve", !valid ? "unavailable" : "success");
readingMetric("highlight", view?.status || "none");
function clipIcon(item) {
  item.classList.add("clip-action");
  item.insertAdjacentHTML("afterbegin", '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 10h20M5 4l4 6m2-6 4 6m2-6 4 6"/></svg>');
}
if (view?.spans.length) {
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "Clear highlight";
  dismiss.onclick = () => {
    for (const mark of articleView.querySelectorAll("mark")) {
      mark.replaceWith(...mark.childNodes);
    }
    articleView.normalize();
    panel.dataset.dismissed = "true";
    view.dismissed = true;
    articleView.dataset.view = JSON.stringify(view);
    dismiss.remove();
  };
  button.before(dismiss);
  document.addEventListener("DOMContentLoaded", () => {
    if (!dismiss.isConnected || !window.tprOpenClip) return;
    const spans = view.spans.map(s => ({ ...s, start:s.left, end:s.right }));
    const link = selectionLink(previewRecord, view, spans);
    if (!link) return;
    const clip = document.createElement("button");
    clip.type = "button";
    clip.textContent = "Clip";
    clipIcon(clip);
    clip.onclick = () => {
      const excerpt = spans.map((s,i) =>
        (i && s.id !== spans[i-1].id ? "\n" : "") + s.text.slice(s.left,s.right)
      ).join("\n");
      const source = articleView.querySelector("h1").textContent.trim().replace(/ {2,}/, " · ");
      window.tprOpenClip(link, excerpt, "selection", excerpt + "\n\n" + source);
    };
    dismiss.addEventListener("click", () => clip.remove());
    dismiss.before(clip);
  }, {once:true});
}
if (target) {
  const appLink = panel.querySelector("#open-app");
  if (appLink) {
    const path = new URL(appLink.href).searchParams.get("tpr_path") || normalizedUrl.pathname;
    const pali = !address.options.script || address.options.script.toLowerCase() === "latn"
      ? target.querySelector('[data-layer="pi"]')?.textContent : null;
    appLink.href = originalAppHref(previewRecord, JSON.parse(appLink.dataset.pages || "[]"), path, target.id, pali);
  }
  target.classList.add("destination");
  target.scrollIntoView({ block: "start" });
}
// Font and viewport changes can move the anchor without user navigation.
let navigated = false;
for (const type of ["touchmove", "wheel", "keydown"]) {
  panel.addEventListener(
    type,
    () => {
      navigated = true;
    },
    { passive: true },
  );
}
panel.addEventListener("pointerdown", (e) => {
  if (e.target === panel) navigated = true;
});
const pointers = new Set();
let quietAt = 0,
  stopped = false,
  running = false;
const interaction = () => {
  quietAt = performance.now() + 320;
};
for (const type of ["scroll", "touchmove", "wheel", "keydown"])
  panel.addEventListener(type, interaction, { passive: true });
panel.addEventListener("pointerdown", (e) => {
  pointers.add(e.pointerId);
  interaction();
});
function released(e) {
  if (pointers.delete(e.pointerId)) interaction();
}
function resetGesture() {
  pointers.clear();
  interaction();
}
window.addEventListener("pointerup", released);
window.addEventListener("pointercancel", released);
window.addEventListener("blur", resetGesture);
window.addEventListener("resize", interaction);
// Mirror the reader's scale-down title without changing the selectable text.
function fitTitle() {
  const line = opening?.querySelector("[data-layer]");
  if (!line) return;
  line.style.fontSize = "";
  line.style.whiteSpace = "nowrap";
  // scrollWidth omits overflow to the left of a centered heading. Measure
  // the entire run, including both ends, before allowing it to wrap.
  const run = document.createRange();
  run.selectNodeContents(line);
  const width = line.getBoundingClientRect().width;
  const natural = run.getBoundingClientRect().width;
  if (width && natural > width) {
    const size = parseFloat(getComputedStyle(line).fontSize);
    const minimum = articleView.clientWidth < 620 ? 25 : 36;
    let fitted = Math.max(minimum, size * (width - 1) / natural);
    line.style.fontSize = fitted + "px";
    // Fixed tracking and fractional glyph widths do not scale with the font.
    const actual = run.getBoundingClientRect().width;
    if (actual > width && fitted > minimum) {
      fitted = Math.max(minimum, fitted * (width - 1) / actual);
      line.style.fontSize = fitted + "px";
    }
  }
  line.style.whiteSpace = "";
}
function headerBottom() {
  return Math.max(
    0,
    panel.querySelector("header").getBoundingClientRect().bottom +
      (parseFloat(getComputedStyle(panel).getPropertyValue("--reader-inset")) || 0),
  );
}
let loading = false,
  pending = false,
  initializer,
  deadline;

// The shared URL stays intact. Flutter requests a separate viewport snapshot
// after loading the corpus and once more before taking over the screen.
const orderedRows = [...rowsById.values()];
// In-memory only. Never let a deferred tap survive a history traversal.
let navigation = 1, actionSequence = 0, leaving = false;
function invalidatePreview() {
  if (!panel.isConnected) return;
  navigation++;
  delete panel.dataset.intent;
  cancelTool();
}
addEventListener("pagehide", () => { leaving = true; invalidatePreview(); });
addEventListener("pageshow", () => { leaving = false; });
addEventListener("popstate", invalidatePreview);
function firstVisible(top) {
  let low = 0,
    high = orderedRows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    // Don't force layout inside a skipped group to find the visible one.
    const row = orderedRows[mid];
    const group = row.parentElement;
    const box = group === articleView ? null : group.getBoundingClientRect();
    if (box && box.bottom <= top) low = mid + 1;
    else if (box && box.top > top) high = mid;
    else if (row.getBoundingClientRect().bottom > top) high = mid;
    else low = mid + 1;
  }
  return orderedRows[low] || orderedRows.at(-1);
}
panel.addEventListener("tpr-snapshot", () => {
  const top = headerBottom();
  const targetTop = target?.getBoundingClientRect().top;
  // Scroll margin can expose the tail of the preceding line.
  const row =
    targetTop >= top && targetTop < innerHeight && !navigated
      ? target
      : firstVisible(top + (automatic ? 1 : 0));
  const rect = row?.getBoundingClientRect();
  // Flutter promotes the opening passage into a single item containing the
  // previous link, reference, title and divider. Measure the whole item.
  const start = row && row === opening ? articleView.getBoundingClientRect().top : rect?.top;
  const fraction = rect?.bottom > start
    ? Math.max(0, (top - start) / (rect.bottom - start))
    : 0;
  panel.dataset.cursor = row?.id || "";
  panel.dataset.ticket = "v1." + navigation + "." + actionSequence;
  panel.dataset.progress = String(fraction);
  panel.dataset.hold = String(
    stopped || leaving ||
      document.hidden ||
      pointers.size > 0 ||
      performance.now() < quietAt ||
      !getSelection().isCollapsed ||
      !!document.querySelector(".tpr-composer[open]") ||
      !!panel.querySelector(".range-marks > *, .share-actions"),
  );
});
// Remember the visible row before reflow, even when the original link was
// several chapters away. Do not overwrite the saved position mid-resize.
let viewportWidth = panel.clientWidth;
let lastRow = target;
let lastFraction = 0;
panel.addEventListener(
  "scroll",
  () => {
    if (viewportWidth !== panel.clientWidth) return;
    panel.dispatchEvent(new Event("tpr-snapshot"));
    lastRow = rowsById.get(panel.dataset.cursor);
    lastFraction = Number(panel.dataset.progress);
  },
  { passive: true },
);
const reflow = new ResizeObserver(() => {
  if (viewportWidth === panel.clientWidth || !panel.isConnected) return;
  viewportWidth = panel.clientWidth;
  fitTitle();
  if (!lastRow || !getSelection().isCollapsed) return;
  const box = lastRow.getBoundingClientRect();
  const top = headerBottom();
  const start = lastRow === opening ? articleView.getBoundingClientRect().top : box.top;
  panel.scrollTop += start - top + (box.bottom - start) * lastFraction;
});
reflow.observe(panel);
if (automatic)
  (window.tprPreviewFontsReady || document.fonts.ready).then(() => {
    if (!panel.isConnected || navigated || !getSelection().isCollapsed) return;
    fitTitle();
    if (target && !pointers.size)
      target.scrollIntoView({ block: "start" });
  });
panel.addEventListener(
  "tpr-visible",
  () => {
    finishTool("open");
    clearTimeout(deadline);
    reflow.disconnect();
    window.removeEventListener("pointerup", released);
    window.removeEventListener("pointercancel", released);
    window.removeEventListener("blur", resetGesture);
    window.removeEventListener("resize", interaction);
    // Keep the fragment on older clients that normalized it during startup.
    if (
      !location.hash &&
      sharedUrl.hash &&
      sharedUrl.pathname === location.pathname &&
      sharedUrl.search === location.search
    ) {
      history.replaceState(history.state, "", sharedUrl.href);
    }
    readingMetric("handoff", "success");
    performance.mark("reader-target-visible");
    reportPreviewDuration("preview.handoff", performance.now());
    // Flutter has verified its first visible row. Route input there immediately.
    panel.inert = true;
    panel.style.pointerEvents = "none";
    if (panel.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const fade = panel.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 140,
        easing: "ease-out",
        fill: "forwards",
      });
      fade.finished.then(() => panel.remove(), () => panel.remove());
    } else panel.remove();
  },
  { once: true },
);
panel.addEventListener("tpr-unavailable", failed, { once: true });

function failed() {
  if (stopped || !panel.isConnected) return;
  finishTool("failed");
  stopped = true;
  button.hidden = false;
  for (const tool of panel.querySelectorAll("[data-tool]")) tool.hidden = true;
  clearTimeout(deadline);
  readingMetric("handoff", "failure");
  window.tprObserve?.("ready", "failure");
  pending = false;
  panel.inert = false;
  button.disabled = false;
  button.textContent = "Reload reader";
  button.addEventListener(
    "click",
    (event) => {
      event.stopImmediatePropagation();
      location.reload();
    },
    { capture: true, once: true },
  );
}
function startReader(engine) {
  if (stopped) return;
  initializer = engine;
  if (pending) activate().catch(failed);
}

async function activate() {
  if (running || stopped) return;
  window.tprObserve?.("activate", "");
  if (!initializer) {
    pending = true;
    button.textContent = "Loading reader…";
    if (!loading) {
      loading = true;
      loadFlutter().catch(failed);
    }
    return;
  }
  running = true;
  button.disabled = true;
  pending = false;
  for (const el of document.getElementById("support").content.children) {
    if (el.tagName === "LINK") {
      const link = el.cloneNode();
      link.href = el.dataset.href;
      document.head.append(link);
    }
    if (el.tagName === "SCRIPT") {
      const script = document.createElement("script");
      script.async = false;
      script.src = el.dataset.src;
      await new Promise((resolve, reject) => {
        script.onload = resolve;
        script.onerror = reject;
        document.body.append(script);
      });
    }
  }
  const restore = window.tprPreviewFonts?.();
  try {
    const engine = await initializer.initializeEngine();
    await engine.runApp();
  } finally {
    restore?.();
  }
  // Selection or a long gesture may keep the ready reader covered indefinitely.
  clearTimeout(deadline);
}

function begin() {
  if (!valid || pending || running || stopped) return;
  dispatchEvent(new Event("tpr-start-reader"));
  if (automatic) button.hidden = true;
  deadline = setTimeout(failed, 90000);
  activate().catch(failed);
}
button.addEventListener("click", begin);
const reduced =
  navigator.connection?.saveData ||
  matchMedia("(prefers-reduced-data: reduce)").matches;
const feedback = document.createElement("div");
feedback.className = "pending-tool";
feedback.hidden = true;
feedback.innerHTML = '<span role="status"></span><button type="button">Cancel</button>';
panel.append(feedback);
function reportPreviewDuration(name, duration) {
  if (duration >= 0 && duration <= 3600000)
    window.tprObserve?.("point", name, JSON.stringify({duration_ms: Math.round(duration)}));
}
function finishTool(outcome) {
  if (feedback.hidden) return;
  feedback.hidden = true;
  const tap = performance.getEntriesByName("tpr.toolbar.tap").slice(-1)[0];
  if (!tap) return;
  performance.measure("tpr.toolbar." + outcome, "tpr.toolbar.tap");
  if (outcome === "open") reportPreviewDuration("preview.intent", performance.now() - tap.startTime);
}
function cancelTool() {
  if (feedback.hidden) return;
  actionSequence++;
  finishTool("cancel");
  delete panel.dataset.intent;
  panel.querySelectorAll("[data-tool]").forEach(tool => tool.removeAttribute("aria-pressed"));
}
feedback.querySelector("button").onclick = cancelTool;
panel.addEventListener("keydown", e => {
  if (e.key === "Escape") cancelTool();
});
if (automatic && valid) {
  if (reduced) {
    button.hidden = false;
    button.textContent = "Load reader";
  }
  for (const tool of panel.querySelectorAll("[data-tool]")) {
    tool.hidden = false;
    tool.onclick = () => {
      if (!feedback.hidden && panel.dataset.intent === tool.dataset.tool) {
        cancelTool();
        return;
      }
      finishTool("replaced");
      performance.mark("tpr.toolbar.tap");
      feedback.querySelector("span").textContent =
        "Opening " + (tool.getAttribute("aria-label") || "reader") + "…";
      feedback.hidden = false;
      for (const other of panel.querySelectorAll("[data-tool]"))
        other.setAttribute("aria-pressed", String(other === tool));
      actionSequence++;
      panel.dataset.intent = tool.dataset.tool;
      begin();
    };
  }
}
function afterPaint() {
  if (document.hidden) {
    document.addEventListener("visibilitychange", afterPaint, { once: true });
    return;
  }
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (document.hidden) return afterPaint();
      const visible = (target || articleView).getBoundingClientRect();
      readingMetric(
        "visible",
        visible.bottom >
          panel.querySelector("header").getBoundingClientRect().bottom &&
          visible.top < innerHeight
          ? "success"
          : "unavailable",
      );
      performance.mark("preview-painted");
      const timing = performance.getEntriesByType("navigation")[0]?.serverTiming;
      const reads = Number(timing?.find(t => t.name === "packcount")?.description);
      if (Number.isInteger(reads) && reads > 0 && reads <= 10000)
        window.tprObserve?.("point", [
          "preview.packs_1", "preview.packs_2", "preview.packs_3", "preview.packs_4",
          "preview.packs_5", "preview.packs_6", "preview.packs_7", "preview.packs_8",
          "preview.packs_9", "preview.packs_10", "preview.packs_11", "preview.packs_12",
          "preview.packs_over"
        ][Math.min(reads,13)-1]);
      if (address && visible.bottom > panel.querySelector("header").getBoundingClientRect().bottom &&
          visible.top < innerHeight) window.tprObserve?.("landing", "visible");
      window.tprObserve?.(
        "point",
        "preview.paint",
        JSON.stringify({ duration_ms: Math.round(performance.now()) }),
      );
      if (automatic && !reduced) begin();
      if (mode === "paint" && !loading) {
        loading = true;
        loadFlutter().catch(failed);
      }
    }),
  );
}
afterPaint();

// Keep the native copy shortcut and only replace the menu for an eligible quote.
let actionMenu;
function removeActions() {
  actionMenu?.remove();
  actionMenu = null;
}
function showActions(parts, x, y, clear, touch = false) {
  removeActions();
  if (
    !view ||
    parts.some((part) => part.lang === "pi" && view.script !== "latn")
  )
    return false;
  const original = selectionLink(previewRecord, view, parts);
  if (!original) return false;
  const url = window.tprPublishedQuote?.(original) || original;
  const lines = parts.map((p) => p.text.slice(p.start, p.end));
  const excerpt = lines.map((line, i) =>
    i && parts[i - 1].id !== parts[i].id ? "\n" + line : line
  ).join("\n");
  const source = articleView.querySelector("h1").textContent.trim().replace(/ {2,}/, " · ");
  const text = [excerpt.trim(), source].filter(Boolean).join("\n\n");
  const menu = document.createElement("div");
  menu.className = "share-actions";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "Selected text");
  menu.addEventListener("mousedown", (e) => e.preventDefault());
  function action(label, fn, accessible = label) {
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = label;
    if (label === "Clip") clipIcon(item);
    if (label === "Copy link" && !touch) {
      item.classList.add("link-action");
      item.insertAdjacentHTML("afterbegin", '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 7H7a5 5 0 0 0 0 10h2m6-10h2a5 5 0 0 1 0 10h-2M8 12h8"/></svg>');
    }
    item.setAttribute("aria-label", accessible);
    item.onclick = async () => {
      const kind = label === "Share" ? "share" : label.startsWith("Copy") || label === "Quote only" ? "copy" : null;
      const op = kind && window.tprObserve?.("begin", "selection.action", JSON.stringify({action: kind}));
      const end = outcome => op && window.tprObserve("end", op, JSON.stringify({outcome}));
      try {
        await fn();
        end("success");
        clear();
        removeActions();
      } catch (error) {
        end(error.name === "AbortError" ? "cancel" : "failure");
        if (error.name !== "AbortError")
          item.textContent = "Retry " + label.toLowerCase();
      }
    };
    menu.append(item);
  }
  const copyQuote = () => navigator.clipboard.writeText(text + "\n" + url);
  if (navigator.share)
    action("Share", () => navigator.share({ text, url }), "Share quote");
  if (window.tprOpenClip)
    action("Clip", () => window.tprOpenClip(original,excerpt,"selection",text));
  action(touch ? "Copy" : "Copy quote", copyQuote, "Copy quote with link");
  if (!touch) action("Copy link", () => navigator.clipboard.writeText(url), "Copy highlight link");
  if (valid && !stopped) action("Highlight", () => {
    finishTool("replaced");
    actionSequence++;
    panel.dataset.intent = "highlight:" + JSON.stringify(parts.map(
      ({ id, lang, text, start, end }) => ({ id, lang, text, left: start, right: end })
    ));
    begin();
  });
  const more = document.createElement("button");
  more.textContent = "•••";
  more.setAttribute("aria-label", "More");
  more.onclick = () => {
    menu.replaceChildren();
    action("Copy text", () => navigator.clipboard.writeText(lines.join("\n")));
    action("Copy link", () => navigator.clipboard.writeText(url));
    action("Quote only", () => navigator.clipboard.writeText(text));
    placeMenu();
  };
  menu.append(more);
  panel.append(menu);
  actionMenu = menu;
  function placeMenu() {
  menu.style.left =
    Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, x)) + "px";
  menu.style.top =
    Math.max(8, Math.min(innerHeight - menu.offsetHeight - 8, y)) + "px";
  }
  placeMenu();
  return true;
}
document.addEventListener("pointerdown", (e) => {
  if (!actionMenu?.contains(e.target)) removeActions();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") removeActions();
});
panel.addEventListener("scroll", removeActions);
articleView.addEventListener("mouseup", (event) => {
  if (event.button === 0) selectedActions(event);
});
articleView.addEventListener("contextmenu", selectedActions);
function selectedActions(event) {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  if (!articleView.contains(range.commonAncestorContainer)) return;
  const parts = [];
  for (const span of articleView.querySelectorAll("[data-layer]")) {
    if (!range.intersectsNode(span)) continue;
    function offset(node, index, fallback) {
      if (!span.contains(node)) return fallback;
      const before = document.createRange();
      before.selectNodeContents(span);
      before.setEnd(node, index);
      return before.toString().length;
    }
    const text = span.textContent;
    const start = offset(range.startContainer, range.startOffset, 0);
    const end = offset(range.endContainer, range.endOffset, text.length);
    if (start < end)
      parts.push({
        id: span.parentElement.id,
        lang: span.dataset.layer,
        text,
        start,
        end,
      });
  }
  if (
    showActions(parts, event.clientX - 145,
      event.type === "mouseup" ? (range.getBoundingClientRect().top > 80
        ? range.getBoundingClientRect().top - 66 : range.getBoundingClientRect().bottom + 8)
        : event.clientY, () =>
      sel.removeAllRanges(),
    )
  )
    event.preventDefault();
}

// iOS can show a system callout even with a custom contextmenu handler.
// Measure DOM ranges without ever putting a touch selection into window.getSelection().
if (document.caretRangeFromPoint) {
  const article = panel.querySelector("article");
  const rows = [...article.querySelectorAll("h1,span[lang]")];
  const layer = document.createElement("div");
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "range-copy";
  copy.textContent = "Copy";
  layer.className = "range-marks";
  layer.setAttribute("aria-hidden", "true");
  panel.append(layer);
  let timer, down, origin, text, parts;
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios) panel.classList.add("touch-selection");

  let ends;
  const handles = [0, 1].map((index) => {
    const handle = document.createElement("div");
    handle.className = "range-handle";
    handle.setAttribute("aria-hidden", "true");
    handle.addEventListener(
      "touchstart",
      (event) => {
        event.preventDefault();
        origin = ends[1 - index];
        copy.remove();
      },
      { passive: false },
    );
    handle.addEventListener(
      "touchmove",
      (event) => {
        event.preventDefault();
        if (!origin || event.touches.length !== 1) return;
        const { clientX: x, clientY: y } = event.touches[0];
        draw(word(x, y + (index ? -16 : 16)));
      },
      { passive: false },
    );
    handle.addEventListener("touchend", finish);
    handle.addEventListener("touchcancel", clear);
    return handle;
  });
  function clear() {
    removeActions();
    handles.forEach((handle) => handle.remove());
    clearTimeout(timer);
    layer.replaceChildren();
    copy.remove();
    copy.textContent = "Copy";
    origin = down = null;
    text = "";
  }
  function word(x, y) {
    const caret = document.caretRangeFromPoint(x, y);
    if (!caret) return;
    const node = caret.startContainer;
    const i = rows.indexOf(node.parentElement?.closest("h1,span[lang]"));
    if (i < 0 || node.nodeType !== Node.TEXT_NODE) return;
    const before = document.createRange();
    before.selectNodeContents(rows[i]);
    before.setEnd(node, 0);
    const base = before.toString().length;
    const offset = caret.startOffset;
    for (const token of node.data.matchAll(/[\p{L}\p{M}\p{N}]+|[^\s]/gu)) {
      const end = token.index + token[0].length;
      if (
        end >= offset &&
        (end > offset || !/\p{L}/u.test(node.data[offset] || ""))
      )
        return { i, start: base + token.index, end: base + end };
    }
  }
  function draw(to) {
    if (!to) return;
    const [a, b] =
      origin.i < to.i || (origin.i === to.i && origin.start <= to.start)
        ? [origin, to]
        : [to, origin];
    const marks = document.createDocumentFragment(),
      lines = [];
    parts = [];
    for (let i = a.i; i <= b.i; i++) {
      const row = rows[i],
        text = row.textContent;
      if (!text) continue;
      const start = i === a.i ? a.start : 0,
        end = i === b.i ? b.end : text.length;
      const range = document.createRange();
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      let pos = 0;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const next = pos + n.length;
        if (pos <= start && start < next) range.setStart(n, start - pos);
        if (pos < end && end <= next) range.setEnd(n, end - pos);
        pos = next;
      }
      parts.push({
        id: row.parentElement.id,
        lang: row.dataset.layer,
        text,
        start,
        end,
      });
      lines.push(range.toString());
      for (const rect of range.getClientRects()) {
        const mark = document.createElement("div");
        mark.className = "range-mark";
        mark.style.cssText = `left:${rect.left}px;top:${rect.top + panel.scrollTop}px;width:${rect.width}px;height:${rect.height}px`;
        marks.append(mark);
      }
    }
    text = lines.join("\n");
    layer.replaceChildren(marks);
    ends = [a, b];
    handles.forEach((handle, i) => {
      const mark = i ? layer.lastElementChild : layer.firstElementChild;
      if (!mark) return;
      const rect = mark.getBoundingClientRect();
      const x = i ? rect.right : rect.left;
      const y = i ? rect.bottom + 7 : rect.top - 7;
      handle.style.cssText = `left:${x - 22}px;top:${panel.scrollTop + y - 22}px;--stem:${rect.height + 7}px;--offset:${i ? 15 - rect.height : 22}px`;
      if (!handle.isConnected) panel.append(handle);
    });
  }
  article.addEventListener(
    "touchstart",
    (event) => {
      clear();
      if (event.touches.length !== 1) return;
      panel.classList.add("touch-selection");
      const { clientX: x, clientY: y } = event.touches[0];
      down = { x, y };
      timer = setTimeout(() => {
        origin = word(x, y);
        if (origin) draw(origin);
      }, 450);
    },
    { passive: true },
  );
  article.addEventListener(
    "touchmove",
    (event) => {
      if (!down) return;
      if (event.touches.length !== 1) return clear();
      const { clientX: x, clientY: y } = event.touches[0];
      if (!origin) {
        if (Math.hypot(x - down.x, y - down.y) > 10) clear();
        return;
      }
      event.preventDefault();
      draw(word(x, y));
    },
    { passive: false },
  );
  article.addEventListener("touchend", finish);
  function finish() {
    clearTimeout(timer);
    down = origin = null;
    const first = layer.firstElementChild?.getBoundingClientRect();
    if (!first) return;
    copy.style.top =
      panel.scrollTop +
      (first.top > 120 ? first.top - 68 : first.bottom + 5) +
      "px";
    copy.style.left =
      Math.max(8, Math.min(first.left, innerWidth - 100)) + "px";
    if (!showActions(parts, first.left, first.top > 100 ? first.top - 78 :
          layer.lastElementChild.getBoundingClientRect().bottom + 22, clear, true)) {
      panel.append(copy);
    }
  }
  article.addEventListener("touchcancel", clear);
  panel.addEventListener("contextmenu", (event) => {
    if (panel.classList.contains("touch-selection")) event.preventDefault();
  });
  panel.addEventListener("pointerdown", (event) => {
    if (
      event.pointerType === "mouse" &&
      !ios &&
      !actionMenu?.contains(event.target) &&
      !copy.contains(event.target)
    ) {
      clear();
      panel.classList.remove("touch-selection");
    }
  });
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      clear();
    } catch {
      copy.textContent = "Retry copy";
    }
  });
  window.addEventListener("resize", clear);
}
