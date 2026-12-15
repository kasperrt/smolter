import type { Browser } from "@playwright/test";
import { expect } from "vitest";

// Keep the same throttling profile for both production builds. A new context
// per visit keeps cached scripts, cookies and prior mutations out of the sample.
export async function browserTimings(
  browser: Browser,
  name: string,
  origin: string,
) {
  for (const path of ["/docs/getting-started", "/examples/counter"]) {
    const counter = path === "/examples/counter";
    const samples: Record<string, number[]> = {};
    for (let i = 0; i < 7; i++) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const session = await context.newCDPSession(page);
      await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await session.send("Network.enable");
      await session.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 80,
        downloadThroughput: 400_000,
        uploadThroughput: 400_000,
      });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(() => {
        new PerformanceObserver((entries) => {
          for (const entry of entries.getEntries())
            performance.mark("lcp", { startTime: entry.startTime });
        }).observe({ type: "largest-contentful-paint", buffered: true });
        const observer = new MutationObserver(() => {
          const root = document.getElementById("root");
          if (!root || root.inert) return;
          performance.mark("enabled");
          observer.disconnect();
        });
        observer.observe(document, {
          subtree: true,
          attributes: true,
          attributeFilter: ["inert"],
        });
        window.addEventListener("click", () => performance.mark("click"), {
          capture: true,
          once: true,
        });
      });
      const response = await page.goto(origin + path);
      expect(response?.ok()).toBe(true);
      await page.waitForFunction(
        () => performance.getEntriesByName("enabled").length > 0,
      );
      if (counter) {
        await page
          .getByRole("button", { name: "Add one +", exact: true })
          .click();
        await page.waitForFunction(
          () =>
            document.querySelector('[data-testid="count"]')?.textContent ===
            "1",
        );
      }
      if (!counter) {
        await page.evaluate(() => document.fonts.ready);
        await page.waitForFunction(
          () => performance.getEntriesByName("lcp").length > 0,
        );
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
      }
      const metrics = await page.evaluate((counter) => {
        const timing = performance.getEntriesByType(
          "navigation",
        )[0] as PerformanceNavigationTiming;
        const assets = performance.getEntriesByType(
          "resource",
        ) as PerformanceResourceTiming[];
        const now = performance.now();
        return {
          ttfb: timing.responseStart,
          document: timing.responseEnd,
          dom: timing.domContentLoadedEventEnd,
          enabled: performance.getEntriesByName("enabled")[0].startTime,
          scriptBytes: assets
            .filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
            .reduce((n, entry) => n + entry.encodedBodySize, 0),
          ...(counter && {
            success: now,
            afterClick:
              now - performance.getEntriesByName("click")[0].startTime,
          }),
          ...(!counter && {
            lcp: performance.getEntriesByName("lcp").at(-1)!.startTime,
          }),
        };
      }, counter);
      for (const [key, value] of Object.entries(metrics))
        (samples[key] ??= []).push(value);
      await context.close();
      expect(errors).toEqual([]);
    }
    const medians = Object.fromEntries(
      Object.entries(samples).map(([key, values]) => [
        key,
        Math.round(values.sort((a, b) => a - b)[3]),
      ]),
    );
    console.info(
      name,
      path,
      "ms and encoded JS bytes",
      JSON.stringify(medians),
    );
  }
}
