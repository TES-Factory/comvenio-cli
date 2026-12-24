import { test } from "bun:test";

// Run only by no-network.test.ts, which expects this to fail: the refusal is swallowed, as code under test may do.
test("swallows the refusal", async () => {
  await fetch("https://api.example.test/swallowed").catch(() => null);
});
