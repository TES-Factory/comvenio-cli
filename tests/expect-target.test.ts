import { describe, expect, test } from "bun:test";

import { assertExpectedTarget } from "../src/expect-target.ts";

// Gegenlesen 51b24773..1aba4c74, 5: a script binds the call to connector and club in the process
// that sends, against the sign-in this very process loaded.
describe("COMVENIO_EXPECT_CONNECTOR und COMVENIO_EXPECT_CLUB", () => {
  const club = "57eb2f95-238c-4f3f-a932-aa8e20959510";
  const dev = { oauth: { resource: "https://mcpdev.comvenio.app/cli", clubId: club } };
  const env = { COMVENIO_EXPECT_CONNECTOR: "https://mcpdev.comvenio.app/cli", COMVENIO_EXPECT_CLUB: club };

  test("ohne Erwartung keine Prüfung", () => {
    expect(() => assertExpectedTarget({ oauth: { resource: "https://mcp.comvenio.app/cli" } }, {})).not.toThrow();
  });

  test("dieselbe Gegenstelle und derselbe Verein: frei", () => {
    expect(() => assertExpectedTarget(dev, env)).not.toThrow();
    expect(() => assertExpectedTarget({ oauth: { ...dev.oauth, resource: "https://mcpdev.comvenio.app:443/cli" } }, env)).not.toThrow();
  });

  test("andere Adresse, anderer Port, anderes Schema oder anderer Verein: nichts wird aufgerufen", () => {
    for (const resource of ["https://mcp.comvenio.app/cli", "https://mcpdev.comvenio.app:8443/cli", "http://mcpdev.comvenio.app/cli", "https://mcpdev.comvenio.app/mcp", "https://u@mcpdev.comvenio.app/cli", undefined]) {
      expect(() => assertExpectedTarget({ oauth: { clubId: club, ...(resource ? { resource } : {}) } }, env), String(resource)).toThrow("erwartete Gegenstelle");
    }
    expect(() => assertExpectedTarget({ oauth: { ...dev.oauth, clubId: "0ec34e70-999a-47c4-a1b1-bdb293110fa5" } }, env)).toThrow("erwarteten Verein");
    expect(() => assertExpectedTarget({ oauth: { resource: dev.oauth.resource } }, env)).toThrow("erwarteten Verein");
  });
});
