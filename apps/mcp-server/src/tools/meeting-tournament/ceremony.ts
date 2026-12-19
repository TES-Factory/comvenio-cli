import { z } from "zod";

export const ceremonyRoutes = {
  ceremony_start: "ceremony/start",
  ceremony_display: "ceremony/display",
  ceremony_show_all: "ceremony/show-all",
  reveal_step: "reveal/step",
  reveal: "reveal",
} as const;

const index = z.int().nonnegative();
export const ceremonyOrder = { run_id: z.uuid(), expected_version: index, request_id: z.uuid() };
const common = {
  state: z.enum(["unavailable", "waiting", "presenting", "final"]),
  display_step: index, display_version: index,
  ceremony_started_at: z.iso.datetime({ offset: true }).nullable(),
  ceremony_completed_at: z.iso.datetime({ offset: true }).nullable(),
};
const picture = {
  step: index, kind: z.enum(["waiting", "list", "podium", "rank"]), rank: z.int().min(1).max(3).nullable(),
};
const privateStage = { ...common, run_id: z.uuid(), next_display_step: index.nullable() };
export const ceremonyPlan = z.object({
  ...privateStage, ceremony_steps: z.array(z.object({ ...picture, release_target: index })),
});
export const viewerPermissions = z.object({ can_control_ceremony: z.boolean() });
export const ceremonyControl = z.object({
  id: z.uuid(), cache_generation: index, viewer_permissions: viewerPermissions, ceremony: z.object(privateStage).partial(),
}).partial();
export const ceremonyResult = ceremonyControl.extend({ changed: z.boolean() });

const text = z.string().max(300);
export const place = z.object({
  competition: text, group: text.nullable(), rank: z.int().positive(), rank_to: z.int().positive(), start_no: z.int().positive(), label: text.nullable(),
});
export const publicCeremony = z.object({
  ...common, ceremony_steps: z.array(z.object({ ...picture, entries: z.array(place) })),
}).partial();
export const ceremonyMode = z.enum(["legacy", "active", "paused"]);
export const capability = z.object({ supported: z.boolean(), enabled: z.boolean() }).partial();

// A public picture must never extend the release already present in the same response.
const visible = z.object({
  results_hidden: z.boolean(), results_state: z.enum(["hidden", "partial", "open"]),
  revealed_places: z.array(place), ceremony: publicCeremony,
}).partial();

export function validPublicStage(value: unknown): boolean {
  const view = visible.safeParse(value).data;
  if (!view) return false;
  const stage = view.ceremony;
  if (!stage?.ceremony_steps) return true;
  const restricted = view.results_hidden || view.results_state === "hidden" || view.results_state === "partial";
  const places = new Set(view.revealed_places?.map(row => JSON.stringify(row)));
  return stage.ceremony_steps.every((picture, i) => {
    if (picture.step !== i || i > (stage.display_step ?? 0) || (i > 0 && view.results_state === "hidden")) return false;
    const { kind, rank, entries } = picture;
    if (kind === "waiting" || kind === "podium") {
      return i === (kind === "waiting" ? 0 : 2) && rank === null && entries.length === 0;
    }
    if (kind === "list" ? i !== 1 || rank !== null : i < 3 || rank === null) return false;
    return entries.every(row => (kind === "list" ? row.rank > 3 : row.rank === rank) &&
      (!restricted || places.has(JSON.stringify(row))));
  });
}

