// Generic Playwright behavior-check template.
// Copy into the task, fill TODO selectors/triggers/expected values.
// It captures before/after observables, screenshots, trace and video.
//
// Env:
//   BEHAVIOR_URL     page URL (required)
//   BEHAVIOR_OUT     artifact directory (required)
//   BEHAVIOR_WIDTH   default 1536
//   BEHAVIOR_HEIGHT  default 1000
//   BEHAVIOR_SELECTOR default [data-behavior-target]
//   BEHAVIOR_TRIGGER  scroll|wheel|hover|click|touch|resize (default scroll)
//   BEHAVIOR_TOUCH   1 for mobile/touch context
//
// This script is a capture harness, not an assertion suite. Compare the
// measurements with the reference/expected values from the finding.

import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const url = process.env.BEHAVIOR_URL;
const out = process.env.BEHAVIOR_OUT;
if (!url || !out) {
  throw new Error("BEHAVIOR_URL and BEHAVIOR_OUT are required");
}
mkdirSync(out, { recursive: true });

const width = Number(process.env.BEHAVIOR_WIDTH ?? 1536);
const height = Number(process.env.BEHAVIOR_HEIGHT ?? 1000);
const selector = process.env.BEHAVIOR_SELECTOR ?? "[data-behavior-target]";
const trigger = process.env.BEHAVIOR_TRIGGER ?? "scroll";
const hasTouch = process.env.BEHAVIOR_TOUCH === "1";

const snapshot = async (page, label) => {
  const data = await page.evaluate((target) => {
    const element = document.querySelector(target);
    const rect = element ? element.getBoundingClientRect() : null;
    const style = element ? getComputedStyle(element) : null;
    return {
      url: location.href,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      element: element
        ? {
            selector: target,
            rect: {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
              top: rect.top,
              left: rect.left,
            },
            transform: style.transform,
            opacity: style.opacity,
            backgroundColor: style.backgroundColor,
            position: style.position,
            className: element.className,
            ariaExpanded: element.getAttribute("aria-expanded"),
            scrollLeft: element.scrollLeft,
            scrollTop: element.scrollTop,
          }
        : null,
    };
  }, selector);
  writeFileSync(join(out, `${label}.json`), JSON.stringify(data, null, 2));
  await page.screenshot({ path: join(out, `${label}.png`) });
  return data;
};

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width, height },
  hasTouch,
  recordVideo: { dir: out },
});
await context.tracing.start({ screenshots: true, snapshots: true });
const page = await context.newPage();

await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);

const before = await snapshot(page, "before");

switch (trigger) {
  case "scroll": {
    // Fill the scroll positions from the finding/reference.
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.waitForTimeout(500);
    break;
  }
  case "wheel": {
    // Fill the wheel delta/repeat count from the finding/reference.
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(500);
    break;
  }
  case "hover": {
    await page.hover(selector);
    await page.waitForTimeout(500);
    break;
  }
  case "click": {
    await page.click(selector);
    await page.waitForTimeout(500);
    break;
  }
  case "touch": {
    // Mobile swipe: use touchscreen tap or dispatch touch events as needed.
    const box = await page.locator(selector).boundingBox();
    if (!box) throw new Error(`selector not found: ${selector}`);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(500);
    break;
  }
  case "resize": {
    await page.setViewportSize({ width: Math.max(390, width - 200), height });
    await page.waitForTimeout(500);
    break;
  }
  default:
    throw new Error(`unknown BEHAVIOR_TRIGGER: ${trigger}`);
}

const after = await snapshot(page, "after");

// For timed animations, sample 0/250/500ms and save each sample.
// Example:
// for (const ms of [0, 250, 500]) {
//   await page.waitForTimeout(ms === 0 ? 0 : ms);
//   await snapshot(page, `t${ms}`);
// }

writeFileSync(
  join(out, "measurements.json"),
  JSON.stringify(
    {
      url,
      selector,
      trigger,
      viewport: { width, height },
      hasTouch,
      before,
      after,
    },
    null,
    2,
  ),
);

await context.tracing.stop({ path: join(out, "trace.zip") });
await browser.close();
