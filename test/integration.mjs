// Use the Loom's own installed CLI and deterministic Kernel scenarios. Keep the
// local Worker alive throughout, with a fresh namespace and no remote credentials.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { launchWorker } from "./worker-harness.mjs";

const cwd = resolve(process.argv[2] ?? "../trip-guide");
const probe = await readFile(resolve(cwd, "test/online.mjs"), "utf8");
if (!probe.includes("TRIP_GUIDE_TEST_ORIGIN")) throw new Error("This Loom lacks the online handoff test.");
const worker = await launchWorker();
try {
  const child = spawn("bun", ["run", "check"], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, TRIP_GUIDE_TEST_ORIGIN: worker.origin },
  });
  const [code] = await once(child, "exit");
  if (code !== 0) throw new Error("Trip Guide integration failed");
} finally {
  await worker.close();
}
