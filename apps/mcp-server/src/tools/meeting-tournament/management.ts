import { z } from "zod";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

export type Row = Record<string, JsonValue>;
const id = z.string().uuid();
export const version = z.number().int().positive();
export const seed = z.number().int().min(0).max(2147483647);
export const timestamp = z.string().datetime({ offset: true }).refine(v => Number.isFinite(Date.parse(v)));
export const name = (max: number) => z.string().regex(/^[^\p{Cc}\p{Cs}]+$/u).trim().min(1).refine(v => [...v].length <= max);
export const displayName = name(120);
export const proof = { informed: z.boolean().optional(), notice: z.literal(2).optional() };
export function validProof(data: { informed?: boolean; notice?: number }) {
  return (data.informed === true) === (data.notice === 2);
}
export const partner = z.union([
  z.object({ solo_id: id }).strict(),
  z.object({ display_name: displayName, ...proof }).strict().refine(validProof),
]);
export const guestFields = {
  display_name: displayName.optional(), blocked: z.boolean().optional(), objected: z.boolean().optional(),
  withdraw: z.literal(true).optional(), erase: z.literal(true).optional(),
};
export const configuration = {
  open: z.boolean().optional(), entry_mode: z.enum(["closed", "open", "invitation"]).optional(),
  max_entries: z.number().int().min(2).max(500).nullable().optional(), closes_at: timestamp.nullable().optional(),
  partner_mode: z.enum(["draw", "organizer"]).optional(),
};
export const header = z.object({
  title: name(200).optional(), starts_at: timestamp.nullable().optional(), venue: name(200).nullable().optional(),
  visibility: z.enum(["admins", "members", "public"]).optional(),
  settings: z.object({ entry_fee: z.number().int().min(0).max(100000).nullable() }).strict().optional(),
  registration: z.object({ partner_mode: configuration.partner_mode, closes_at: configuration.closes_at })
    .strict().refine(v => Object.keys(v).length > 0).optional(),
}).strict().refine(v => Object.keys(v).length > 0)
  .refine(v => !v.starts_at || !v.registration?.closes_at || Date.parse(v.registration.closes_at) < Date.parse(v.starts_at),
    { path: ["registration", "closes_at"], message: "Der Meldeschluss muss vor dem Beginn liegen." });

export const pairIds = z.array(id.nullable());
export const lifecycle = z.object({
  editions: z.int().nonnegative(), active_editions: z.int().nonnegative(), tracks: z.int().nonnegative(), history: z.int().nonnegative(),
  can_delete: z.boolean(), can_archive: z.boolean(), can_restore: z.boolean(),
});
export const receipt = { replayed: z.literal(true), applied_version: version, ids: z.array(id).min(1).max(200) };
export const cases = z.array(z.object({
  guest_ref: id, solo_id: id.nullable(), entry_id: id.nullable(), display_name: displayName,
  blocked: z.boolean(), objected: z.boolean(),
}));
export const options = z.array(z.object({
  competition_id: id.nullable(), title: name(200), entry_kind: z.enum(["pair", "single", "team"]),
  as: z.array(z.enum(["team", "solo", "single"])).max(3),
}));

export function fail(context: RequestContext, detail: string): never {
  // A status that does not allow it is a conflict, as the service answers it; every other `_invalid` is a wrong field.
  throw createConnectorError({
    code: /(?:^|_)not_found$/.test(detail) ? "NOT_FOUND"
      : /(?<!_status)_invalid\b|entry_kind_not_allowed/.test(detail) ? "VALIDATION_FAILED" : "CONFLICT", detail, request_id: context.request_id, retryable: false,
    message: "Die Änderung ist mit diesem Stand nicht möglich. Bitte neu laden und die Auswahl prüfen.",
  });
}

export async function enabled(client: ComvenioApiClient, context: RequestContext, view = "management") {
  const catalog = await client.request<{ capabilities?: { tournament_management?: { supported?: boolean; enabled?: boolean } } }>({
    method: "GET", service: "tournament", path: "/v2/presets", context,
    query: { club_id: context.club_id!, view },
  });
  const signal = catalog.capabilities?.tournament_management;
  return signal?.supported === true && signal.enabled === true;
}

export const personal = ["options", "register", "mine", "invite", "accept", "withdraw", "hide_name"];
export const series = "cai.turnier.02.series";
export const edition = "cai.turnier.03.tournament";
export const entries = "cai.turnier.04.entries";
export const registration = "cai.turnier.11.registration";
export const competitions = "cai.turnier.13.competitions";
export const managed = "/v2/management/tournaments/{tournament_id}";
export const managedSeries = "/v2/management/series/{series_id}";
export const managedCompetition = "/v2/management/competitions/{competition_id}";
