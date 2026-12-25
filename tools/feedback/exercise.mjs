// Seeded, offline interaction tests. No real microphone, content or feedback service.
import { createRequire } from "node:module";
const { chromium } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("playwright");
const browser = await chromium.launch();
try {
  for (const [width, height, theme] of [
    [320, 568, "night"],
    [390, 844, "paper"],
    [820, 1024, "night"],
    [1366, 800, "paper"],
    [740, 350, "night"],
  ]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e));
    await page.route("**/*", (r) =>
      r.fulfill({
        body: "<!doctype html><title>Local test</title>",
        contentType: "text/html",
      }),
    );
    await page.goto("https://feedback.invalid/");
    await page.addStyleTag({ path: "web/conversation.css" });
    await page.addScriptTag({ path: "web/conversation.js" });
    const result = await page.evaluate(
      async ({ width, theme }) => {
        let seed = width,
          sent = 0,
          actions = 0;
        const random = (n) => {
          seed = (1664525 * seed + 1013904223) >>> 0;
          return (seed >>> 8) % n;
        };
        const context = JSON.stringify({
          theme,
          title: "MN 10",
          passage: "Test passage ".repeat(100),
          details: "Test details",
        });
        const open = () => window.tprMessages.open(context);
        open();
        const d = document.querySelector("dialog"),
          field = d.querySelector("textarea"),
          thread = d.querySelector("main");
        const check = (ok, label) => {
          if (!ok) throw Error(label + " at " + seed);
        };
        const button = (name) =>
          d.querySelector('button[aria-label="' + name + '"]');
        function hit(name) {
          const b = button(name);
          check(b && !b.disabled && !b.closest("[hidden]"), name);
          b.click();
          actions++;
          check(
            (name === "Close conversation" ? !d.open : d.open) &&
              d.querySelector("main") === thread,
            "thread",
          );
        }
        let payload;
        window.fetch = async (_, opts) => {
          const data = JSON.parse(opts.body);
          if (data.action === "send") {
            sent++;
            payload = data;
          }
          return {
            ok: true,
            json: async () => ({
              messages: payload
                ? [
                    {
                      from: "reader",
                      id: payload.id,
                      at: Date.now(),
                      text: "test",
                    },
                  ]
                : [],
            }),
          };
        };
        const expected = { passage: true, diagnostics: true };
        for (let n = 0; n < 2000; n++) {
          field.value = "draft " + n;
          field.dispatchEvent(new Event("input"));
          for (let i = 0; i < 4; i++) {
            const k = random(2) ? "passage" : "diagnostics",
              name = k === "passage" ? "Passage" : "Diagnostics";
            const action = random(7);
            if (action === 0) {
              hit("Close conversation");
              open();
            } else if (action === 1) {
              hit("Add context");
              hit("Close options");
            } else if (action === 2) {
              hit("Add context");
              hit("Preview " + k);
              hit("Done");
              hit("Close options");
            } else {
              hit("Add context");
              const box = Array.from(d.querySelectorAll("label"))
                .find((l) => l.textContent === name)
                .querySelector("input");
              check(box.checked === expected[k], "preference " + k);
              box.click();
              actions++;
              expected[k] = !expected[k];
              hit("Close options");
            }
            check(field.value === "draft " + n, "lost draft");
          }
          if (n % 100 === 0)
            check(
              d.scrollWidth <= d.clientWidth &&
                d.scrollHeight <= d.clientHeight + 1,
              "overflow " + width,
            );
          hit("Send message");
          for (let i = 0; i < 8 && field.value; i++) await Promise.resolve();
          check(
            sent === n + 1 &&
              !field.value &&
              payload.text === "draft " + n &&
              !payload.media,
            "send",
          );
          for (const k in expected)
            check(!!payload[k] === expected[k], "consent " + k);
        }
        // Preserve access to the action row with a long thread and a tall draft.
        field.value = "long draft ".repeat(50);
        field.dispatchEvent(new Event("input"));
        const bubble = thread.querySelector("article");
        for (let i = 0; i < 25; i++) thread.append(bubble.cloneNode(true));
        hit("Add context");
        const close = button("Close options");
        const rect = close.getBoundingClientRect();
        check(
          close.contains(document.elementFromPoint(rect.x + 10, rect.y + 10)),
          "clipped close control",
        );
        hit("Close options");
        check(field.value === "long draft ".repeat(50), "menu lost draft");
        return { sent, actions };
      },
      { width, theme },
    );
    if (errors.length) throw errors[0];
    console.log(width, result);
    await page.close();
  }
} finally {
  await browser.close();
}
