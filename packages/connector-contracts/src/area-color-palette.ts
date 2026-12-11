// The fixed, contrast-checked palette of an area's identifying colour (contract area-color-palette
// v1 § 1, accepted 2026-12-11, DEV only). The list is the fixture of the event-service
// (tests/fixtures/area_color_palette_v1.json): its byte copy with checksum lies in
// apps/mcp-server/tests/fixtures and the contract test compares it with this constant. A new
// palette is a new version of the contract.

/** § 3: version, key and hex in the order of § 1. */
export const AREA_COLOR_PALETTE = Object.freeze({
  fassung: 1,
  farben: Object.freeze([
    { schluessel: "rot", hex: "#d0312d" },
    { schluessel: "orange", hex: "#c4600a" },
    { schluessel: "senf", hex: "#9a7b00" },
    { schluessel: "oliv", hex: "#6b8e23" },
    { schluessel: "gruen", hex: "#2e8b47" },
    { schluessel: "petrol", hex: "#00807a" },
    { schluessel: "tuerkis", hex: "#1288a8" },
    { schluessel: "blau", hex: "#2f6fb3" },
    { schluessel: "indigo", hex: "#5b5bd6" },
    { schluessel: "violett", hex: "#9b4fc0" },
    { schluessel: "magenta", hex: "#c2387a" },
    { schluessel: "braun", hex: "#9c6b3c" },
    { schluessel: "grau", hex: "#6b7280" },
  ].map((entry) => Object.freeze(entry))),
} as const);

const PALETTE_HEX: ReadonlySet<string> = new Set(AREA_COLOR_PALETTE.farben.map((entry) => entry.hex));

/** § 2 Nr. 2: a palette value after conversion to lower case (the CLI takes upper and lower case, § 5). */
export function isAreaPaletteColor(value: string): boolean {
  return PALETTE_HEX.has(value.toLowerCase());
}

/** The allowed values as one line: "#d0312d (rot), #c4600a (orange), …". */
export const AREA_COLOR_ALLOWED = AREA_COLOR_PALETTE.farben.map((entry) => `${entry.hex} (${entry.schluessel})`).join(", ");
