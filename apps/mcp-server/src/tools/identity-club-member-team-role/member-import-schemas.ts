import { z } from "zod";

import type { K7ActionSchemaContract, MemberImportActionId } from "./types.ts";

// The member list as rows (contract member-import v1.1). The caller reads the file; no file reaches the connector.

const uuid = z.string().uuid();
/** A day of the calendar from the year 1 on; an empty cell of the list says nothing. */
const day = z.string().regex(/^(?:(?!0000)\d{4}-\d{2}-\d{2})?$/u, "Ein Datum im Format JJJJ-MM-TT angeben.").refine((value) => {
  if (value === "") return true;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}, "Das Datum gibt es nicht.");
const cell = (max: number) => z.string().trim().max(max).nullable().optional();
const count = z.number().int().nonnegative();

/** One call stays far below the time limit of the service; a longer list goes in parts. */
export const IMPORT_ROWS_MAX = 100;

const row = z.object({
  row_index: z.number().int().min(0).max(1_000_000).describe("Zeilennummer in der Liste, je Zeile eine eigene; die Antwort nennt sie wieder."),
  first_name: cell(160),
  last_name: cell(160),
  email: cell(320),
  birthdate: day.nullable().optional(),
  joined_at: day.nullable().optional().describe("Eintritt"),
  left_at: day.nullable().optional().describe("Austritt; beendet die laufende Mitgliedschaft."),
  address: cell(500),
  postal_code: cell(32),
  city: cell(120),
  state: cell(120),
  country: cell(120),
  phone_number: cell(80),
  membership_status_name: cell(160).describe("Name eines Mitgliedsstatus des Vereins; gilt nur für neue Mitglieder."),
  department_names: z.array(z.string().trim().min(1).max(160)).max(30).optional().describe("Namen der Abteilungen, wie sie im Verein heißen."),
  merge_member_id: uuid.nullable().optional().describe("Die Zeile gehört zu diesem vorhandenen Mitglied; ihre Angaben überschreiben seine."),
  force_new: z.boolean().optional().describe("Trotz gleichen Namens eine neue Person; nur nach Rückfrage setzen."),
  person: z.string().trim().min(1).max(80).nullable().optional()
    .describe("Zeilen mit demselben Wert sprechen von derselben Person, mit verschiedenen von verschiedenen; ohne ihn entscheiden Name und Geburtsdatum."),
}).strict().refine((value) => !(value.force_new && value.merge_member_id), "Entweder merge_member_id oder force_new angeben.");

const input = z.object({
  club_id: uuid,
  rows: z.array(row).min(1).max(IMPORT_ROWS_MAX)
    .refine((rows) => new Set(rows.map((one) => one.row_index)).size === rows.length, "Jede Zeile braucht eine eigene row_index."),
}).strict();

const reported = {
  row_index: z.number().int(),
  person_row: z.number().int(),
  member_id: z.string().nullable(),
  changes: z.array(z.string()),
  departments_added: count,
  reason: z.string().nullable(),
  notice: z.string().nullable(),
};

export const MEMBER_IMPORT_ACTION_SCHEMAS: Readonly<Record<MemberImportActionId, K7ActionSchemaContract>> = Object.freeze({
  "cai.member.06.import": {
    input,
    output: z.object({
      total_rows: count,
      members_added: count,
      imported: count,
      assigned: count,
      duplicates: count,
      refused: count,
      rows: z.array(z.object({ ...reported, result: z.enum(["imported", "assigned", "duplicate", "refused"]), possible_member_ids: z.array(z.string()) }).strip()),
    }).strip(),
  },
  "cai.member.77.import_check": {
    input,
    output: z.object({
      total_rows: count,
      new_members: count,
      new: count,
      assigned: count,
      duplicates: count,
      refused: count,
      rows: z.array(z.object({
        ...reported,
        result: z.enum(["new", "assigned", "duplicate", "refused"]),
        possible_members: z.array(z.object({
          member_id: uuid,
          first_name: z.string().nullable(),
          last_name: z.string().nullable(),
          birthdate: z.string().nullable(),
          email: z.string().nullable(),
          matched_by: z.string().nullable(),
        }).strip()),
      }).strip()),
      next_step: z.string(),
    }).strip(),
  },
});
