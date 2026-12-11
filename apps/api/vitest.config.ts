import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Integration tests share one database: run files one after another.
    fileParallelism: false,
    globalSetup: ["./test/global-setup.ts"],
  },
});
