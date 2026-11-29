import { expect, test } from "bun:test";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { DomainWriteCoordinator } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { K7_ACTION_DEFINITIONS } from "../src/tools/identity-club-member-team-role/index.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/index.ts";
import { K9_ACTION_DEFINITIONS } from "../src/tools/meeting-tournament/index.ts";
import { K10_ACTION_DEFINITIONS } from "../src/tools/booking-object-task/index.ts";
import { K11_ACTION_DEFINITIONS } from "../src/tools/supply-menu-shopping/index.ts";
import { K12_ACTION_DEFINITIONS } from "../src/tools/content-homepage-news-data/index.ts";
import { K13_ACTION_DEFINITIONS } from "../src/tools/sponsor-marketing/index.ts";
import { K14_ACTION_DEFINITIONS } from "../src/tools/finance/index.ts";

const context: RequestContext = {
  request_id: crypto.randomUUID(), surface: "mcp", provider: "openai",
  subject_id: crypto.randomUUID(), oauth_grant_id: crypto.randomUUID(), club_id: crypto.randomUUID(),
  department_id: null, scopes: [], capability_version: "test", locale: "de-DE", timezone: "Europe/Berlin",
};

interface Operation {
  operation: string;
  risk_class: string;
  server_idempotent?: true;
}

test("every writable domain operation locks running calls and applies its completed replay policy", async () => {
  const coordinator = new DomainWriteCoordinator(new InMemoryDomainStateStore());
  const replayed: string[] = [];
  const definitions = [K7_ACTION_DEFINITIONS, K8_ACTION_DEFINITIONS, K9_ACTION_DEFINITIONS, K10_ACTION_DEFINITIONS, K11_ACTION_DEFINITIONS, K12_ACTION_DEFINITIONS, K13_ACTION_DEFINITIONS, K14_ACTION_DEFINITIONS];
  for (const group of definitions) {
    for (const definition of Object.values(group)) {
      if (definition.publication_state !== "implemented") continue;
      const operations: Operation[] = "operations" in definition
        ? Object.values(definition.operations)
        : [{ operation: "execute", risk_class: definition.risk_class }];
      for (const operation of operations.filter((op) => op.risk_class !== "read")) {
        const call = { action_id: definition.action_id, operation: operation.operation, idempotency_key: crypto.randomUUID() };
        const run = (mutation: () => Promise<JsonValue>, input = "original") => coordinator.run(call,
          () => coordinator.execute({ definition, operation, context, input }, mutation));
        const started = Promise.withResolvers<void>();
        const finish = Promise.withResolvers<number>();
        const first = run(() => { started.resolve(); return finish.promise; });
        await started.promise;
        await expect(run(async () => 99)).rejects.toMatchObject({ code: "CONFLICT", retryable: true });
        finish.resolve(1);
        expect(await first).toBe(1);

        const result = await run(async () => {
          replayed.push(`${call.action_id}/${call.operation}`);
          return 2;
        });
        expect(result).toBe(operation.server_idempotent ? 2 : 1);
        await expect(run(async () => 99, "changed")).rejects.toMatchObject({ code: "CONFLICT", retryable: false });
      }
    }
  }
  expect(replayed).toEqual(["cai.finance.25.entry_correction/auction_record"]);
});

test("a failed server replay retains the original binding and excludes concurrent replays", async () => {
  const store = new InMemoryDomainStateStore();
  const acquire = (owner: string, hash = "same") => store.acquireWrite("key", hash, owner, 60_000, true);
  await store.acquireWrite("key", "same", "original", 60_000);
  await store.completeWrite("key", "same", "original", { version: 1 }, 60_000);
  expect(await acquire("retry")).toEqual({ status: "acquired" });
  expect(await acquire("double-click")).toEqual({ status: "running" });
  await store.abortWrite("key", "same", "retry");
  expect(await acquire("other", "different")).toEqual({ status: "conflict" });
  expect(await acquire("next")).toEqual({ status: "acquired" });
});
