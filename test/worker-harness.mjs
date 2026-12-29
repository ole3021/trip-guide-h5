import { unstable_dev as start } from "wrangler";

export async function launchWorker() {
  const worker = await start("src/worker.js", {
    config: "wrangler.jsonc",
    ip: "127.0.0.1",
    port: 0,
    local: true,
    persist: false,
    logLevel: "error",
    experimental: {
      disableDevRegistry: true,
      disableExperimentalWarning: true,
      watch: false,
      showInteractiveDevSession: false,
    },
  });
  return { origin: "http://127.0.0.1:" + worker.port, close: () => worker.stop() };
}
