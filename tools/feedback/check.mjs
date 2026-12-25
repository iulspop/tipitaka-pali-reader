// Run from the repository root after installing tools/audio and tools/narration-admin dependencies.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { Miniflare } = createRequire(
  new URL("../audio/package.json", import.meta.url),
)("miniflare");
const { chromium, webkit } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("playwright");
const adminSecret = crypto.randomUUID();
const mf = new Miniflare({
  modules: true,
  scriptPath: "tools/feedback/worker.mjs",
  compatibilityDate: "2026-08-06",
  bindings: { INBOX_SECRET: adminSecret },
  r2Buckets: ["REPORTS"],
  ratelimits: {
    LIMIT: { namespace_id: "18403", simple: { limit: 100, period: 60 } },
  },
});
const origin = "https://reader.test";
const post = (body, source = origin, secret) =>
  mf.dispatchFetch(origin + "/api/feedback", {
    method: "POST",
    headers: {
      origin: source,
      "content-type": "application/json",
      ...(secret ? { authorization: "Bearer " + secret } : {}),
    },
    body: JSON.stringify(body),
  });
const admin = async (body) => {
  const resp = await post(body, origin, adminSecret);
  assert(resp.ok, "Operator request failed " + resp.status);
  return resp.json();
};
try {
  const bucket = await mf.getR2Bucket("REPORTS");
  const data = {
    action: "send",
    key: crypto.randomUUID(),
    id: crypto.randomUUID(),
    text: "Pāḷi text",
    from: "Iuliu",
    extra: "ignored",
    media: { type: "audio/wav", data: "AAAA" },
  };
  assert.equal((await post(data, "https://other.test")).status, 403);
  assert.equal((await post({ action: "list" }, origin, "bad")).status, 403);
  assert.equal((await post({})).status, 400);
  assert.equal(
    (await post({ ...data, media: { type: "text/html", data: "AAAA" } }))
      .status,
    400,
  );
  assert.equal((await post({ ...data, text: "a".repeat(3001) })).status, 400);
  assert.equal((await post(data)).status, 201);
  const duplicate = await post(data);
  assert.equal(duplicate.status, 200);
  const { messages } = await duplicate.json();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].from, "reader");
  assert(!("extra" in messages[0]));
  const other = crypto.randomUUID();
  assert.equal(
    (await post({ action: "media", id: data.id, key: other })).status,
    404,
  );
  assert.deepEqual(
    (await (await post({ action: "read", key: other })).json()).messages,
    [],
  );
  const { thread } = (await admin({ action: "list" })).threads[0];
  assert.equal((await post({ action: "read", thread })).status, 400);
  assert.equal(
    (await admin({ action: "media", id: data.id, thread })).data,
    "AAAA",
  );
  await admin({
    action: "send",
    id: crypto.randomUUID(),
    text: "A reply",
    thread,
  });
  assert.equal(
    (await (await post({ action: "read", key: data.key })).json()).messages[1]
      .from,
    "Iuliu",
  );
  assert(
    !(await (await bucket.get("threads/" + thread)).text()).includes(data.key),
  );
  console.log("Private reads, attachment isolation, retry and reply passed");
  if (!process.env.TPR_SKIP_BROWSER) {
  for (const [engine, width] of [
    [chromium, 1280],
    [webkit, 390],
  ]) {
    const browser = await engine.launch({
      channel: engine === chromium ? process.env.CHROMIUM_CHANNEL : undefined,
      args:
        engine === chromium
          ? [
              "--use-fake-device-for-media-stream",
              "--use-fake-ui-for-media-stream",
            ]
          : [],
      executablePath: engine === webkit ? process.env.WEBKIT_PATH : undefined,
    });
    try {
      const mobile = width === 390;
      const page = await browser.newPage({
        viewport: { width, height: mobile ? 844 : 720 },
        hasTouch: mobile,
        serviceWorkers: "block",
      });
      const attempts = [];
      page.setDefaultTimeout(6000);
      let fail = true;
      await page.route("**/*", async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/api/feedback") {
          const payload = JSON.parse(req.postData());
          if (payload.action === "send") attempts.push(payload);
          if (fail) return route.fulfill({ status: 503 });
          const response = await post(payload, req.headers().origin);
          return route.fulfill({
            status: response.status,
            contentType: "application/json",
            body: await response.text(),
          });
        }
        const file = decodeURIComponent(url.pathname).replace(
          /\/$/,
          "/index.html",
        );
        if (file.includes("..")) return route.abort();
        return route
          .fulfill({ path: "build/reader-site" + file })
          .catch(() => route.abort());
      });
      // Capture copy commands without touching the system clipboard.
      await page.addInitScript(() => {
        Object.defineProperty(navigator.clipboard, "writeText", {
          value: async (text) => {
            window.copied = text;
          },
        });
      });
      await page.goto(origin + "/");
      const click = async (x, y) => {
        await page.mouse.click(x, y);
        await page.waitForTimeout(550);
      };
      // Flutter paints these controls on a canvas. Check the actual session
      // after each click so a misplaced menu cannot silently pass.
      const selected = async (name, count) => {
        await page.waitForFunction(
          ([name, count]) => {
            const raw = localStorage.getItem("flutter.reader.session.v1");
            if (!raw) return false;
            const { tabs, selected } = JSON.parse(JSON.parse(raw));
            return (
              tabs.length === count && tabs[selected].trail.at(-1).page === name
            );
          },
          [name, count],
        );
        assert.equal(page.context().pages().length, 1);
      };
      try {
        await page.waitForTimeout(3600);
        const menu = () => (mobile ? click(345, 820) : click(1210, 76));
        await menu();
        await (mobile ? click(140, 751) : click(1035, 453));
        await selected("about", 2);
        if (!mobile) {
          for (const [from, y, to, expected] of [
            [545, 350, 1080, "Pāḷi and English"],
            [46, 204, 153, "Discourses"],
          ]) {
            await page.mouse.move(from, y);
            await page.mouse.down();
            await page.mouse.move(to, y, { steps: 18 });
            await page.mouse.up();
            await page.keyboard.press("ControlOrMeta+c");
            await page.waitForFunction(
              (text) => window.copied?.includes(text),
              expected,
            );
          }
        }
        await menu();
        await (mobile ? click(140, 806) : click(1035, 503));
        const chat = page.locator("#tpr-chat");
        await chat.waitFor();
        const clickButton = (name) =>
          chat.getByRole("button", { name, exact: true }).click();
        const field = chat.locator("textarea");
        if (mobile) {
          await field.evaluate((el) => {
            const focus = el.focus.bind(el);
            el.focus = (options) => {
              el.dataset.preventScroll = String(options?.preventScroll);
              focus(options);
            };
          });
          await field.tap();
          assert.equal(await field.getAttribute("data-prevent-scroll"), "true");
          assert(await field.evaluate((el) => el === document.activeElement));
          // Sample a pan before the browser reports a viewport event.
          await page.evaluate(async () => {
            for (const top of [18, 52, 85, 83]) {
              Object.defineProperty(visualViewport, "offsetTop", {
                configurable: true,
                value: top,
              });
              await new Promise(requestAnimationFrame);
              const chat = document.querySelector("#tpr-chat");
              if (
                chat.getBoundingClientRect().top !== top ||
                chat.scrollTop !== 0
              )
                throw Error("Chat slipped during keyboard focus");
            }
          });
          // Emulate a keyboard resize followed by a separate Safari focus pan.
          await page.evaluate(() => {
            Object.defineProperty(visualViewport, "height", {
              configurable: true,
              value: 367,
            });
            visualViewport.dispatchEvent(new Event("resize"));
          });
          await chat.evaluate(
            (el) =>
              new Promise((resolve) =>
                requestAnimationFrame(() => resolve(el.offsetHeight)),
              ),
          );
          await page.evaluate(() => {
            Object.defineProperty(visualViewport, "offsetTop", {
              configurable: true,
              value: 104,
            });
            visualViewport.dispatchEvent(new Event("scroll"));
          });
          await page.waitForFunction(
            () =>
              document.querySelector("#tpr-chat").getBoundingClientRect()
                .top === 104,
          );
          const box = await chat.boundingBox();
          assert.equal(box.height, 367);
          assert((await field.boundingBox()).y < 471);
          assert.equal(await chat.locator(".return-note").isVisible(), false);
          assert.equal(
            await chat
              .locator("main")
              .evaluate((el) => el.scrollHeight <= el.clientHeight),
            true,
          );
          await page.touchscreen.tap(140, 495);
          assert(await chat.isVisible());
          await page.evaluate(() => {
            delete visualViewport.height;
            delete visualViewport.offsetTop;
            visualViewport.dispatchEvent(new Event("resize"));
          });
          await page.waitForFunction(
            () =>
              document.querySelector("#tpr-chat").getBoundingClientRect()
                .top === 0,
          );
          assert(await chat.locator(".return-note").isVisible());
        }
        await field.fill("Test Pāḷi feedback");
        await clickButton("Close conversation");
        await click(mobile ? 292 : 1230, mobile ? 822 : 670);
        assert.equal(await field.inputValue(), "Test Pāḷi feedback");
        await page.goto(origin + "/?page=feedback");
        await chat.waitFor({ timeout: 15000 });
        assert.equal(await field.inputValue(), "Test Pāḷi feedback");
        const diagnostics = chat.getByRole("checkbox", { name: "Diagnostics" });
        const passage = chat.getByRole("checkbox", { name: "Passage" });
        assert.equal(await diagnostics.count(), 0);
        await chat.getByText("How can I help?").waitFor();
        await clickButton("Attach a screenshot or recording");
        assert(await diagnostics.isChecked());
        if (await passage.count()) await passage.uncheck();
        await clickButton("Preview diagnostics");
        await clickButton("Done");
        await clickButton("Close options");
        await field.evaluate((el) =>
          el.setSelectionRange(el.value.length, el.value.length),
        );
        await field.press(mobile ? "Enter" : "Shift+Enter");
        await field.pressSequentially("Second line");
        const multiline = "Test Pāḷi feedback\nSecond line";
        assert.equal(await field.inputValue(), multiline);
        await field.dispatchEvent("keydown", {
          key: "Enter",
          isComposing: true,
        });
        assert.equal(attempts.length, 0);
        if (mobile) await clickButton("Send message");
        else await field.press("Enter");
        await chat.getByText(/confirm delivery/).waitFor();
        assert.equal(await field.inputValue(), multiline);
        assert.equal(attempts[0].text, multiline);
        fail = false;
        await clickButton("Retry");
        await chat.locator("article").waitFor();
        await chat
          .locator("header")
          .getByText(/What could make TPR/)
          .waitFor();
        assert.equal(
          await page.evaluate(() =>
            sessionStorage.getItem("tpr.messages.v1.draft"),
          ),
          null,
        );
        assert.deepEqual(attempts[0], attempts[1]);
        assert(attempts[0].diagnostics.includes("Layout"));
        assert.equal(await chat.locator("article").innerText(), multiline);
        assert(!attempts[0].passage && !attempts[0].media);
        assert(
          !(await page.evaluate(() => JSON.stringify(localStorage))).includes(
            "Test Pāḷi feedback",
          ),
        );
        const thread = (await admin({ action: "list" })).threads.sort((a, b) =>
          b.updated.localeCompare(a.updated),
        )[0].thread;
        await admin({
          action: "send",
          id: crypto.randomUUID(),
          thread,
          text: "Thanks for reporting this.",
        });
        await page.goto(origin + "/?page=feedback");
        await chat
          .getByText("Thanks for reporting this.")
          .waitFor({ timeout: 12000 });
        assert.equal(await chat.locator("article").count(), 2);
        assert.equal(page.context().pages().length, 1);
        await clickButton("Add context");
        const picker = page.waitForEvent("filechooser");
        await clickButton("Choose an image");
        await (
          await picker
        ).setFiles({
          name: "test.png",
          mimeType: "image/png",
          buffer: await page.screenshot(),
        });
        await chat.locator("img").waitFor();
        if (!mobile) {
          await clickButton("Remove attachment");
          await field.fill("Screenshot attached");
          const paste = () =>
            field.evaluate(async (el) => {
              const canvas = document.createElement("canvas");
              canvas.width = 240;
              canvas.height = 120;
              const blob = await new Promise((resolve) =>
                canvas.toBlob(resolve),
              );
              const data = new DataTransfer();
              data.items.add(
                new File([blob], "clipboard.png", { type: "image/png" }),
              );
              el.dispatchEvent(
                new ClipboardEvent("paste", {
                  clipboardData: data,
                  bubbles: true,
                  cancelable: true,
                }),
              );
            });
          await paste();
          await chat.locator("img").waitFor();
          await paste();
          await chat.getByText(/Remove the current attachment/).waitFor();
          assert.equal(await field.inputValue(), "Screenshot attached");
          assert.equal(attempts.length, 2);
          await clickButton("Mark screenshot");
          await chat.locator("canvas").click();
          await clickButton("Keep marks");
          await chat.locator("img").waitFor();
        }
        await clickButton("Send message");
        await chat.locator("article").nth(2).waitFor();
        await clickButton("Enlarge image");
        await clickButton("Close image");
        await chat.locator("article img").waitFor();
        assert.equal(attempts[2].media.type, "image/png");
        await clickButton("Close conversation");
        await page.evaluate(() =>
          window.tprMessages.open(
            JSON.stringify({
              theme: "paper",
              title: "MN 10",
              details: "Test",
              passage: "sukhaṃ",
            }),
            new Uint8Array([1, 2, 3, 4]),
          ),
        );
        assert.deepEqual(
          await chat
            .locator(".composer button")
            .evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label"))),
          ["Add context", "Voice message", "Send message"],
        );
        await clickButton("Add context");
        if (!(await passage.isChecked())) await passage.check();
        assert(await diagnostics.isChecked());
        await clickButton("Recent playback");
        await clickButton("Add context");
        assert(await passage.isChecked());
        await clickButton("Close options");
        await chat.locator("audio").waitFor({ state: "attached" });
        await clickButton("Delete audio attachment");
        assert(
          await chat.getByRole("button", { name: "Send message" }).isDisabled(),
        );
        await clickButton("Keep");
        assert.equal(await chat.locator("audio").count(), 1);
        await clickButton("Delete audio attachment");
        await clickButton("Delete");
        assert.equal(await chat.locator("audio").count(), 0);
        assert.equal(attempts.length, 3);
        await clickButton("Add context");
        await clickButton("Preview passage");
        assert((await chat.locator("section").innerText()).includes("sukhaṃ"));
        await clickButton("Done");
        await diagnostics.uncheck();
        await clickButton("Close options");
        assert(
          await chat.getByRole("button", { name: "Send message" }).isDisabled(),
        );
        await field.fill("Passage report");
        await clickButton("Send message");
        await chat.locator("article").nth(3).waitFor();
        assert(attempts[3].passage.includes("sukhaṃ"));
        assert(!attempts[3].media && !attempts[3].diagnostics);
        assert.equal(
          await chat.locator("article").nth(3).innerText(),
          "Passage report",
        );
        await clickButton("Add context");
        await passage.uncheck();
        await clickButton("Close conversation");
        await page.evaluate(() =>
          window.tprMessages.open(
            JSON.stringify({
              theme: "paper",
              title: "MN 10",
              passage: "private passage",
              location: "private position",
              details: "Layout",
            }),
          ),
        );
        await clickButton("Add context");
        assert(
          !(await passage.isChecked()) && !(await diagnostics.isChecked()),
        );
        await diagnostics.check();
        await clickButton("Preview diagnostics");
        assert(
          !(await chat.locator("section").innerText()).includes("private"),
        );
        await clickButton("Done");
        await clickButton("Close options");
        if (!mobile) {
          await page.evaluate(() => {
            navigator.mediaDevices.getDisplayMedia = async (constraints) => {
              if (constraints.audio !== false)
                throw Error("Unexpected tab audio request");
              const canvas = document.createElement("canvas");
              canvas.width = 320;
              canvas.height = 180;
              const ctx = canvas.getContext("2d");
              const display = canvas.captureStream(12);
              const video = display.getVideoTracks()[0];
              const timer = setInterval(() => {
                if (video.readyState === "ended") return clearInterval(timer);
                ctx.fillRect(0, 0, 320, 180);
                ctx.clearRect(0, 0, performance.now() % 320, 90);
              }, 60);
              window.testDisplay = display;
              return display;
            };
          });
          await clickButton("Add context");
          await clickButton("Record screen with microphone");
          await clickButton("Start recording");
          const stopScreen = page.getByRole("button", {
            name: "Stop screen recording",
          });
          await stopScreen.waitFor();
          await page.setViewportSize({ width: 375, height: 812 });
          const hit = await stopScreen.boundingBox();
          const pill = await stopScreen.locator(":scope > span").boundingBox();
          assert(hit.height >= 44 && pill.height <= 32 && pill.width <= 140);
          assert.equal(
            await stopScreen.locator(".mic-state").innerText(),
            "Mic on",
          );
          await page.setViewportSize({ width, height: 720 });
          assert(!(await chat.isVisible()));
          await page.waitForTimeout(1100);
          await stopScreen.click();
          await chat.locator("video").waitFor();
          assert.deepEqual(
            await chat.locator("video").evaluate(async (el) => {
              await el.play();
              const tracks = el
                .captureStream()
                .getTracks()
                .map((t) => t.kind)
                .sort();
              el.pause();
              return tracks;
            }),
            ["audio", "video"],
          );
          assert(
            await page.evaluate(() =>
              testDisplay.getTracks().every((t) => t.readyState === "ended"),
            ),
          );
          const clip = await chat.locator("video").evaluate(async (el) => {
            const bytes = await (await fetch(el.src)).arrayBuffer();
            return Array.from(new Uint8Array(bytes));
          });
          await clickButton("Send message");
          await chat.locator("article video").waitFor();
          assert.deepEqual(
            Buffer.from(attempts.at(-1).media.data, "base64"),
            Buffer.from(clip),
          );
          await clickButton("Voice message");
          const stop = chat.getByRole("button", { name: "Stop voice message" });
          await stop.waitFor();
          assert(await chat.isVisible());
          await clickButton("Cancel");
          assert(await chat.isVisible());
          assert.equal(await chat.locator("audio").count(), 0);
          await clickButton("Voice message");
          await stop.waitFor();
          await page.waitForTimeout(650);
          await stop.click();
          await chat.locator(".scrubber.wave").waitFor();
          await clickButton("Play audio");
          await clickButton("Pause audio");
          const seek = chat.getByRole("slider", { name: "Seek audio" });
          await seek.press("Home");
          assert.equal(await seek.inputValue(), "0");
          await chat.locator("audio").waitFor({ state: "attached" });
          await clickButton("Delete audio attachment");
          await clickButton("Keep");
          assert.equal(await chat.locator("audio").count(), 1);
          await clickButton("Delete audio attachment");
          await clickButton("Delete");
          await page.evaluate(() => {
            navigator.mediaDevices.getUserMedia = async () => {
              throw new DOMException("Blocked", "NotAllowedError");
            };
          });
          await clickButton("Voice message");
          await chat.getByText(/Allow microphone access/).waitFor();
          assert(await chat.isVisible());
          assert.equal(await chat.locator("audio").count(), 0);
          await clickButton("Add context");
          await clickButton("Record screen with microphone");
          await clickButton("Start recording");
          await chat.getByText(/Allow microphone access/).waitFor();
          assert(
            await page.evaluate(() =>
              testDisplay.getTracks().every((t) => t.readyState === "ended"),
            ),
          );
          assert.equal(await chat.locator("footer video").count(), 0);
          assert.equal(attempts.length, 5);
        }
      } catch (e) {
        await page.screenshot({
          path: "build/feedback-failure-" + width + ".png",
        });
        throw e;
      }
      console.log(engine.name(), width, "passed");
    } finally {
      await browser.close();
    }
  }
  assert.equal((await bucket.list({ prefix: "threads/" })).objects.length, 3);
  }
} finally {
  await mf.dispose();
}
