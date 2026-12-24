import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { CHANGES, editionText } from "./hub-edition.ts";
import { competitions, configuration, edition, enabled, entries, fail, lifecycle, personal, registration, series, type Row } from "./management.ts";

function row(value?: JsonValue): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function rows(value?: JsonValue): Row[] {
  return Array.isArray(value) ? value.map(row) : [];
}
const number = (v?: JsonValue) => typeof v === "number" && Number.isSafeInteger(v) ? v : null;
const reference = (id: JsonValue) => String(id).slice(0, 8) + "…" + String(id).slice(-8);
const berlin = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "longOffset",
});
const time = (v: JsonValue) => v === null ? "entfernen" : berlin.format(new Date(String(v)));
const fee = (v?: JsonValue) => v == null ? "keine Angabe" : number(v) === null ? "unbekannt" : v + " €";
const mode = (v?: JsonValue) => v === "draw" ? "Los" : "Handwahl";
const visibility = (v?: JsonValue) => v === "public" ? "öffentlich" : v === "members" ? "Vereinsmitglieder" : "Leitung";

function editText(input: Row, current: Row, context: RequestContext) {
  const change = row(input.changes);
  const reg = row(change.registration);
  const fields: string[] = [];
  if (change.title) fields.push("Titel ändern");
  if ("venue" in change) fields.push(change.venue === null ? "Ort entfernen" : "Ort ändern");
  if ("starts_at" in change) fields.push("Beginn " + time(change.starts_at!));
  if (change.visibility) fields.push("Sichtbarkeit für " + visibility(change.visibility));
  if (reg.partner_mode) fields.push("Paarbildung per " + mode(reg.partner_mode));
  if ("closes_at" in reg) fields.push("Meldeschluss " + time(reg.closes_at!) + " (Partnerlinks können früher verfallen)");
  if ("entry_fee" in row(change.settings)) {
    if (!current.settings) fail(context, "management_disabled");
    fields.push("Startgeld je Hauptstart von " + fee(row(current.settings).entry_fee) + " auf " +
      fee(row(change.settings).entry_fee) + " auch für bestehende Anmeldungen, keine Zahlung");
  }
  if (change.position !== undefined) fields.push("Position " + change.position);
  if (!fields.length || Object.keys(row(change.settings)).some(key => key !== "entry_fee")) fields.push("Wettbewerbseinstellungen ändern");
  const starts = "starts_at" in change ? change.starts_at : current.starts_at;
  const closes = "closes_at" in reg ? reg.closes_at : row(current.registration).closes_at;
  if (("starts_at" in change || "closes_at" in reg) && starts && closes && Date.parse(String(starts)) <= Date.parse(String(closes))) {
    fail(context, "registration_invalid (t2_reason: registration.closes_at)");
  }
  return fields.join(", ") + ". Sichtbar gemäß Freigabe und Anmeldung. Bitte Angemeldete selbst informieren.";
}

const AGE = { youth: "Jugend", adults: "Erwachsene" };
const ageClass = (key: string): keyof typeof AGE => key.startsWith("U") ? "youth" : "adults";
const ageName = (key?: JsonValue) => typeof key !== "string" ? "offen" : key === "ADULT" ? AGE.adults : key.replace(/^O/u, "Ü");

const knownAge = (current: Row): keyof typeof AGE | null => current.age_class === "youth" || current.age_class === "adults" ? current.age_class : null;
/** Whom the tournament is for after the change: an age key brings it along, without one it stays. */
const nextAge = (change: Row, current: Row): keyof typeof AGE | null => typeof change.age_key === "string" ? ageClass(change.age_key)
  : change.age_class === undefined ? knownAge(current) : change.age_class as keyof typeof AGE | null;

/** The service keeps live scores of its own choice for adults alone: with another age class they fall back to the management. */
const liveText = (change: Row, current: Row, next: unknown) => next === "adults" || knownAge(current) !== "adults" || change.live_scores !== undefined ? ""
  : current.live_scores === "reporters" ? " Live-Stände trägt danach nur noch die Turnierleitung ein."
    : current.live_scores === "off" ? " Live-Stände sind danach wieder möglich, eintragen kann sie nur die Turnierleitung." : "";

