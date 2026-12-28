import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startGuideServer } from "../src/service.js";
import { chromium, webkit } from "playwright-core";
export async function launch() {
  const directory = await mkdtemp(join(tmpdir(), "trip-reader-"));
  const browser =
    process.env.BROWSER === "webkit"
      ? await webkit.launch()
      : await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  const { server, origin } = await startGuideServer({
    directory,
    template: await readFile("dist/template.html", "utf8"),
    sample: "fixtures/suzhou.json",
  });
  return {
    browser,
    origin,
    directory,
    async close() {
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    },
  };
}
