import { tournamentRefusalLine, type ComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import { amount, list, shown } from "./clubs-preview.ts";
import { PLACE_LIMIT, places, thisYear, tracks } from "./hub.ts";
import { play, view } from "./hub-view.ts";
import { fail, type Row } from "./management.ts";

// What a person confirms before a write of the lines and the playing areas and of the earlier years in cai.turnier.02 (contract
// turnier-hub-oberflaeche v6 § 4.2): the thing by its name, what changes, who sees it, what cannot be undone. Names of
// champions and memories never stand here, only that there are some.

const row = (value?: JsonValue): Row => value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
const rows = (value?: JsonValue): Row[] => Array.isArray(value) ? value.map((item) => row(item)) : [];
const same = (a: JsonValue | undefined, b: JsonValue | undefined) => String(a).toLowerCase() === String(b).toLowerCase();
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const rhythm = (line: Row) => typeof line.every_years !== "number" ? "ohne festen Rhythmus"
  : `${line.every_years === 1 ? "jedes Jahr" : `alle ${line.every_years} Jahre`}${typeof line.month === "number" ? ` im ${MONTHS[line.month - 1]}` : ""}`;
const FINAL = "Das lässt sich nicht rückgängig machen.";
const NOTHING = "Es ändert sich nichts.";
const MAX = 1000;

/** `bound`: what the confirmation holds for beside the sentence, where the sentence only counts. */
export interface HubPreview { subject: string; summary: string; recoverable: boolean; bound?: JsonValue }

export async function hubPreview(action: string, input: Row, context: RequestContext, client: ComvenioApiClient): Promise<HubPreview> {
  const op = String(input.operation);
  const get = (path: string, view: { view?: string } = { view: "management" }) => client.request<Row>({ method: "GET", service: "tournament", path, query: { club_id: context.club_id!, ...view }, context });
  const refuse = (body: Row): never => fail(context, tournamentRefusalLine(body));
  const current = (state: Row): Row => {
    if (state.version !== input.version) refuse({ detail: "version_conflict", version: state.version ?? null });
    return state;
  };
  const pick = (all: Row[], id: JsonValue | undefined): Row => all.find((item) => same(item.id, id)) ?? fail(context, "not_found");
  let bound: JsonValue | undefined;
  const preview = async (): Promise<[subject: string, summary: string, recoverable?: boolean]> =>
    action === places ? await placePreview() : action === tracks ? await trackPreview() : action === view ? await ownPreview()
      : action === play ? await disputePreview() : await historyPreview();

  // ── Lines and earlier years of a series ──
  const seriesPath = `/v2/series/${input.series_id}`;
  const changes = row(input.changes);
  /** Only what really becomes different; the service keeps an empty text as none. */
  const differs = (state: Row, key: string) => changes[key] !== undefined && (changes[key] === "" ? null : changes[key]) !== (state[key] ?? null);

  async function trackPreview(): Promise<[string, string, boolean?]> {
    const series = await get(seriesPath);
    const subject = `Serie „${shown(series.title, "ohne lesbaren Titel")}“`;
    const seen = series.visibility === "admins" ? "Zu sehen nur für die Turnierleitung."
      : "Zu sehen für alle mit Leserecht im Turnierbereich, nicht öffentlich.";
    if (op === "create") {
      if (series.archived_at) refuse({ detail: "series_archived" });
      return [subject, `Linie „${shown(input.title, "ohne lesbaren Titel", 195)}“ anlegen, ${rhythm(input)}. ${seen}`];
    }
    const line = pick(rows((await get(`${seriesPath}/tracks`)).tracks), input.track_id);
    const name = `Linie „${shown(line.title, "ohne lesbaren Titel", 195)}“`;
    if (op === "delete") {
      const { editions, history } = row(line.counts);
      if (editions || history) refuse({ detail: "track_in_use", editions: editions ?? 0, history: history ?? 0 });
      return [subject, `${name} endgültig löschen. Sie hat weder Ausgaben noch Nachträge. ${FINAL}`, false];
    }
    current(line);
    // Without its years a line has no month either.
    const next: Row = { ...line, ...changes, ...(changes.every_years === null ? { month: null } : {}) };
    const parts = [
      differs(line, "title") ? `umbenennen in „${shown(changes.title, "ohne lesbaren Titel", 195)}“, die Ausgaben behalten ihren Titel` : "",
      rhythm(next) !== rhythm(line) ? `${rhythm(next)} statt ${rhythm(line)}${next.every_years === null ? ", es gibt keinen Terminvorschlag mehr" : ""}` : "",
      differs(line, "position") ? `Sortierung ${changes.position} statt ${line.position}` : "",
    ].filter(Boolean);
    return [subject, parts.length ? `${name} ändern: ${parts.join("; ")}. ${seen}` : `${name}: ${NOTHING}`];
  }

  async function historyPreview(): Promise<[string, string, boolean?]> {
    const series = await get(seriesPath);
    const subject = `Serie „${shown(series.title, "ohne lesbaren Titel")}“`;
    const seen = "Nur die Turnierleitung sieht Nachträge, sie zählen in keiner Rangliste.";
    const lineOf = async (id: JsonValue) => {
      const line = rows((await get(`${seriesPath}/tracks`)).tracks).find((item) => same(item.id, id));
      return line ? `Linie „${shown(line.title, "ohne lesbaren Titel", 195)}“` : refuse({ detail: "history_invalid", t2_reason: "track_id" });
    };
    // The service returns the texts of a year past the name period as empty and clears them.
    const kept = (next: Row) => {
      const what = [next.champion_label ? "Siegerangabe" : "", next.story ? "Erinnerung" : ""].filter(Boolean);
      if (!what.length) return "";
      const winners = row(series.names_retention).winners;
      const period = typeof winners === "number" ? winners : 10;
      const end = Number(next.year) + period;
      const [subject, stays, goes] = what.length > 1 ? ["Siegerangabe und Erinnerung", "bleiben", "werden"] : [`Die ${what[0]}`, "bleibt", "wird"];
      return end < thisYear() ? ` ${subject} ${goes} für ${next.year} nicht mehr aufbewahrt: Die Namensfrist der Serie (${amount(period, "Jahr", "Jahre")}) ist vorbei.`
        : ` ${subject} ${stays} bis Ende ${end}.`;
    };
    const text = (label: string, value: JsonValue | undefined) => `${label} (${[...String(value)].length} Zeichen)`;
    if (op === "history_add") {
      if (series.archived_at) refuse({ detail: "series_archived" });
      const parts = [
        input.track_id ? await lineOf(input.track_id) : "",
        input.champion_label ? `mit ${text("Siegerangabe", input.champion_label)}` : "", input.story ? `mit ${text("Erinnerung", input.story)}` : "",
      ].filter(Boolean);
      return [subject, `Nachtrag „${shown(input.title, "ohne lesbaren Titel", 195)}“ für ${input.year} anlegen${parts.length ? `, ${parts.join(", ")}` : ""}.${kept(input)} ${seen}`];
    }
    const entry = pick(rows((await get(`${seriesPath}/history`)).history), input.history_id);
    const name = `Nachtrag „${shown(entry.title, "ohne lesbaren Titel", 195)}“ (${entry.year})`;
    if (op === "history_delete") {
      const what = [entry.champion_label ? "Siegerangabe" : "", entry.story ? "Erinnerung" : ""].filter(Boolean).join(" und ");
      return [subject, `${name} endgültig löschen${what ? `, mit ${what}` : ""}. ${FINAL}`, false];
    }
    current(entry);
    const texts = ([["champion_label", "Siegerangabe"], ["story", "Erinnerung"]] as const).flatMap(([key, label]) =>
      !differs(entry, key) ? [] : changes[key] ? [`neue ${text(label, changes[key])}`] : [`${label} entfernen`]);
    const parts = [
      differs(entry, "title") ? `Titel „${shown(changes.title, "ohne lesbaren Titel", 195)}“` : "",
      differs(entry, "year") ? `Jahr ${changes.year}` : "",
      differs(entry, "track_id") ? changes.track_id ? await lineOf(changes.track_id) : "ohne Linie" : "",
      ...texts,
    ].filter(Boolean);
    return [subject, parts.length ? `${name} ändern: ${parts.join("; ")}.${kept({ ...entry, ...changes })} ${seen}` : `${name}: ${NOTHING}`];
  }

  // ── What a person changes for themselves ──
  const sideName = (value?: JsonValue): string => Array.isArray(value) ? value.map((one) => sideName(one)).join(" und ")
    : shown(row(value).name ?? row(value).label, typeof row(value).start_no === "number" ? `Start ${row(value).start_no}` : "noch offen", 80);

  async function ownPreview(): Promise<[string, string, boolean?]> {
    if (op === "rankings_objection") {
      const what = "alle Teilnahmen beim eigenen Verein, auch frühere,";
      return ["Eigene Teilnahmen", input.object === true
        ? `Widerspruch einlegen. Dann zählen ${what} nicht mehr für Ranglisten, Chronik und Vergleiche; bei Paaren und Mannschaften fehlt dort der ganze Start. In den Turnieren selbst ändert sich nichts. Der Widerspruch lässt sich zurücknehmen.`
        : `Widerspruch zurücknehmen. Dann können ${what} wieder für öffentliche Ranglisten, Chronik und Vergleiche zählen.`];
    }
    const game = await client.request<Row>({ method: "GET", service: "tournament", path: `/v2/view/tournaments/${input.tournament_id}/matches/${encodeURIComponent(String(input.ref))}`,
      query: { club_id: context.club_id! }, context });
    const subject = `Spiel ${sideName(game.home)} gegen ${sideName(game.away)}`;
    if (game.cheers === null || game.cheers === undefined) refuse({ detail: "engagement_off" });
    const cheers = row(game.cheers);
    if (cheers.open !== true) refuse({ detail: "cheers_closed" });
    const mine = cheers.mine === "home" || cheers.mine === "away" ? cheers.mine : null;
    if (mine === input.side) return [subject, `${mine ? `Der Daumen gilt schon ${sideName(game[mine])}` : "Es gibt keinen eigenen Daumen"}. ${NOTHING}`];
    if (input.side === null) return [subject, `Daumen für ${sideName(game[mine!])} zurücknehmen.`];
    return [subject, `Daumen für ${sideName(game[String(input.side)])} drücken${mine ? ` statt für ${sideName(game[mine])}` : ""}. Zu sehen ist nur die Anzahl, nie wer gedrückt hat.`];
  }

  async function disputePreview(): Promise<[string, string, boolean?]> {
    const plan = await client.request<Row>({ method: "GET", service: "tournament", path: `/v2/tournaments/${input.tournament_id}/games`, query: { view: "player" }, context });
    const round = input.round ?? plan.current_round;
    const game = rows(plan.games).find((item) => item.table_no === input.table_no && item.round === round) ?? fail(context, "table_not_found");
    const score = (result: Row) => {
      const [home, away] = [row(result.home), row(result.away)];
      return `${home.wins ?? 0}:${away.wins ?? 0} (${home.points ?? 0}:${away.points ?? 0})`;
    };
    if (!game.result || !game.reported_side) refuse({ detail: "dispute_not_allowed", reason: "no_report" });
    return [`Durchgang ${round}, Tisch ${input.table_no}`, `${sideName(game.home)} gegen ${sideName(game.away)}. Das gemeldete Ergebnis ${score(row(game.result))} bestreiten${input.home ? ` und ${score(input)} dagegenhalten` : ""}. Die Turnierleitung entscheidet.`];
  }

  // ── The playing areas of a tournament ──
  async function placePreview(): Promise<[string, string, boolean?]> {
    const base = `/v2/tournaments/${input.tournament_id}`;
    // The management view of the tournament is for its managers alone; blocking, freeing and moving also belong to whoever
    // manages results. The lists below the service gives both.
    const tournament = await get(base, ["block", "unblock", "move"].includes(op) ? {} : undefined);
    const subject = `Turnier „${shown(tournament.title, "ohne lesbaren Titel")}“`;
    const existing = rows((await get(`${base}/places`)).places);
    const nameOf = (place: Row) => shown(place.name, "ohne lesbaren Namen", 40);
    const areas = (n: number) => amount(n, "Spielfläche", "Spielflächen");
    const names = (some: Row[], where = "list") => list(some.map(nameOf), 600, where);
    /** Tennis and football give a match without an area one by themselves while the tournament runs. */
    const fills = tournament.status === "running" && tournament.sport !== "watten" && tournament.auto_assign_places !== false;
    const waiting = !fills ? "" : tournament.auto_assign_places === undefined ? " Ist die automatische Platzvergabe an, werden Spiele ohne Platz sofort verteilt."
      : " Spiele ohne Platz werden sofort verteilt.";
    const seen = { public: "öffentlich", members: "für Mitglieder" }[String(tournament.visibility)];
    const seenBy = (n: number) => seen && n ? ` ${n === 1 ? "Der Name steht" : "Die Namen stehen"} ${seen} bei den Spielen.` : "";
    const watten = tournament.sport === "watten";
    /** Every game of the tournament; there are none before its start. */
    const gamesOf = async () => {
      const plan = await get(`${base}/${watten ? "games" : "matches"}`);
      return { plan, games: rows(watten ? plan.games : plan.matches) };
    };
    const enter = (next: Row[], where: string) => {
      const taken = new Set(existing.map((place) => String(place.name).toLowerCase()));
      if (next.some((place) => taken.has(String(place.name).toLowerCase()))) refuse({ detail: "place_name_taken" });
      if (existing.length + next.length > PLACE_LIMIT) refuse({ detail: "place_limit", limit: PLACE_LIMIT });
      return `${areas(next.length)}: ${names(next, where)}`;
    };
    if (op === "create") {
      const parents = [...new Set(rows(input.places).flatMap((place) => place.parent_id ? [nameOf(existing.find((item) => same(item.id, place.parent_id))
        ?? refuse({ detail: "place_invalid", t2_reason: "parent_id" }))] : []))];
      const added = enter(rows(input.places), "deiner Eingabe").replace(":", " anlegen:");
      return [subject, `${added}${parents.length ? `, als Teil von ${parents.map((name) => `„${name}“`).join(", ")}` : ""}.`
        + `${seenBy(rows(input.places).length)}${waiting}`];
    }
    if (op === "from_layout") {
      if (!["draft", "open"].includes(String(tournament.status))) refuse({ detail: "tournament_status_invalid", t2_status: tournament.status ?? null });
      const layout = await client.request<Row>({ method: "GET", service: "object", path: `/object-layouts/${input.layout_id}`, context });
      if (!same(layout.club_id, context.club_id!)) fail(context, "not_found");
      if (tournament.layout_id && !same(tournament.layout_id, layout.id)) refuse({ detail: "layout_conflict" });
      if (layout.version !== input.layout_version) refuse({ detail: "layout_version_conflict", current_version: layout.version ?? null });
      const items = rows(layout.items).filter((item) => item.kind === "place");
      const wanted = Array.isArray(input.item_ids) ? input.item_ids : items.map((item) => item.id!);
      if (wanted.some((id) => !items.some((item) => item.id === id))) refuse({ detail: "place_invalid", t2_reason: "item_ids" });
      const imported = new Set(existing.map((place) => place.layout_item_id));
      const added = items.filter((item) => wanted.includes(item.id!) && !imported.has(item.id!));
      const there = wanted.length - added.length;
      return [subject, `Aus dem Anlagenplan „${shown(layout.name, "ohne lesbaren Namen", 40)}“ (Fassung ${layout.version}) `
        + `${added.length ? enter(added, "diesem Anlagenplan").replace(":", " übernehmen:") : "keine neue Spielfläche übernehmen"}${there ? `; ${there} ${there === 1 ? "ist" : "sind"} schon da` : ""}.`
        + `${seenBy(added.length)} Das Turnier ist danach mit diesem Plan verbunden.`];
    }
    if (op === "unlink_layout") {
      if (tournament.venue_mode !== "layout" && !existing.some((place) => place.layout_item_id || place.object_id)) return [subject, `Kein Anlagenplan verbunden. ${NOTHING}`];
      return [subject, `Verbindung zum Anlagenplan lösen. ${existing.length === 1 ? "Die Spielfläche bleibt" : `Alle ${areas(existing.length)} bleiben`}, ohne Verbindung zu den Objekten des Vereins.`];
    }
    if (op === "reorder") {
      const order = Array.isArray(input.place_ids) ? input.place_ids : [];
      if (order.length !== existing.length || existing.some((place) => !order.some((id) => same(id, place.id)))) refuse({ detail: "place_invalid", t2_reason: "sort_order" });
      // Watten fills its tables in this order, so it stands while a round runs.
      if (watten && rows(tournament.rounds).some((round) => round.number === tournament.current_round && round.status === "running")) refuse({ detail: "tournament_status_invalid", t2_status: tournament.status ?? null });
      return [subject, `${areas(existing.length)} in neue Reihenfolge: ${names(order.map((id) => pick(existing, id)))}.`];
    }
    if (op === "move") {
      const target = pick(existing, input.to_place_id);
      if (target.is_blocked === true) refuse({ detail: "place_blocked" });
      const { plan, games } = await gamesOf();
      /** A side is one start or, where partners are drawn for every round, its players with a start each. */
      const side = (value?: JsonValue) => {
        const numbers = (Array.isArray(row(value).players) ? rows(row(value).players) : [row(value)]).flatMap(({ start_no }) => typeof start_no === "number" ? [start_no] : []);
        return numbers.length ? `Start ${numbers.join(" und ")}` : "noch offen";
      };
      const to = `nach „${nameOf(target)}“`;
      if (input.from_place_id !== undefined) {
        const from = pick(existing, input.from_place_id);
        const open = games.filter((game) => same(game.place_id, from.id) && game.status !== "confirmed" && (!watten || game.round === plan.current_round));
        // The service moves what lies there when the order arrives: a new round or another game needs a new confirmation.
        bound = { round: plan.current_round ?? null, games: open.map((game) => String(game.id)).sort() };
        // With hidden results a helper reads only the own games (the answer then holds their points), but moves them all.
        if (plan.my_points !== undefined) return [subject, `Alle offenen Spiele von „${nameOf(from)}“ ${to} verlegen. Welche das sind, zeigt Comvenio bei verdeckten Ergebnissen nur der Turnierleitung.${waiting}`];
        if (!open.length) return [subject, `Auf „${nameOf(from)}“ liegt kein offenes Spiel. ${NOTHING}`];
        return [subject, `${amount(open.length, "offenes Spiel", "offene Spiele")} von „${nameOf(from)}“ ${to} verlegen.${waiting}`];
      }
      const game = pick(games, input.game_id ?? input.match_id);
      if (game.status === "confirmed") refuse({ detail: "game_status_invalid", t2_status: "confirmed" });
      const from = existing.find((place) => same(place.id, game.place_id));
      return [subject, `Spiel ${side(game.home)} gegen ${side(game.away)} ${from ? `von „${nameOf(from)}“ ` : ""}${to} verlegen.${waiting}`];
    }
    const place = pick(existing, input.place_id);
    const area = `Spielfläche „${nameOf(place)}“`;
    if (op === "block") {
      const reason = `Grund: „${shown(input.reason, "nicht darstellbar", 200)}“, den nur die Leitung sieht`;
      // Blocked already, only a new reason changes something (tournament-service, B-2026-12-22-18-170).
      if (place.is_blocked === true) return [subject, `${area} ist schon gesperrt. ${input.reason === undefined || input.reason === place.block_reason ? NOTHING : `Neuer ${reason}.`}`];
      return [subject, `${area} sperren${input.reason === undefined ? "" : `, ${reason}`}.`
        + " Spiele dort bleiben liegen; verlege sie mit move. Neue Spiele kommen nicht mehr dorthin."];
    }
    if (op === "unblock") return [subject, place.is_blocked === true ? `${area} wieder freigeben.${waiting}` : `${area} ist nicht gesperrt. ${NOTHING}`];
    if (op === "delete") {
      if (existing.some((item) => same(item.parent_id, place.id))) refuse({ detail: "place_invalid", t2_reason: "parent_id" });
      const played = ["draft", "open"].includes(String(tournament.status)) ? 0 : (await gamesOf()).games.filter((game) => same(game.place_id, place.id)).length;
      if (played) refuse({ detail: "place_in_use", games: played });
      return [subject, `${area} endgültig löschen. ${FINAL}`, false];
    }
    current(place);
    const parent = changes.parent_id ? existing.find((item) => same(item.id, changes.parent_id)) ?? refuse({ detail: "place_invalid", t2_reason: "parent_id" }) : null;
    const parts = [
      differs(place, "name") ? `umbenennen in „${shown(changes.name, "ohne lesbaren Namen", 40)}“${seen ? `, der Name steht ${seen} bei den Spielen` : ""}` : "",
      differs(place, "parent_id") ? parent ? `als Teil von „${nameOf(parent)}“ führen` : "nicht mehr als Teil eines anderen Felds führen" : "",
    ].filter(Boolean);
    return [subject, parts.length ? `${area} ${parts.join("; ")}.` : `${area}: ${NOTHING}`];
  }

  const [subject, text, recoverable = true] = await preview();
  const summary = `${subject}: ${text}`;
  if (summary.length > MAX) fail(context, "hub_preview_too_long");
  return { subject, summary, recoverable, ...(bound === undefined ? {} : { bound }) };
}
