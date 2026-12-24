import { z } from "zod";

// How two devices write at one game without losing a result (contract turnier-hub-oberflaeche v2 § 3.9): the caller may
// name its order, the version it read and the writer it was. All of it is optional; without it a write works as before.

const uuid = z.string().uuid();
const count = z.number().int().min(0).max(1_000_000_000);

/** Any sport: the same `client_op_id` twice is one result; another version than `expect_version` is refused. */
export const resultGuard = { client_op_id: uuid.optional(), expect_version: count.optional() };
/** A Watten game also has a writer, who changes with claim and release. */
export const writerGuard = { ...resultGuard, writer_gen: count.optional() };
export const RESULT_GUARD = Object.keys(resultGuard), WRITER_GUARD = Object.keys(writerGuard);

/** At a table the guards belong to one game: without its id they could meet the game of the next round. */
export const tableGuard = { ...writerGuard, game_id: uuid.optional() };
export const TABLE_GUARD = Object.keys(tableGuard);
export const namesGame = (v: Record<string, unknown>) => v.game_id !== undefined || WRITER_GUARD.every((key) => v[key] === undefined);
export const namesGameIssue = { path: ["game_id"], message: "Zu client_op_id, expect_version und writer_gen gehört game_id." };

/** One booking on the scoresheet, and the undone one: a correction that names the entry it takes back. */
export const bookingGuard = {
  client_entry_id: uuid.optional(), after_seq: count.optional(), writer_gen: count.optional(), undoes_seq: z.number().int().min(1).max(10_000).optional(),
};
export const BOOKING_GUARD = Object.keys(bookingGuard);
export const undoesByCorrection = (v: Record<string, unknown>) => v.undoes_seq === undefined || v.kind === "correction";
export const undoesIssue = { path: ["undoes_seq"], message: "undoes_seq gehört zu kind: correction." };
