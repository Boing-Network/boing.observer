import { expect, test } from "@playwright/test";

test("Observer loads its variable fonts from its own origin", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.resourceType() === "font" || ["fonts.googleapis.com", "fonts.gstatic.com"].includes(url.hostname)) {
      requests.push(url.href);
    }
  });

  await page.goto("/about");
  const loaded = await page.evaluate(async () => {
    const families = [
      [getComputedStyle(document.body).fontFamily, [300, 400, 500, 600, 700]],
      [getComputedStyle(document.documentElement).getPropertyValue("--font-jetbrains-mono"), [400, 500, 600]],
    ] as const;
    return Promise.all(families.map(async ([family, weights]) => {
      const faces = await Promise.all(weights.map((weight) => document.fonts.load(weight + " 16px " + family, "Boing 6913")));
      return faces.map(([face]) => face?.status === "loaded" ? face.family.replace(/["']/g, "") : null);
    }));
  });
  expect(loaded).toEqual([Array(5).fill("Comfortaa Variable"), Array(3).fill("JetBrains Mono Variable")]);
  const origin = new URL(page.url()).origin;
  expect(requests.length).toBeGreaterThanOrEqual(2);
  for (const url of requests) {
    expect(new URL(url).origin).toBe(origin);
    expect(new URL(url).pathname).toMatch(/^\/fonts\/.+\.woff2$/);
  }
});
