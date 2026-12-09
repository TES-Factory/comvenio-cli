/**
 * Typed files of the club storage (event-seite-geruest v4 § 5, content-service presign-upload
 * ALLOWED_CONTENT_TYPES): the content type the file gets, the connector type it is uploaded as,
 * and the limit (content-service vereinsablage GRENZEN; the card template as the event-service
 * takes it, 64 KiB). Images, videos and posters keep their own types and need no `typ`; fonts go
 * through cai.club.15.font_upload (the club storage takes them only under its font folder).
 */
export const TYPED_UPLOAD_KINDS = ["thema", "kartenvorlage", "untertitel"] as const;
export type TypedUploadKind = (typeof TYPED_UPLOAD_KINDS)[number];
export const TYPED_UPLOADS: Readonly<Record<TypedUploadKind, { content_type: string; carrier: "application/json" | "text/plain"; max_bytes: number }>> = {
  thema: { content_type: "application/vnd.comvenio.thema+json", carrier: "application/json", max_bytes: 256 * 1024 },
  kartenvorlage: { content_type: "application/vnd.comvenio.kartenvorlage+json", carrier: "application/json", max_bytes: 64 * 1024 },
  untertitel: { content_type: "text/vtt", carrier: "text/plain", max_bytes: 512 * 1024 },
};
/** The content check of the club storage (content-service pruefe_json, pruefe_untertitel): null or the reason. */
export function typedUploadContentError(kind: TypedUploadKind, bytes: Uint8Array): string | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return kind === "untertitel" ? "untertitel_format" : "inhalt_format";
  }
  if (kind === "untertitel") {
    const first = text.replace(/^\uFEFF/u, "").split("\n", 1)[0]!.replace(/\r$/u, "");
    return first === "WEBVTT" || first.startsWith("WEBVTT ") || first.startsWith("WEBVTT\t") ? null : "untertitel_format";
  }
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? null : "inhalt_format";
  } catch {
    return "inhalt_format";
  }
}
