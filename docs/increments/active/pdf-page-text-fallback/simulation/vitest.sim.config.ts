import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

/** Runs the page-text fallback simulation alone, in Node (see page-text-fallback.sim.test.ts). */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/citation-bench/page-text-fallback.sim.test.ts"],
    environment: "node",
    testTimeout: 0,
  },
});
