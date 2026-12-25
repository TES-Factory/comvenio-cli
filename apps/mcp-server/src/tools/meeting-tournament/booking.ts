// The place bookings of the three deletions of the old tournament area (contract turnier-platzbuchung v1 and v1.1,
// § 3, § 4, § 6): what the caller may say, what the preview says, and why nothing was deleted.

/** The actions that take `booking`. */
export const BOOKING_ACTIONS: ReadonlySet<string> = new Set([
  "cai.tournament.11.delete", "cai.tournament.21.matches_clear", "cai.tournament.30.match_delete",
]);
export const BOOKING_CHOICES = ["cancel", "keep"] as const;

/** What happens to the bookings, for the preview. Without a choice the service cancels. */
export const bookingEffect = (choice: unknown): string => choice === "keep"
  ? "Platzbuchungen: Alle bleiben im Kalender, auch die vom Turnier angelegten."
  : "Platzbuchungen: Vom Turnier angelegte künftige werden samt Zusatzbuchungen storniert, übrige bleiben im Kalender.";

const KEEP = "Soll die Buchung im Kalender bleiben, sende booking: keep mit; dann wird keine Buchung storniert.";
const NOTHING = "Es wurde nichts gelöscht.";
const already = (count: number): string => count === 0 ? ""
  : count === 1 ? "1 Buchung wurde schon storniert und ist vom Spiel gelöst."
  : `${count} Buchungen wurden schon storniert und sind von ihren Spielen gelöst.`;

/**
 * The sentence of a refusal as packages/comvenio-client writes it ("code (match_number: 3, bookings_cancelled: 1)");
 * null for any other. It is built from the code and the two numbers alone, never from a text of a service.
 */
export function bookingRefusal(actionId: string | undefined, detail: string): string | null {
  if (actionId === undefined || !BOOKING_ACTIONS.has(actionId)) return null;
  const match = /^(booking_not_allowed|booking_not_cancelled|booking_changed|tournament_finished)(?: \((?:match_number: ([0-9]{1,9}))?(?:, )?(?:bookings_cancelled: ([0-9]{1,9}))?\))?$/u.exec(detail);
  if (!match) return null;
  const [, code, number, count] = match;
  const done = already(Number(count ?? 0));
  const booking = `Die Platzbuchung ${number === undefined ? "eines Spiels" : `von Spiel ${number}`}`;
  const parts = code === "tournament_finished"
    ? ["Das Turnier ist beendet. Sein Spielplan mit den Ergebnissen lässt sich nicht mehr leeren.", NOTHING]
    : code === "booking_changed"
    ? [`${number === undefined ? "Ein Spiel" : `Spiel ${number}`} wurde inzwischen neu gebucht.`, done, NOTHING, "Hole eine neue Vorschau und bestätige noch einmal."]
    : code === "booking_not_allowed"
    ? [`${booking} kann nur stornieren, wer sie angelegt hat oder Buchungen bestätigen darf.`, done, NOTHING, KEEP]
    : [`${booking} ließ sich nicht stornieren.`, done, NOTHING, KEEP];
  return parts.filter(Boolean).join(" ");
}
