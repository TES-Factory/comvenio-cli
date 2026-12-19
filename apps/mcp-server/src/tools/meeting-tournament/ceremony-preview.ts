import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue, type RequestContext, type VisibilityRefusal } from "@comvenio/connector-contracts";
import { z } from "zod";
import { capability, ceremonyMode, ceremonyPlan } from "./ceremony.ts";

type Input = Record<string, JsonValue>;
type Plan = z.infer<typeof ceremonyPlan>;
const management = z.object({
  id: z.uuid(), reveal_run: z.uuid(), results_hidden: z.boolean(), reveal_step: z.int().nonnegative(), reveal_steps: z.int().nonnegative(),
  status: z.string(), ceremony: ceremonyPlan,
});

function refuse(context: RequestContext, refusal: VisibilityRefusal): never {
  throw createConnectorError({
    code: "CONFLICT", request_id: context.request_id, retryable: false, detail: refusal.detail,
    visibility_refusal: refusal, message: "Bitte lies den Stand der Siegerehrung neu und entscheide erneut.",
  });
}

function label(plan: Plan, index: number) {
  const picture = plan.ceremony_steps[index];
  const name = !picture ? "keine Ehrung" : picture.kind === "rank" ? `Platz ${picture.rank}`
    : { waiting: "Warten", list: "Liste", podium: "Fragezeichen" }[picture.kind];
  return `Bild ${index} (${name})`;
}

function describe(operation: string, input: Input, data: z.infer<typeof management>, context: RequestContext) {
  const plan = data.ceremony;
  const { display_step: from, ceremony_steps: steps } = plan;
  if (data.reveal_run !== input.run_id || plan.run_id !== input.run_id) refuse(context, { detail: "reveal_run_changed" });
  if (plan.display_version !== input.expected_version) {
    refuse(context, { detail: "ceremony_version_conflict", display_version: plan.display_version });
  }
  const current = label(plan, from);
  const level = steps.at(-1)?.release_target ?? 0;
  if (steps.some((s, i) => s.step !== i) || (steps.length && (!steps[from] || level !== data.reveal_steps))) {
    refuse(context, { detail: "ceremony_not_allowed" });
  }
  if (operation === "reveal") {
    const remaining = Math.max(0, data.reveal_steps - data.reveal_step);
    const ranks = remaining ? ` Das umfasst ${remaining} weitere Rangstufe${remaining === 1 ? "" : "n"}.` : "";
    const reset = data.reveal_step || plan.ceremony_started_at ? " Die Sperre für das Zurücksetzen entfällt." : "";
    return {
      summary: `Alles freigeben? ${current} bleibt unverändert. ` + (data.results_hidden
        ? `Damit werden alle Ergebnisse endgültig öffentlich, einschließlich aller Plätze.${ranks}${reset} Die Freigabe ist unwiderruflich.`
        : "Alle Ergebnisse sind bereits öffentlich."),
      publishes: data.results_hidden,
    };
  }
  const previous = input.direction === "previous";
  const jump = operation === "ceremony_show_all";
  const to = jump ? steps.length - 1 : previous ? from - 1 : from + 1;
  const target = steps[to];
  if (data.status !== "finished" || plan.state === "unavailable" || !steps[from] || !target ||
      (operation === "ceremony_start" && from !== 0) ||
      (operation === "ceremony_display" && from === 0) || (!jump && !previous && plan.next_display_step !== to)) {
    refuse(context, { detail: "ceremony_not_allowed" });
  }
  const action = jump ? "Podium zeigen" : previous ? "Zurück" : from === 0 ? "Ehrung starten" : "Weiter";
  const transition = `${action}? Von ${current} auf ${label(plan, to)}. `;
  if (to === from) return { summary: `Das Schlussbild ist bereits erreicht. ${current} bleibt unverändert.`, publishes: false };
  if (!data.results_hidden) return { summary: transition + "Nur Bildwechsel.", publishes: false };

  const list = to > 0 && plan.ceremony_started_at === null;
  const count = previous ? 0 : Math.max(0, target.release_target - data.reveal_step);
  const publishes = list || count > 0;
  const effect = publishes
    ? (list && steps[1]?.release_target === 0 ? "Die leere Liste wird dauerhaft öffentlich. " : "") +
      `${count} Rangstufe${count === 1 ? "" : "n"} neu öffentlich. ` +
      (count ? "Diese Plätze bleiben dauerhaft sichtbar. " : "") + "Spielstände bleiben verdeckt. "
    : "Nur Bildwechsel, keine Rücknahme veröffentlichter Plätze. 0 Rangstufen neu öffentlich. ";
  return { summary: transition + effect + "Zurücksetzen ist bis zur vollständigen Freigabe gesperrt.", publishes };
}

export async function ceremonyPreview(operation: string, input: Input, context: RequestContext, client: ComvenioApiClient) {
  const query = { club_id: String(input.club_id), view: "management" };
  const path = `/v2/tournaments/${input.tournament_id}`;
  const current = await client.request<Input>({ method: "GET", service: "tournament", path, query, context });
  const view = await client.request<Input>({ method: "GET", service: "tournament", path: `/v2/view/tournaments/${input.tournament_id}`, context });
  const mode = ceremonyMode.safeParse(view.ceremony_mode).data;
  if (input.run_id === undefined) {
    if (mode !== "legacy") refuse(context, { detail: "ceremony_version_required" });
    return {
      summary: operation === "reveal"
        ? "Alle Ergebnisse und Platzierungen dieser Durchführung endgültig freigeben?"
        : `Schritt ${input.step} der Siegerehrung aufdecken? Spielstände bleiben bis zur vollständigen Freigabe verdeckt.`,
      publishes: true,
    };
  }
  const presets = await client.request<JsonValue>({ method: "GET", service: "tournament", path: "/v2/presets", query, context });
  const signals = z.object({ capabilities: z.object({ ceremony: capability }) }).safeParse(presets).data?.capabilities.ceremony;
  const active = mode === "active" && signals?.enabled === true;
  const pausedRelease = mode === "paused" && signals?.enabled === false && operation === "reveal";
  if (!signals?.supported || (!active && !pausedRelease)) refuse(context, { detail: "ceremony_disabled" });
  const data = management.safeParse(current).data;
  if (!data || data.id !== input.tournament_id) refuse(context, { detail: "ceremony_not_allowed" });
  return describe(operation, input, data, context);
}