/** The age class (sport-register v1 § 4): from what to what, what it changes for everybody, and what the service would refuse. */
function ageText(change: Row, current: Row, context: RequestContext) {
  // A service without the field calls it invalid, which would read here as a wrong age class.
  if ("age_key" in change && !("age_key" in current)) fail(context, "age_key_unsupported");
  const [known, next, key] = [knownAge(current), nextAge(change, current), change.age_key];
  if (key === null) {
    return "Altersklasse entfernen, bisher " + ageName(current.age_key) + "." + (known ? " Das Turnier bleibt eines für " + AGE[known] + "." : "");
  }
  if (known === "youth" && next !== "youth" && current.status !== "draft" && current.status !== "open") fail(context, "age_class_locked");
  if (!known && next === "adults" && change.confirm_adults !== true) fail(context, "age_class_unconfirmed");
  // Youth or adults alone, without an exact class: a class that contradicts it goes.
  const lost = key === undefined && typeof current.age_key === "string" && ageClass(current.age_key) !== next ? " Die Altersklasse " + ageName(current.age_key) + " entfällt." : "";
  return (key === undefined ? "" : "Altersklasse von " + ageName(current.age_key) + " auf " + ageName(key) + ". ")
    + (next ? "Das Turnier ist damit für " + AGE[next] + "." : "Das Turnier ist danach weder für Jugend noch für Erwachsene festgelegt.") + lost
    + (next === "youth" ? " Öffentlich stehen keine Namen von Personen und keine Kader."
      : !next ? " Öffentlich stehen dann statt der Namen Startnummern." : known ? "" : " Bestätigt wird, dass nur Erwachsene teilnehmen.")
    + liveText(change, current, next)
    + " Öffentliche Namen von Mannschaften, die nicht mehr passen, bildet der Dienst neu; eine Ausschreibung zeigt die Änderung sofort.";
}

function configurationText(i: Row) {
  const changes = [];
  if (i.entry_mode || "open" in i) changes.push(i.entry_mode === "invitation" ? "nur mit Einladung" : i.open || i.entry_mode === "open" ? "öffnen" : "schließen");
  if ("max_entries" in i) changes.push(i.max_entries === null ? "Platzgrenze aufheben" : "Platzgrenze " + i.max_entries);
  if ("closes_at" in i) changes.push("Meldeschluss " + time(i.closes_at!));
  if (i.partner_mode) changes.push("Paarbildung per " + mode(i.partner_mode));
  return "Anmeldung ändern, " + changes.join(", ") + ". Wartende können nachrücken, Links früher verfallen.";
}

function personalText(i: Row, current: Row, context: RequestContext) {
  const protection = i.hide_name === false ? "Namensanzeige gemäß Freigabe möglich." : "Name bleibt geschützt.";
  if (i.operation === "register" || i.operation === "accept") {
    const choices = rows(current.competitions);
    const target = choices.find(c => i.operation === "accept" ? Array.isArray(c.as) && !c.as.length
      : (i.competition_id === undefined ? choices.length === 1 : c.competition_id === i.competition_id) && Array.isArray(c.as) && c.as.includes(i.as!));
    if (!target) fail(context, "registration_invalid");
    const what = i.operation === "accept" ? "Partnerlink annehmen" : i.as === "team" ? "Als Team anmelden" : i.as === "solo" ? "Solo anmelden" : "Einzel anmelden";
    return what + " im Wettbewerb " + (choices.indexOf(target) + 1) + " mit dem eigenen Konto. " + protection;
  }
  if (!current.kind && i.operation !== "hide_name") fail(context, "registration_closed");
  if (i.operation === "invite") return "Eigenen Partnerlink erneuern. Der bisherige Link verfällt.";
  if (i.operation === "hide_name") return i.hide ? "Eigenen Namen verbergen." : "Eigene Namenssperre aufheben. Andere Sperren bleiben wirksam.";
  return "Eigene Anmeldung zurückziehen. " + (current.kind === "team" && current.role !== "partner"
    ? "Beide werden abgemeldet." : "Eine Person wird abgemeldet.") + " Links und Tipps können verfallen.";
}

