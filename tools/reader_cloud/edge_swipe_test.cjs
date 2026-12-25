const assert = require("node:assert/strict");
const fs = require("node:fs");
const { webkit, devices } = require("../narration-admin/node_modules/playwright");

(async () => {
  const browser = await webkit.launch({ executablePath: process.env.WEBKIT_EXECUTABLE });
  try {
    const head = fs.readFileSync("web/index.html", "utf8").split("</head>")[0];
    for (const device of ["iPhone 13", "Desktop Safari"]) {
      const page = await browser.newPage(devices[device]);
      await page.setContent(head + '</head><body><flutter-view><canvas></canvas><button>Back</button></flutter-view><main id="preview"></main></body>');
      const result = await page.evaluate(() => {
        function canceled(x, selector = "canvas", count = 1) {
          const event = new Event("touchstart", { bubbles: true, cancelable: true });
          Object.defineProperty(event, "touches", { value: Array(count).fill({clientX: x}) });
          return !document.querySelector(selector).dispatchEvent(event);
        }
        return [
          canceled(4), canceled(innerWidth - 4), canceled(innerWidth / 2),
          canceled(4, "button"), canceled(4, "canvas", 2), canceled(4, "#preview"),
        ];
      });
      const mobile = device === "iPhone 13";
      assert.deepEqual(result, [mobile, mobile, false, false, false, false]);
      await page.close();
      console.log(device, "passed");
    }
  } finally {
    await browser.close();
  }
})();
