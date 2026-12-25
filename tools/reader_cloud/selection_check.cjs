const journey = require("../observability/fixtures/journey.cjs");
// Run from the repo root against the optimized release with Chromium.
process.env.KBPS = "80000";
const {
  chromium,
  devices,
} = require("../narration-admin/node_modules/playwright");
const { serve } = require("./first_load.cjs");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const out = "build/reader-ready/";
async function run() {
  require("node:fs").mkdirSync(out, { recursive: true });
  const host = serve(journey.root, {
    accurate: true,
    revalidate: true,
    html: new Map([
      ["/read/mn10", require("node:zlib").gzipSync(
        require("node:fs").readFileSync(journey.root + "/index.html"),
      )],
    ]),
  });
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({
      ...(process.env.IOS ? devices["iPhone 13"] : {}),
      deviceScaleFactor: 1,
      viewport: { width: process.env.WIDE ? 1440 : 390, height: 844 },
      hasTouch: true,
      colorScheme: "light",
    });
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    p.on("console", (m) => {
      if (
        m.type() === "error" ||
        /TypeError|Exception caught|Another exception/.test(m.text())
      )
        errors.push(m.text().slice(0, 400));
    });
    await p.addInitScript(() => {
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (s) => window.copied.push(s) },
      });
    });
    const finish = await journey.track(
      p,
      "http://127.0.0.1:" + host.server.address().port,
      "selection",
    );
    await p.goto(
      "http://127.0.0.1:" + host.server.address().port + "/?read=sn1.1",
    );
    const shot = async (name) =>
      p.screenshot({ path: out + "select-" + name + ".png" });
    await wait(5000);
    if (process.env.IOS) await p.touchscreen.tap(120, 22);
    await shot(process.env.WIDE ? "desktop" : "start");

    if (!process.env.IOS) {
      for (const reverse of [false, true]) {
        const endpoints = process.env.WIDE
          ? [
              [520, 392],
              [840, 610],
            ]
          : [
              [48, 277],
              [212, 445],
            ];
        const [a, b] = reverse ? endpoints.reverse() : endpoints;
        await p.mouse.move(...a);
        await p.mouse.down();
        await p.mouse.move(...b, { steps: 14 });
        await p.mouse.up();
        await wait(300);
        await shot((process.env.WIDE ? "wide" : "mouse") + reverse);
        await p.keyboard.press(
          process.platform === "darwin" ? "Meta+c" : "Control+c",
        );
        await wait(300);
      }
      const mouse = await p.evaluate(() => window.copied);
      assert.equal(mouse.length, 2);
      assert.equal(mouse[0], mouse[1]);
      if (process.env.WIDE) {
        assert(mouse[0].includes("ārāme.\nThus have I heard"));
        assert(mouse[0].includes("\nAtha kho"));
        assert(mouse[0].includes("\nThen, when"));
        await p.mouse.click(615, 462, { button: "right" });
        await wait(700);
        await shot("context");
        await p.keyboard.press("Escape");
        const modifier = process.platform === "darwin" ? "Meta" : "Control";
        await p.keyboard.press(modifier + "+a");
        await wait(600);
        await p.keyboard.press(modifier + "+c");
        await wait(300);
        const full = await p.evaluate(() => window.copied.at(-1));
        assert(full.startsWith("SN 1.1\nOghataraṇasuttaṃ\n"));
        assert(full.endsWith("disappeared right there."));
        assert.deepEqual(errors, []);
        console.log("Desktop forward and reverse copy OK");
        await finish();
        return;
      }
    }
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, x, y) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: x ? [{ x, y }] : [],
      });
    await touch("touchStart", 62, 278);
    await wait(720);
    for (let i = 1; i <= 12; i++)
      await touch("touchMove", 62 + i * 10, 278 + i * 14);
    await touch("touchEnd");
    await wait(550);
    async function checkClipMenu() {
      if (!await p.evaluate(()=>typeof window.tprOpenClip==="function"))return;
      const bounds=async label=>p.locator('button[aria-label="'+label+'"]').boundingBox();
      const [share,clip,copy]=await Promise.all(["Share","Clip","Copy"].map(bounds));
      assert.ok(clip && clip.width>=54, "Clip should include the clapperboard and label");
      assert.ok(clip.x>=share.x+share.width-1 && clip.x+clip.width<=copy.x+1);
      assert.equal(share.y,clip.y);
      assert.equal(copy.y,clip.y);
    }
    await shot("hold");
    await checkClipMenu();
    assert.equal(
      await p.locator('button[aria-label="Read from here"]').count(),
      0,
    );
    assert.equal(
      await p.locator('button[aria-label="Share"]').count(),
      1,
    );
    assert.equal(await p.locator('button[aria-label="More"]').count(), 1);
    const copy = p.locator('button[aria-label="Copy"]');
    if (await copy.count()) await copy.tap();
    await wait(400);
    await shot("copy");
    const items = await p.evaluate(() => window.copied);

    assert.deepEqual(errors, []);
    assert.equal(items.length, process.env.IOS ? 1 : 3);
    for (const text of items)
      assert(text.includes("ārāme.\nThus have I heard"));

    await touch("touchStart", 175, 380);
    await wait(700);
    await touch("touchEnd");
    await wait(450);
    await shot("english");
    assert.equal(
      await p.locator('button[aria-label="Read from here"]').count(),
      1,
    );
    assert.equal(
      await p.locator('button[aria-label="Share"]').count(),
      1,
    );
    assert.equal(await p.evaluate(() => getSelection().toString()), "");
    await copy.tap();
    await wait(300);
    assert((await p.evaluate(() => window.copied.at(-1))).startsWith("heard\n\nSN 1.1"));
    // Adjust both handles after releasing the original long press.
    await touch("touchStart", 175, 380);
    await wait(700);
    await touch("touchEnd");
    await wait(400);
    for (const [x, y, dx, dy] of [
      [139, 357, -66, -112],
      [188, 398, -60, 110],
    ]) {
      await touch("touchStart", x, y);
      for (let i = 1; i <= 12; i++)
        await touch("touchMove", x + (dx * i) / 12, y + (dy * i) / 12);
      await touch("touchEnd");
      await wait(450);
    }
    await shot("handles");
    await copy.tap({ timeout: 3000 });
    await wait(350);
    const adjusted = await p.evaluate(() => window.copied.at(-1));
    assert.equal(new URL(adjusted.split("\n").at(-1)).origin, "https://palireader.org");
    console.log(adjusted);
    assert(adjusted.includes("ārāme.\nThus have I heard"));
    assert(adjusted.includes("\n\nAtha"));
    // A selection ending at the last punctuation must retain its end handle.
    await wait(2300); // Let the copy confirmation close.
    const before = await p.screenshot();
    await touch("touchStart", 62, 278);
    await wait(720);
    for (let i = 1; i <= 12; i++)
      await touch("touchMove", 62 + (110 * i) / 12, 278 + (66 * i) / 12);
    await touch("touchEnd");
    await wait(500);
    const {
      PNG,
    } = require("../narration-admin/node_modules/playwright-core/lib/utilsBundle.js");
    const image = PNG.sync.read(await shot("paragraph-end"));
    // At this viewport, the first and last glyphs are at x=21 and x=90.
    // Each accent dot should extend beyond the highlighted row.
    for (const [x, y] of [
      [21, 245],
      [90, 363],
    ]) {
      for (const dx of [-4, 0, 4]) {
        const offset = 4 * (image.width * y + x + dx);
        const [red, green, blue] = image.data.subarray(offset, offset + 3);
        assert(
          red > green + 45 && green > blue + 15,
          "Missing selection handle at " + x + "," + y,
        );
      }
    }
    assert.equal(await copy.count(), 1);
    await p.touchscreen.tap(70, 277);
    await wait(500);
    await shot("dismiss");
    assert.equal(await copy.count(), 0);
    assert(
      before.equals(await p.screenshot()),
      "Dismissal should restore plain text without a lookup",
    );
    await p.touchscreen.tap(70, 235);
    const { match } = require("./reader_ready.cjs");
    await match(p, "evam", "after-copy", 7000);
    const drag = async (x, y, toX, toY) => {
      await touch("touchStart", x, y);
      await wait(700);
      for (let i = 1; i <= 12; i++)
        await touch(
          "touchMove",
          x + ((toX - x) * i) / 12,
          y + ((toY - y) * i) / 12,
        );
      await touch("touchEnd");
      await wait(500);
    };
    const press = async (label) => {
      await p
        .locator('button[aria-label="' + label + '"]')
        .tap({ timeout: 3000 });
      await wait(500);
    };
    const lastCopy = () => p.evaluate(() => window.copied.at(-1));

    // Close the definition and continue on the same reading surface.
    await p.touchscreen.tap(344, 705);
    await wait(550);
    await drag(62, 278, 182, 446);
    await press("More");
    const bounds = (label) =>
      p.locator('button[aria-label="' + label + '"]').boundingBox();
    const [back, options, bookmark, plain, link] = await Promise.all(
      ["Back", "Quote options", "Bookmark", "Copy text", "Copy link"].map(bounds),
    );
    assert.equal(options.y, bookmark.y);
    assert.equal(plain.y, link.y);
    assert.equal(options.x, plain.x);
    assert.equal(bookmark.x, link.x);
    assert(plain.y >= options.y + options.height);
    assert(back.width >= 44 && back.height >= plain.height + options.height);
    await press("Back");
    assert.equal(await p.locator('button[aria-label="Share"]').count(), 1);
    await press("More");
    await press("Select all");
    await press("More");
    await press("Copy text");
    const doc = await lastCopy();
    assert(
      doc.startsWith(
        "SN 1.1\nOghataraṇasuttaṃ\nThe Sutta on Crossing the Flood\n",
      ),
    );
    assert(doc.endsWith("disappeared right there."));
    await drag(62, 278, 182, 446);
    await press("Highlight");
    const mark = await p.evaluate(
      () =>
        JSON.parse(
          JSON.parse(localStorage.getItem("flutter.reader.saved.v1")),
        )[0],
    );
    assert.equal(mark.excerpt, items.at(-1).split("\n\nSN 1.1")[0]);
    assert.equal(mark.kind, "Highlight");
    assert.deepEqual(Object.keys(mark.spans), ["S-i:7:1/", "S-i:7:1/en"]);
    await p.goto(
      "http://127.0.0.1:" + host.server.address().port + "/read/mn10",
    );
    await wait(4500);
    await p.mouse.move(200, 363);
    await p.mouse.wheel(0, 1050);
    await wait(800);
    await shot("section-start");
    await drag(72, 325, 192, 360);
    await press("More");
    await shot("section-options");
    const section = p.locator('button[aria-label="Select section"]');
    assert.equal(await section.count(), 1);
    assert.equal(
      await p.locator('button[aria-label="Read from here"]').count(),
      0,
    );
    await press("Select section");
    await press("More");
    await press("Copy text");
    const excerpt = await lastCopy();
    assert(excerpt.startsWith("Uddeso\nConcise Statement"));
    assert(excerpt.endsWith("The concise statement is concluded."));
    await p.mouse.wheel(0, 1500);
    await wait(800);
    await drag(85, 184, 96, 610);
    await press("More");
    assert.equal(await section.count(), 0);
    await press("Copy text");
    assert((await lastCopy()).includes("Uddeso niṭṭhito."));
    assert((await lastCopy()).includes("Kāyānupassanā ānāpānapabbaṃ"));
    await p.setViewportSize({width: 320, height: 844});
    await wait(550);
    await drag(85, 184, 96, 415);
    await shot("hold-compact");
    await checkClipMenu();
    await press("More");
    await shot("compact");
    const smallBack = await bounds("Back");
    const smallOptions = await bounds("Quote options");
    const smallBookmark = await bounds("Bookmark");
    assert.equal(smallOptions.x, smallBookmark.x);
    assert(smallBookmark.y >= smallOptions.y + smallOptions.height);
    assert(smallOptions.x + smallOptions.width - smallBack.x < 270);
    await press("Back");
    assert.equal(await p.locator('button[aria-label="Share"]').count(), 1);
    assert.deepEqual(errors, []);
    await finish();
    console.log("Touch menu, lookup, document and section selection OK");
  } finally {
    await browser.close();
    host.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