export async function managementPreview(action: string, input: Row, context: RequestContext, client: ComvenioApiClient) {
  const op = String(input.operation);
  const self = action === registration && personal.includes(op);
  const versioned = input.expected_version !== undefined;
  const legacy = action === entries || (action === edition || action === competitions) && op === "update"
    || action === registration && ["configure", "pair", "remove_solo"].includes(op);
  if (!(self || legacy || versioned && action === series)) return;
  const target = action === series ? input.series_id : input.tournament_id ?? input.competition_id;
  if (!target) fail(context, "not_found");
  const subject = (action === series ? "Serie " : input.tournament_id ? "Ausgabe " : "Wettbewerb ") + reference(target);
  const path = "/v2/tournaments/" + input.tournament_id;
  const query = { club_id: context.club_id!, view: self ? "player" : "management" };
  const get = (path: string) => client.request<Row>({ method: "GET", service: "tournament", path, query, context });
  const result = (message: string, recoverable = false) => {
    const summary = subject + (versioned ? " (Stand " + input.expected_version + ")" : "") + " – " + message;
    if (summary.length > 1000) fail(context, "hub_preview_too_long");
    return { subject, summary, recoverable };
  };

  if (self) {
    const choice = op === "register" || op === "accept";
    if (choice && !await enabled(client, context, "player")) return result(op === "register" ? "Eigenes Konto anmelden." : "Partnerlink für das eigene Konto annehmen.");
    const current = choice ? await client.request<Row>({
      method: "POST", service: "tournament", path: path + "/register/options", context, query,
      body: input.token ? { token: input.token } : input.invitation_token ? { invitation_token: input.invitation_token } : {},
      writes_nothing: true, redirect: "manual",
    }) : await get(path + "/register");
    return result(personalText(input, current, context));
  }
  const active = await enabled(client, context);
  if (versioned && !active) fail(context, "management_disabled");
  if (!versioned) {
    const change = row(input.changes);
    const overlap = action === registration || "entry_fee" in row(change.settings)
      || action === edition && ["title", "venue", "starts_at", "visibility"].some(k => k in change);
    if (active && overlap) {
      // Only a main fee overlaps. Verify a side competition before keeping the old path.
      if (action !== competitions || !input.tournament_id) fail(context, "management_version_required");
      const head = await get(path);
      const side = rows(head.competitions).find(c => c.id === input.competition_id);
      if (head.id !== input.tournament_id || !side || side.key === "main") fail(context, "management_version_required");
      return result("Nebenwettbewerb " + reference(input.competition_id!) + ". " + editText(input, side, context));
    }
    if (action !== entries) {
      if (action === registration) return result(op === "configure" ? configurationText(input) : op === "pair" ? "Einzelanmeldungen paaren." : "Einzelanmeldung entfernen.");
      const ages = "age_key" in change || "age_class" in change, hub = CHANGES.some(key => key in change);
      if (action === edition && (ages || hub)) {
        const state = await get(path);
        if (state.id !== input.tournament_id) fail(context, "not_found");
        const others = Object.keys(change).some(key => ![...CHANGES, "age_key", "age_class", "confirm_adults"].includes(key));
        return result([hub && await editionText(change, state, nextAge(change, state) === "adults", context, client),
          ages && ageText(change, state, context), others && "Dazu weitere Einstellungen ändern."].filter(Boolean).join(" "));
      }
      return result("Einstellungen ändern. Sichtbarkeit gemäß Freigabe prüfen.");
    }
  }

  const check = (state: Row, id?: JsonValue) => {
    if (id && state.id !== id || state.club_id && state.club_id !== context.club_id
      || state.tournament_id && state.tournament_id !== input.tournament_id) fail(context, "not_found");
    if (versioned && state.version !== input.expected_version) fail(context, "version_conflict");
    return state;
  };
  if (action === series) {
    const data = check(await get("/v2/series/" + target), target);
    const counts = lifecycle.safeParse(data.lifecycle);
    if (!counts.success) fail(context, "management_disabled");
    const c = counts.data;
    const total = c.editions + " Ausgaben, " + c.tracks + " Linien, " + c.history + " Nachträge. ";
    if (op === "delete") {
      if (!c.can_delete) fail(context, "series_in_use");
      return result("Leere Serie endgültig löschen. " + total + "Links verfallen. Keine Wiederherstellung.");
    }
    if (op === "archive" && !c.can_archive && !c.can_restore) fail(context, c.active_editions ? "series_active" : "series_empty");
    return result((op === "archive" ? "Serie archivieren. Neue Ausgaben sind gesperrt. " : "Serie aus dem Archiv zurückholen. ") + total + "Linkrechte bleiben bestehen.", true);
  }
  if (action === edition || action === competitions) {
    const state = check(await get(path), target);
    if (action === competitions && !rows(state.competitions).some(c => c.id === input.competition_id && c.key === "main")) fail(context, "not_found");
    if (action === edition && Array.isArray(state.editable_fields)) {
      for (const [field, value] of Object.entries(row(input.changes))) {
        const part = field === "settings" || field === "registration";
        const changes = part ? row(value) : { [field]: value };
        const before = part ? row(state[field]) : state;
        for (const [key, next] of Object.entries(changes)) {
          if (before[key] === next || (key.endsWith("_at") && next && Date.parse(String(before[key])) === Date.parse(String(next)))) continue;
          if (!state.editable_fields.includes(part ? field + "." + key : key)
              || (key === "venue" && next !== null && (state.anonymized_at || ["finished", "cancelled"].includes(String(state.status))))) {
            fail(context, "tournament_fields_locked");
          }
        }
      }
    }
    return result(editText(input, state, context));
  }
  if (op === "guest_change") {
    const state = check(await get(path + "/guest-cases"));
    const position = rows(state.items).findIndex(item => item.guest_ref === input.guest_ref);
    if (position < 0) fail(context, "not_found");
    const effect = input.erase ? "Personendaten endgültig löschen, aktive Anmeldung vor Start abmelden"
      : input.withdraw ? "Gast abmelden, je nach Rolle auch das Paar" : input.display_name ? "Namen in allen Zuordnungen berichtigen"
      : (input.blocked ?? input.objected) ? "Namensanzeige sperren" : "Eine Namenssperre aufheben, übrige Sperren bleiben";
    return result("Geschützter Gastvorgang " + (position + 1) + ". " + effect + ". Betrifft auch die Paaranzeige." +
      (input.withdraw || input.erase ? " Links und Tipps können verfallen." : ""));
  }

  const state = check(await get(path + "/registrations"));
  if (op === "configure") {
    if (input.closes_at && state.starts_at && Date.parse(String(input.closes_at)) >= Date.parse(String(state.starts_at))) {
      fail(context, "registration_invalid (t2_reason: closes_at)");
    }
    const previous = row(state.settings);
    const delta: Row = {};
    for (const key of Object.keys(configuration)) {
      if (!(key in input)) continue;
      const next = input[key]!;
      const unchanged = key === "open" && previous.entry_mode
        ? previous.entry_mode === (next ? "open" : "closed")
        : previous[key] === next || (key === "closes_at" && next && Date.parse(String(previous[key])) === Date.parse(String(next)));
      if (!unchanged) delta[key] = next;
    }
    if (!Object.keys(delta).length) fail(context, "registration_invalid (t2_reason: changes)");
    return { ...result(configurationText(delta)), configurationDelta: delta };
  }
  if (action === registration) {
    if (!Array.isArray(state.pair_competition_ids) || !state.pair_competition_ids.length
        || input.competition_id && !state.pair_competition_ids.includes(input.competition_id)) fail(context, "entry_kind_not_allowed");
    if (state.status !== "open" && state.status !== "draft") fail(context, "tournament_status_invalid");
  }
  const solos = rows(state.solos);
  const starts = rows(state.entries);
  const selected = starts.find(e => e.id === input.entry_id);
  if (input.entry_id && !selected) fail(context, "not_found");
  const start = "Start " + (number(selected?.start_no) ?? (starts.indexOf(selected!) + 1));
  if (action === entries) {
    if (op === "add") {
      const list = rows(input.entries);
      if (!versioned && list.some(e => !e.kind)) {
        const head = check(await get(path), target);
        for (const e of list.filter(e => !e.kind)) {
          const competition = rows(head.competitions).find(c => e.competition_id ? c.id === e.competition_id : c.key === "main");
          if (!competition || competition.entry_kind === "pair") {
            if (active) fail(context, "management_version_required");
            if (!Array.isArray(e.members) || ![0, 2].includes(e.members.length) || rows(e.members).some(m => m.user_id)) fail(context, "entry_invalid");
          }
        }
      }
      if (!versioned && active && list.some(e => e.kind === "pair")) fail(context, "management_version_required");
      const people = list.reduce((n, e) => n + rows(e.members).length, 0);
      const empty = list.filter(e => !rows(e.members).length).length;
      const groups = new Set(list.map(e => e.competition_id ? reference(e.competition_id) : "Hauptwettbewerb"));
      return result(Array.from(groups).join(", ") + " – " + list.length + (versioned ? " Paare" : " Starts") + " mit " + people + " Personen eintragen. " +
        (empty ? empty + " reine Startnamen ohne aufteilbare Personen. " : "") + "Anzeige gemäß Freigabe.");
    }
    if (active && selected?.kind === "pair" && !versioned) fail(context, "management_version_required");
    if (input.expected_status && selected?.status !== input.expected_status) fail(context, "pair_change_required");
    if (op === "withdraw") return result(start + " vollständig abmelden (" + rows(selected?.members).length + " Personen). Links und Tipps verfallen. Wartende können nachrücken.");
    if (op === "reinstate") return result(start + " wieder aufnehmen. Anzeige gemäß Freigabe.");
    const c = row(input.changes);
    return result(start + " ändern. " + [c.name && "Startname", c.start_no && "Nummer " + c.start_no,
      c.members && rows(c.members).length + " Personen", "hidden_by_manager" in c && (c.hidden_by_manager ? "Namen verbergen" : "Leitungssperre aufheben")].filter(Boolean).join(", ") + ". Andere Sperren bleiben.");
  }
  if (op === "add_solo") return result((input.competition_id ? "Wettbewerb " + reference(input.competition_id) : "Hauptwettbewerb")
    + " – eine Person ohne Konto einzeln aufnehmen. Kein Paarstart, gegebenenfalls Warteliste.", true);
  const soloPosition = (id: JsonValue, removing = false) => {
    const index = solos.findIndex(s => s.id === id);
    const s = solos[index];
    if (!s) fail(context, "not_found");
    if (removing ? !["open", "waitlist"].includes(String(s.status)) : s.status !== "open" || !["account", "guest"].includes(String(s.person_kind))) fail(context, "solo_not_open");
    return index + 1;
  };
  if (op === "remove_solo") return result("Einzelanmeldung an Position " + soloPosition(input.solo_id!, true) + " entfernen. Wartende können nachrücken.");
  if (op === "split_pair") {
    if (selected?.can_split !== true) fail(context, "pair_not_splittable");
    return result(start + " lösen. Zwei offene Einzelanmeldungen entstehen. Start, Tipps und Partnerlinks entfallen.");
  }
  if (op === "complete_pair") {
    if (selected?.can_complete !== true) fail(context, "pair_not_waiting");
    const id = row(input.partner).solo_id;
    const source = solos.find(s => s.id === id);
    if (source?.competition_id && selected.competition_id && source.competition_id !== selected.competition_id) {
      fail(context, "pairings_invalid (t2_reason: competition)");
    }
    return result(start + " mit " + (id ? "Einzelanmeldung an Position " + soloPosition(id) : "einem Gast ohne Konto") + " ergänzen. Paar bestätigt, bisherige Partnerlinks verfallen.");
  }
  if (!Array.isArray(state.solos)) fail(context, "management_disabled");
  if (Array.isArray(input.pairs)) {
    const selected = input.pairs.map(pair => {
      const positions = (pair as string[]).map(id => soloPosition(id));
      const [a, b] = positions.map(n => solos[n - 1]?.competition_id);
      if (a && b && a !== b) fail(context, "pairings_invalid (t2_reason: competition)");
      return positions.join("+");
    });
    return result(selected.length + " Paare von Hand bilden aus den Einzelpositionen " + selected.join(", ") + ". Neue Starts gemäß Freigabe sichtbar.");
  }
  const eligible = solos.filter(s => s.status === "open" && ["account", "guest"].includes(String(s.person_kind)));
  return result("Unter " + eligible.length + " offenen Einzelanmeldungen je Wettbewerb Paare auslosen" +
    (input.seed !== undefined ? " mit Loszahl " + input.seed : "") + ". Ungerade Reste bleiben offen. Neue Starts gemäß Freigabe sichtbar.");
}
