// Linking a file to an event must send what the event-service accepts (EventAttachmentCreate/Update:
// event_id, club_id, attachment_type, attachment_id, title, note). Before 2026-12-23 add sent file_id,
// description and is_public: every call ended in 422 (rehearsal on DEV), and update answered 200
// without changing the description.
import { expect, test } from "bun:test";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const file = "33333333-3333-4333-8333-333333333333";
const link = "44444444-4444-4444-8444-444444444444";
const attachments = "cai.event.16.attachment_list_show_add_update_delete" as const;

const parse = (operation: string, raw: Record<string, unknown>) =>
  K8_ACTION_SCHEMAS[attachments].input.parse({ club_id: club, operation, ...raw }) as Args[2];

async function run(operation: string, raw: Record<string, unknown>) {
  const requests: any[] = [];
  const client = { request: async (request: any) => { requests.push(request); return request.method === "GET" && request.path === `/events/${event}` ? { id: event, club_id: club } : { ok: true }; } } as unknown as Args[4];
  await executeK8Operation(attachments, operation, parse(operation, raw), { club_id: club, request_id: "synthetic" } as Args[3], client);
  return requests.filter((request) => request.method !== "GET");
}

test("add sends the file as attachment_id together with event_id and club_id", async () => {
  const [request] = await run("add", { event_id: event, attachment: { file_id: file, attachment_type: "title_picture", title: "Titelbild", description: "Szene" } });
  expect(request.method).toBe("POST");
  expect(request.path).toBe(`/events/${event}/attachments`);
  expect(request.body).toEqual({ event_id: event, club_id: club, attachment_type: "title_picture", attachment_id: file, title: "Titelbild", note: "Szene" });
});

test("add without title and description sends neither", async () => {
  const [request] = await run("add", { event_id: event, attachment: { file_id: file, attachment_type: "flyer" } });
  expect(request.body).toEqual({ event_id: event, club_id: club, attachment_type: "flyer", attachment_id: file });
});

test("update sends the description as note", async () => {
  const [request] = await run("update", { attachment_id: link, changes: { title: "Neu", description: null } });
  expect(request).toMatchObject({ method: "PATCH", path: `/events/attachments/${link}` });
  expect(request.body).toEqual({ title: "Neu", note: null });
});

for (const bad of [{ attachment_type: "banner" }, { attachment_type: "flyer", is_public: true }, { attachment_type: "flyer", title: "x".repeat(256) }]) {
  test(`add refuses what the service does not know ${JSON.stringify(bad).slice(0, 60)}`, () => {
    expect(() => parse("add", { event_id: event, attachment: { file_id: file, ...bad } })).toThrow();
  });
}

for (const bad of [{ attachment_type: "flyer" }, { is_public: true }]) {
  test(`update refuses what the service would drop ${JSON.stringify(bad)}`, () => {
    expect(() => parse("update", { attachment_id: link, changes: bad })).toThrow();
  });
}
