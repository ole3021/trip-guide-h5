import { readFile } from "node:fs/promises";
import { startGuideServer } from "./src/service.js";

try {
  const { origin, urls } = await startGuideServer({
    directory: ".local/guides",
    template: await readFile("dist/template.html", "utf8"),
    sample: "fixtures/suzhou.json",
    files: process.argv.slice(2),
    port: Number(process.env.PORT ?? 4173),
  });
  console.log("Trip Guide  " + origin + "/");
  for (const url of urls) console.log(url);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
