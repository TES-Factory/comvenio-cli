import { ASYNC_JOB_HANDLE_SCHEMA } from "@comvenio/connector-contracts";
import { z } from "zod";

import {
  publicActivationPreview,
  publicAutomation,
  publicAutomationRun,
  publicCalendarSubscription,
  publicClarification,
  publicDuplicatePlan,
  publicSyncRun,
  publicWeeklyPreviewEntry,
  publicWeeklyPreviewRun,
  publicWeeklyPreviewSnapshot,
} from "../../run-reports.ts";
import { ageKey } from "../meeting-tournament/clubs.ts";
import {
  FLEX_TEMPLATE_CONFIG_FIELDS,
  MAX_CUSTOM_CSS_BYTES,
  LEGACY_READ_FIELDS,
  MAX_STYLES,
  customCssWithinLimit,
  publicHeader,
  styleEntry,
} from "./design-flex.ts";
import type { K7ActionId, K7ActionSchemaContract } from "./types.ts";

const uuid = z.string().uuid();
const nonEmpty = z.string().trim().min(1).max(500);
const shortText = z.string().trim().min(1).max(160);
const optionalText = z.string().trim().max(2_000).nullable().optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const color = z.string().regex(/^#[0-9a-f]{6}$/iu);
const emailOrEmpty = z.union([z.string().email().max(320), z.literal("")]);
const urlOrEmpty = z.union([z.string().url().max(2_048), z.literal("")]);

const clubContext = z.object({ club_id: uuid }).strict();
// Header of the own public profile (task a9cc471d): colour null = colour of the person's club.
const profileDesign = z.object({ farbe: color.nullable(), muster: z.enum(["streifen", "punkte", "keins"]) }).strict();
const profileShowOutput = z.object({
  user_id: uuid,
  design: profileDesign.nullable(),
  header_image: z.object({ url: z.string().url().max(4_096), expires_in: z.number().int().nonnegative() }).strip().nullable(),
}).strict();
export const PROFILE_HEADER_MAX_BYTES = 10 * 1024 * 1024;
const profileHeaderUpload = z.object({
  club_id: uuid,
  source_file_id: uuid,
  filename: z.string().trim().min(1).max(255),
  content_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  expected_size: z.number().int().min(1).max(PROFILE_HEADER_MAX_BYTES),
}).strict();
// Feedback to Comvenio (user-service /users/me/feedback → RTS product intake, task 15c9ab96).
// "client" names the agent and CLI version; the CLI fills it, the handler turns it into the context.
const feedbackKind = z.enum(["FEEDBACK", "IMPROVEMENT", "WISHLIST", "ERROR"]);
const feedbackClient = z.object({ agent: z.string().trim().min(1).max(80), version: z.string().trim().max(80).optional() }).strict();
const feedbackCreate = z.object({
  club_id: uuid,
  feedback: z.object({ kind: feedbackKind, subject: z.string().trim().min(1).max(200).optional(), message: z.string().trim().min(1).max(10_000) }).strict(),
  client: feedbackClient.optional(),
}).strict();
const feedbackOutput = z.object({
  id: uuid,
  kind: z.string().max(40),
  subject: z.string().max(200).nullable().optional(),
  message: z.string().max(20_000),
  context: z.string().max(500).nullable().optional(),
  status: z.string().max(40),
  reply: z.string().max(20_000).nullable().optional(),
  replied_at: z.string().max(64).nullable().optional(),
  created_at: z.string().max(64),
}).strip();
// Chronicle backfill (user-service POST /chronicle/admin/backfill): counts only, no personal data.
const chronicleBackfillOutput = z.object({
  status: z.string().max(40),
  members: z.number().int().nonnegative(),
  created: z.number().int().nonnegative(),
  // corrected entries of an earlier run (user-service #45); older services do not send it
  updated: z.number().int().nonnegative().optional(),
  failed: z.number().int().nonnegative(),
  users: z.number().int().nonnegative(),
}).strip();
// Club friendships (club-service ClubFriendshipRead; contract club-friendships-cli v1 § 1, codex
// finding 1): clubs and status only. The ids of the persons who asked or answered never leave the
// connector; the request text only for those who manage the requests (manage_communities).
const friendshipItem = z.object({
  id: uuid, club_id: uuid, friend_club_id: uuid, status: z.enum(["PENDING", "ACCEPTED", "DECLINED"]),
  responded_at: z.string().max(64).nullable().optional(), created_at: z.string().max(64),
}).strip();
const friendshipOutput = friendshipItem.extend({ message: z.string().max(5_000).nullable().optional() }).strip();
// Org chart positions (club-service ClubPositionRead; contract cli-organigramm-messenger v1 § 1).
// Who created or changed a position stays in the service; the holders come from the members.
const positionFields = {
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2_000).nullable().optional(),
  group_id: uuid.nullable().optional(),
  department_id: uuid.nullable().optional(),
  max_count: z.number().int().min(1).max(1_000).nullable().optional(),
  order_index: z.number().int().min(0).max(10_000).optional(),
};
const positionOutput = z.object({
  id: uuid, club_id: uuid, name: z.string().max(300), description: z.string().max(4_000).nullable().optional(),
  group_id: uuid.nullable().optional(), department_id: uuid.nullable().optional(), max_count: z.number().int().nullable().optional(),
  order_index: z.number().int(), is_default: z.boolean(), version: z.number().int(),
  created_at: z.string().max(64), updated_at: z.string().max(64).nullable().optional(),
}).strip();
// Club messenger (message-service ChannelRead, MessageRead; contract cli-organigramm-messenger v1 § 2).
// No person ids leave the connector: a message says only whether it is the caller's own.
const channelOutput = z.object({
  id: uuid, club_id: uuid.nullable().optional(), department_id: uuid.nullable().optional(),
  context_type: z.string().max(50), context_id: uuid.nullable().optional(), name: z.string().max(300),
  description: z.string().max(4_000).nullable().optional(), channel_type: z.enum(["group", "announcement"]),
  status: z.enum(["active", "archived", "readonly"]), visibility: z.enum(["public", "member", "department", "private"]),
  last_message_at: z.string().max(64).nullable().optional(), message_count: z.number().int(), created_at: z.string().max(64),
}).strip();
const messageOutput = z.object({
  id: uuid, channel_id: uuid, content: z.string().max(10_000), message_type: z.enum(["text", "system", "file", "announcement", "voice"]),
  own: z.boolean(), reply_to_message_id: uuid.nullable().optional(), thread_root_id: uuid.nullable().optional(),
  thread_reply_count: z.number().int(), is_edited: z.boolean(), is_pinned: z.boolean(), blocked_sender: z.boolean(),
  created_at: z.string().max(64), deleted_at: z.string().max(64).nullable().optional(),
}).strip();
// Test personas (auth-service /dev/personas, DEV only). Contract dev-personas-kennwort v1 § 6.2:
// the CLI creates the grant secret itself and sends only its SHA-256 (hex); no answer of the
// connector carries a secret.
const personaSecretHash = z.string().regex(/^[a-f0-9]{64}$/u);
// § 3.2: the only hash form the user-service accepts (bcrypt 2b, cost 12, canonical padding bits).
export const PERSONA_PASSWORD_HASH = /^\$2b\$12\$[./A-Za-z0-9]{21}[.Oeu][./A-Za-z0-9]{30}[.CGKOSWaeimquy26]$/u;
// dev-personas-kennwort v2 § B.1: a calendar day YYYY-MM-DD; range and existence are the service's.
export const PERSONA_BIRTHDATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;
const personaItem = z.object({
  user_id: uuid, name: z.string().max(130), email: z.string().max(200), grant_id: uuid.nullable().optional(), expires_at: z.string().max(64).nullable().optional(),
  founded_club_id: uuid.nullable().optional(),
}).strip();
const personaCreated = personaItem.extend({
  club_id: uuid, member_id: z.string().max(64).nullable().optional(),
  client_id: z.string().regex(/^cvg_client_[a-f0-9]{24}$/u),
}).strip();
// A persona with its own test club (contract dev-personas-own-club v1): the grant lives in that club.
const personaFoundedClub = personaCreated.extend({
  founded_club: z.object({ id: uuid, name: z.string().max(120), slug: z.string().max(80) }).strip(),
}).strip();
const personaClubContext = z.object({ club_id: uuid, founded_club_id: uuid.optional() }).strict();
// Contract persona-grant-reissue v1 § 2.3: no secret and no hash in the answer.
const personaReissued = z.object({
  user_id: uuid, club_id: uuid, email: z.string().max(200), grant_id: uuid,
  client_id: z.string().regex(/^cvg_client_[a-f0-9]{24}$/u), expires_at: z.string().max(64),
  revoked_grant_ids: z.array(uuid).max(50), founded_club_id: uuid.nullable(), replayed: z.boolean(),
}).strip();
const entityContext = (field: string) => z.object({ club_id: uuid, [field]: uuid }).strict();
// Follow requests (contract folgeanfragen v1). The other person is reduced to id and name:
// avatar and anything else the service may add later stay out of the answer.
const followState = z.enum(["pending", "accepted"]);
const followOutput = z.object({
  id: uuid,
  follower_id: uuid,
  following_id: uuid,
  status: followState,
  created_at: z.string().max(64).nullable().optional(),
}).strip();
const followPerson = z.object({ id: uuid, first_name: z.string().max(120), last_name: z.string().max(120) }).strip();
const followRequestOutput = followOutput.extend({ user: followPerson.nullable().optional() }).strip();
const followStatusOutput = z.object({
  user_id: uuid,
  is_following: z.boolean(),
  follow_status: z.enum(["none", "pending", "accepted"]),
  follower_count: z.number().int().nonnegative(),
  following_count: z.number().int().nonnegative(),
}).strip();
const followPage = { limit: z.number().int().min(1).max(200).optional(), offset: z.number().int().min(0).max(100_000).optional() };
const followListInput = z.object({ club_id: uuid, ...followPage }).strict();
const followUserListInput = z.object({ club_id: uuid, user_id: uuid, ...followPage }).strict();
// Own inbox (notify-service NotificationRead); club_id is null for entries without a club.
// data is typed (no open output, BUG da6abb50): the payload fields of the follow topics
// (contract notify-ohne-verein v1 §3) and a deeplink when the payload carries one.
const notificationData = z.object({
  follower_id: uuid.optional(),
  follower_name: z.string().max(200).optional(),
  followed_user_id: uuid.optional(),
  followed_name: z.string().max(200).optional(),
  deeplink: z.string().max(2_048).optional(),
}).strip();
const notificationOutput = z.object({
  id: uuid,
  kind: z.string().max(64),
  title: z.string().max(500).nullable().optional(),
  body: z.string().max(10_000).nullable().optional(),
  data: notificationData.nullable().optional(),
  club_id: uuid.nullable().optional(),
  context_id: uuid.nullable().optional(),
  is_unread: z.boolean(),
  created_at: z.string().max(64),
  read_at: z.string().max(64).nullable().optional(),
}).strip();
const notificationInboxInput = z.object({
  club_id: uuid,
  unread_only: z.boolean().optional(),
  limit: z.number().int().min(1).max(200).optional(),
}).strict();
const deleted = z.object({ deleted: z.literal(true), id: uuid }).strict();
// Forum (message-service): GET /forum/boards?flat=true and GET /forum/threads.
const forumText = (max: number) => z.string().max(max);
const forumBoardOutput = z.object({
  id: uuid,
  parent_id: uuid.nullable().optional(),
  department_id: uuid.nullable().optional(),
  name: forumText(200),
  description: forumText(4_000).nullable().optional(),
  visibility: z.enum(["public", "members", "private"]),
  is_locked: z.boolean(),
  thread_count: z.number().int(),
  last_thread_at: z.string().max(64).nullable().optional(),
  linked_context_type: forumText(50).nullable().optional(),
}).strip();
const forumThreadOutput = z.object({
  id: uuid,
  board_id: uuid,
  channel_id: uuid.nullable().optional(),
  title: forumText(500),
  visibility: z.enum(["public", "members", "private"]),
  status: z.enum(["open", "closed", "pinned", "archived"]),
  is_locked: z.boolean(),
  linked_context_type: forumText(50).nullable().optional(),
  linked_context_id: uuid.nullable().optional(),
  transferred_from_channel_id: uuid.nullable().optional(),
  transferred_from_context_type: forumText(50).nullable().optional(),
  reply_count: z.number().int(),
  last_reply_at: z.string().max(64).nullable().optional(),
  created_at: z.string().max(64),
}).strip();

const clubProfileFields = {
  name: shortText.optional(),
  description: optionalText,
  address: optionalText,
  city: optionalText,
  postal_code: z.string().trim().max(32).nullable().optional(),
  country: z.string().trim().max(80).nullable().optional(),
  state: z.string().trim().max(80).nullable().optional(),
  phone_number: z.string().trim().max(80).nullable().optional(),
  subdomain: z.string().trim().max(63).optional(),
  slug: z.string().trim().max(63).optional(),
  email_address: emailOrEmpty.nullable().optional(),
  website_url: urlOrEmpty.nullable().optional(),
  logo_url: urlOrEmpty.nullable().optional(),
  color_theme_1: color.nullable().optional(),
  color_theme_2: color.nullable().optional(),
  color_theme_3: color.nullable().optional(),
  founded_date: date.nullable().optional(),
  facebook_url: urlOrEmpty.nullable().optional(),
  instagram_url: urlOrEmpty.nullable().optional(),
  twitter_url: urlOrEmpty.nullable().optional(),
  linkedin_url: urlOrEmpty.nullable().optional(),
  youtube_url: urlOrEmpty.nullable().optional(),
  tiktok_url: urlOrEmpty.nullable().optional(),
  default_language: z.string().trim().min(2).max(16).nullable().optional(),
  default_timezone: z.string().trim().min(1).max(80).nullable().optional(),
} as const;

const clubProfilePatch = z.object(clubProfileFields).strict()
  .refine((value) => Object.keys(value).length > 0, "Mindestens ein Profilfeld ist erforderlich.");
// The answer as the club-service sends it (ClubRead): every profile field may be null, and a stored
// value is not checked again against the input rules (a club founded without a Comvenio address
// has no subdomain and maybe no slug; the web app may have stored longer texts or other forms).
// The same names as the input, so only these fields pass; the rest of ClubRead (tax number,
// account ids, plan, settings) stays stripped. Before 2026-12-11 the input rules were reused here:
// a club without subdomain failed the answer check after a successful write, and cai.club.02
// confirm reported OUTCOME_UNKNOWN although the change was saved (simulation on DEV).
const clubOutput = z.object({
  id: uuid,
  ...Object.fromEntries(Object.keys(clubProfileFields).map((name) => [name, z.string().nullable().optional()])),
}).strip();

// Font roles of the design contract (homepage-generator 18): generic families
// for source "system", the families of the five font pairs for "plattform",
// anything else is a club font file referenced by font_id ("verein").
export const SYSTEM_FONT_FAMILIES = ["serif", "sans-serif", "system-ui"] as const;
export const PLATFORM_FONT_FAMILIES = [
  "Merriweather", "Lato", "Oswald", "Open Sans", "Nunito", "Montserrat", "Source Sans 3",
] as const;
const fontRole = z.object({
  family: z.string().trim().min(1).max(64),
  source: z.enum(["system", "plattform", "verein"]),
  font_id: uuid.optional(),
  weight: z.number().int().min(100).max(900).multipleOf(100).optional(),
}).strict().superRefine((role, ctx) => {
  if (role.source === "system" && !(SYSTEM_FONT_FAMILIES as readonly string[]).includes(role.family)) {
    ctx.addIssue({ code: "custom", path: ["family"], message: `source system erlaubt nur ${SYSTEM_FONT_FAMILIES.join(", ")}` });
  }
  if (role.source === "plattform" && !(PLATFORM_FONT_FAMILIES as readonly string[]).includes(role.family)) {
    ctx.addIssue({ code: "custom", path: ["family"], message: `source plattform erlaubt nur ${PLATFORM_FONT_FAMILIES.join(", ")}` });
  }
  if (role.source === "verein") {
    if (!role.font_id) ctx.addIssue({ code: "custom", path: ["font_id"], message: "source verein braucht font_id aus dem Upload" });
    if ((PLATFORM_FONT_FAMILIES as readonly string[]).includes(role.family)) {
      ctx.addIssue({ code: "custom", path: ["source"], message: `${role.family} ist eine Plattform-Schrift — source plattform verwenden` });
    }
  } else if (role.font_id) {
    ctx.addIssue({ code: "custom", path: ["font_id"], message: "font_id nur bei source verein" });
  }
});
// The club font register (design_settings.fonts); the club-service checks
// every tokens.type font_id against it on write.
// The files of a family with their cut (event-seite-geruest v4 § 5, E10), as the club-service keeps
// them; read and written back unchanged, so a round trip through 03 and 05 loses no cut
// (homepage-geruest-modus v2.3 § 4.2).
const fontWeight = z.number().int().min(100).max(900).multipleOf(100);
// Release of club data for Comvenio Studio (contract club-data-read v1 § 4.2, § 4.4, § 5): sources of
// the register v1 in its order; the club-service refuses a source it does not offer (source_unknown).
export const STUDIO_SHARE_SOURCES = [
  "club_profile", "events", "event", "program", "areas", "festival_head",
  "travel", "faq", "sponsors", "menu", "news",
] as const;
const studioSpaceId = z.string().regex(/^[a-z0-9][a-z0-9-]{2,63}$/u);
const studioShareSet = z.object({
  club_id: uuid,
  studio_space_id: studioSpaceId,
  sources: z.array(z.enum(STUDIO_SHARE_SOURCES)).min(1).max(STUDIO_SHARE_SOURCES.length)
    .refine((list) => new Set(list).size === list.length, "sources nennt jede Quelle höchstens einmal."),
  note: z.string().trim().min(1).max(200).optional(),
}).strict();
const studioInstant = z.string().max(64);
const studioShareOutput = z.object({
  id: uuid,
  club_id: uuid,
  recipient: z.string().max(40),
  studio_space_id: z.string().max(64),
  sources: z.array(z.string().max(40)).max(STUDIO_SHARE_SOURCES.length),
  register_version: z.string().max(20),
  replaces_share_id: uuid.nullable().optional(),
  granted_by: uuid,
  granted_at: studioInstant,
  revoked_by: uuid.nullable().optional(),
  revoked_at: studioInstant.nullable().optional(),
  end_reason: z.string().max(40).nullable().optional(),
  note: z.string().max(200).nullable().optional(),
}).strip();
const studioSnapshotProof = z.object({
  snapshot_id: uuid,
  share_id: uuid,
  register_version: z.string().max(20),
  sources: z.array(z.string().max(40)).max(STUDIO_SHARE_SOURCES.length),
  taken_at: studioInstant,
  completed_at: studioInstant,
  studio_ref: z.string().max(200),
  content_sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  files: z.array(z.object({
    file_id: uuid, sha256: z.string().regex(/^[0-9a-f]{64}$/u), size: z.number().int().nonnegative(), content_type: z.string().max(100),
  }).strip()).max(1_000),
}).strip();
const studioShareOverview = z.object({
  active: studioShareOutput.nullable(),
  history: z.array(studioShareOutput).max(100),
  snapshots: z.array(studioSnapshotProof).max(100),
}).strip();
const studioShareRevoked = z.object({ revoked: z.literal(true), share_id: uuid, studio_space_id: z.string().max(64) }).strict();
// Club switch for the sign-in with Comvenio Studio (contract comvenio-sign-in v3 § 4.9, § 6): the text
// of the board (`verein-1`) comes from the club-service; set carries no text of its own, it binds the
// confirmation to the hash the preview named.
const studioSignInPermission = z.object({
  permission_id: uuid,
  club_id: uuid,
  notice_sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  granted_by: uuid,
  granted_at: studioInstant,
  revoked_by: uuid.nullable().optional(),
  revoked_at: studioInstant.nullable().optional(),
}).strip();
const studioSignInOverview = z.object({
  active: studioSignInPermission.nullable(),
  history: z.array(studioSignInPermission).max(20),
  notice: z.object({
    version: z.string().max(20),
    paragraphs: z.array(z.string().max(2_000)).max(10),
    sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  }).strip(),
}).strip();
const studioSignInRevoked = z.object({ revoked: z.literal(true), permission_id: uuid }).strict();
const clubFontFile = z.object({
  id: uuid,
  format: z.enum(["woff2", "ttf"]),
  weight: fontWeight,
  weight_max: fontWeight.optional(),
  style: z.enum(["normal", "italic"]),
  size_bytes: z.number().int().min(0),
}).strict();
const clubFont = z.object({
  id: uuid,
  family: z.string().trim().min(1).max(64),
  format: z.enum(["woff2", "ttf"]),
  lizenz: z.string().trim().min(1).max(200),
  dateien: z.array(clubFontFile).min(1).max(4).optional(),
}).strict();
// Mirrors club-service validate_tokens: palette is role -> hex with free role
// names (surface, ink, accent, nav, on_nav, header, card, button, ...),
// radius is key -> px, type holds the heading/body font roles.
const designTokens = z.object({
  palette: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/u), color).optional(),
  radius: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,15}$/u), z.number().min(0).max(48)).optional(),
  spacing_scale: z.number().min(0.5).max(2).optional(),
  type_scale: z.number().min(0.8).max(1.4).optional(),
  shadow_level: z.number().int().min(0).max(3).optional(),
  type: z.object({ heading: fontRole.optional(), body: fontRole.optional() }).strict().optional(),
}).strict();
const designSettings = z.object({
  homepage_theme: z.enum([
    "modern", "sport", "elegant", "vibrant", "classic", "minimal", "bold",
    "playful", "glass", "neomorphic", "retro", "neon", "nature", "corporate",
  ]).optional(),
  homepage_template: z.enum([
    "elegance", "sport", "community", "minimal", "festlich", "modern", "classic", "flex",
  ]).nullable().optional(),
  primary_color: color.nullable().optional(),
  secondary_color: color.nullable().optional(),
  accent_color: color.nullable().optional(),
  logo_url: urlOrEmpty.nullable().optional(),
  favicon_url: urlOrEmpty.nullable().optional(),
  // Same limit as the club-service: 32 KiB in UTF-8 bytes.
  custom_css: z.string()
    .refine(customCssWithinLimit, `custom_css: höchstens ${MAX_CUSTOM_CSS_BYTES} Bytes (32 KiB)`)
    .nullable().optional(),
  hub_bg_color: color.nullable().optional(),
  header_bg_color: color.nullable().optional(),
  header_font_color: color.nullable().optional(),
  content_bg_color: color.nullable().optional(),
  sidebar_style: z.enum(["slide", "fixed"]).optional(),
  sidebar_color_mode: z.enum(["match", "light", "dark", "custom"]).optional(),
  sidebar_custom_bg: color.nullable().optional(),
  sidebar_font_color: color.nullable().optional(),
  nav_auto_hide: z.boolean().optional(),
  nav_mini_mode: z.boolean().optional(),
  quicklist_mode: z.enum(["visible", "hidden"]).nullable().optional(),
  onepager: z.boolean().optional(),
  custom_template_config: z.object({
    // club-service keeps font_pair free (extension keys stay); the web offers more pairs than these names.
    font_pair: z.string().trim().min(1).max(40).optional(),
    spacing: z.enum(["compact", "normal", "spacious"]).optional(),
    public_header: publicHeader.nullable().optional(),
    // scaffold, landing and the Flex vocabulary (homepage-geruest-modus v1 §6).
    ...FLEX_TEMPLATE_CONFIG_FIELDS,
  }).strict().nullable().optional(),
  tokens: designTokens.nullable().optional(),
  // Any number of club fonts (decision 2026-12-10); ids stay unique.
  fonts: z.array(clubFont)
    .refine((fonts) => new Set(fonts.map((font) => font.id)).size === fonts.length, "fonts: jede id nur einmal")
    .optional(),
}).strict();

const features = z.object({
  enable_public_homepage: z.boolean().optional(),
  enable_member_directory: z.boolean().optional(),
  enable_event_registration: z.boolean().optional(),
  enable_news_comments: z.boolean().optional(),
  enable_booking_system: z.boolean().optional(),
  enable_payment_integration: z.boolean().optional(),
  enable_social_media_integration: z.boolean().optional(),
  enable_multi_language: z.boolean().optional(),
}).strict();
const homepageConfig = z.object({
  show_header: z.boolean().optional(),
  show_footer: z.boolean().optional(),
  header_style: z.string().trim().max(80).optional(),
  footer_content: z.string().max(5_000).nullable().optional(),
  navigation_position: z.enum(["top", "side"]).optional(),
  enable_search: z.boolean().optional(),
  default_tab: z.string().trim().max(80).optional(),
}).strict();
const privacySettings = z.object({
  public_member_list: z.boolean().optional(),
  public_events: z.boolean().optional(),
  public_news: z.boolean().optional(),
  require_login_for_content: z.boolean().optional(),
  show_member_count: z.boolean().optional(),
  show_department_structure: z.boolean().optional(),
}).strict();
const socialMedia = z.object({
  facebook: urlOrEmpty.nullable().optional(),
  instagram: urlOrEmpty.nullable().optional(),
  twitter: urlOrEmpty.nullable().optional(),
  youtube: urlOrEmpty.nullable().optional(),
  linkedin: urlOrEmpty.nullable().optional(),
}).strict();
const contactInfo = z.object({
  email: emailOrEmpty.nullable().optional(),
  phone: z.string().trim().max(80).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  website: urlOrEmpty.nullable().optional(),
  social_media: socialMedia.optional(),
}).strict();
const seoSettings = z.object({
  meta_title: z.string().max(180).nullable().optional(),
  meta_description: z.string().max(500).nullable().optional(),
  meta_keywords: z.string().max(500).nullable().optional(),
  og_image: urlOrEmpty.nullable().optional(),
  enable_analytics: z.boolean().optional(),
  analytics_id: z.string().max(160).nullable().optional(),
}).strict();
const notificationSettings = z.object({
  email_notifications: z.boolean().optional(),
  push_notifications: z.boolean().optional(),
  sms_notifications: z.boolean().optional(),
  notification_frequency: z.enum(["instant", "daily", "weekly"]).optional(),
  digest_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u).optional(),
}).strict();
const localeSettings = z.object({
  default_language: z.string().trim().min(2).max(16).optional(),
  available_languages: z.array(z.string().trim().min(2).max(16)).max(20).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  date_format: z.string().trim().max(32).optional(),
  time_format: z.string().trim().max(32).optional(),
}).strict();
const settingsPayload = z.object({
  organization_type: z.string().trim().max(80).nullable().optional(),
  design_settings: designSettings.nullable().optional(),
  features: features.nullable().optional(),
  homepage_config: homepageConfig.nullable().optional(),
  privacy_settings: privacySettings.nullable().optional(),
  contact_info: contactInfo.nullable().optional(),
  seo_settings: seoSettings.nullable().optional(),
  notification_settings: notificationSettings.nullable().optional(),
  locale_settings: localeSettings.nullable().optional(),
}).strict();

// Reads return what club-service stored. Its DesignSettings keeps these fields as
// free strings, so the read contract must not reject a value the web wrote
// (sidebar_color_mode "light"/"dark" once failed the whole read).
const freeName = z.string().trim().max(80);
const designSettingsRead = designSettings.extend({
  // Roles whose club font is missing from the register (homepage-generator 18 DC-8).
  font_hinweise: z.array(z.object({
    rolle: z.enum(["heading", "body"]),
    font_id: uuid,
    hinweis: z.string().max(200),
  }).strict()).max(2).optional(),
  homepage_theme: freeName.optional(),
  homepage_template: freeName.nullable().optional(),
  sidebar_style: freeName.optional(),
  sidebar_color_mode: freeName.optional(),
  quicklist_mode: freeName.nullable().optional(),
  // Stored CSS from before the 32 KiB limit stays readable.
  custom_css: z.string().max(50_000).nullable().optional(),
  custom_template_config: z.object({
    ...LEGACY_READ_FIELDS,
    public_header: publicHeader.nullable().optional(),
    ...FLEX_TEMPLATE_CONFIG_FIELDS,
  }).strict().nullable().optional(),
  // Style catalog, so a preview with the complete design keeps slot styles (§6).
  styles: z.array(styleEntry).max(MAX_STYLES).optional(),
});
const settingsReadPayload = settingsPayload.extend({
  design_settings: designSettingsRead.nullable().optional(),
  homepage_config: homepageConfig.extend({ navigation_position: freeName.optional() }).nullable().optional(),
  notification_settings: notificationSettings.extend({ notification_frequency: freeName.optional() }).nullable().optional(),
});

const departmentPatch = z.object({
  name: shortText.optional(),
  description: optionalText,
  slug: z.string().trim().max(80).nullable().optional(),
  color_theme_1: color.nullable().optional(),
  color_theme_2: color.nullable().optional(),
  color_theme_3: color.nullable().optional(),
  responsible_member_id: uuid.nullable().optional(),
  parent_department_id: uuid.nullable().optional(),
}).strict();
const departmentCreate = departmentPatch.extend({
  name: shortText,
  is_default: z.boolean().optional(),
}).strict();
const departmentOutput: z.ZodType = z.lazy(() => z.object({
  id: uuid,
  club_id: uuid,
  name: z.string(),
  description: z.string().nullable().optional(),
  slug: z.string().nullable().optional(),
  color_theme_1: z.string().nullable().optional(),
  color_theme_2: z.string().nullable().optional(),
  color_theme_3: z.string().nullable().optional(),
  parent_department_id: uuid.nullable().optional(),
  responsible_member_id: uuid.nullable().optional(),
  is_default: z.boolean().optional(),
  is_active: z.boolean().optional(),
  children: z.array(departmentOutput).optional(),
}).strip());

const memberFields = {
  first_name: shortText,
  last_name: shortText,
  email: z.string().email().max(320).nullable().optional(),
  phone_number: z.string().trim().max(80).nullable().optional(),
  birthdate: date.nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  postal_code: z.string().trim().max(32).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  state: z.string().trim().max(120).nullable().optional(),
  country: z.string().trim().max(120).nullable().optional(),
  joined_at: date.nullable().optional(),
  left_at: date.nullable().optional(),
} as const;
const memberCreate = z.object({
  ...memberFields,
  is_active: z.boolean().optional(),
  user_id: uuid.nullable().optional(),
  membership_status_id: uuid.nullable().optional(),
  family_id: uuid.nullable().optional(),
}).strict();
const memberUpdate = z.object({
  ...Object.fromEntries(Object.entries(memberFields).map(([key, schema]) => [key, schema.optional()])),
  is_active: z.boolean().optional(),
  user_id: uuid.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Mindestens ein Mitgliedsfeld ist erforderlich.");
const memberListItem = z.object({
  member_id: uuid,
  display_name: z.string(),
  status_label: z.string().nullable(),
  department_labels: z.array(z.string()),
  email_masked: z.string().nullable(),
  phone_masked: z.string().nullable(),
}).strict();
const memberDetail = z.object({ member_id: uuid, ...memberFields }).strict();

const familyCreate = z.object({ name: shortText, notes: optionalText, responsible_member_id: uuid }).strict();
const familyPatch = z.object({
  name: shortText.optional(), notes: optionalText, responsible_member_id: uuid.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Mindestens ein Familienfeld ist erforderlich.");
const familyOutput = z.object({
  id: uuid, club_id: uuid, name: z.string(), notes: z.string().nullable().optional(), responsible_member_id: uuid,
}).strip();

const statusCreate = z.object({
  name: shortText,
  description: optionalText,
  is_discount_eligible: z.boolean().optional(),
  priority: z.number().int().min(0).max(10_000).optional(),
}).strict();
const statusPatch = statusCreate.partial().refine(
  (value) => Object.keys(value).length > 0,
  "Mindestens ein Statusfeld ist erforderlich.",
);
const statusOutput = z.object({
  id: uuid,
  club_id: uuid,
  name: z.string(),
  description: z.string().nullable().optional(),
  is_discount_eligible: z.boolean(),
  priority: z.number().int(),
}).strip();

const periodCreate = z.object({
  member_id: uuid,
  joined_at: date,
  left_at: date.nullable().optional(),
  reason: optionalText,
  note: optionalText,
}).strict();
const periodPatch = periodCreate.omit({ member_id: true }).partial().refine(
  (value) => Object.keys(value).length > 0,
  "Mindestens ein Zeitraumfeld ist erforderlich.",
);
const periodOutput = z.object({
  id: uuid,
  club_id: uuid,
  member_id: uuid,
  joined_at: date,
  left_at: date.nullable().optional(),
  reason: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
}).strip();

const sportType = z.enum(["FOOTBALL", "HANDBALL", "BASKETBALL", "VOLLEYBALL", "TENNIS", "TABLE_TENNIS", "STOCKSPORT", "DARTS", "OTHER"]);
// sport-register v1 § 4: ADULT, U5 to U23 or O30 to O80. Left out, the member-service derives it from age_group.
const ageKeyInput = ageKey.nullable().optional();
const ageKeyOutput = z.string().max(20).nullable().optional();
const teamGender = z.enum(["MALE", "FEMALE", "MIXED"]);
const teamFields = {
  department_id: uuid,
  name: shortText,
  sport_type: sportType,
  age_group: z.string().trim().max(80).nullable().optional(),
  age_key: ageKeyInput,
  gender: teamGender.optional(),
  description: optionalText,
  season: z.string().trim().max(80).nullable().optional(),
  external_provider_id: uuid.nullable().optional(),
  external_team_key: z.string().trim().max(250).nullable().optional(),
  home_location: z.string().trim().max(500).nullable().optional(),
  logo_url: z.string().url().max(2_048).nullable().optional(),
  required_resource_count: z.number().int().min(1).max(100).optional(),
  buffer_before_minutes: z.number().int().min(0).max(1_440).optional(),
  buffer_after_minutes: z.number().int().min(0).max(1_440).optional(),
} as const;
const teamCreate = z.object(teamFields).strict();
const teamPatch = teamCreate.partial().refine(
  (value) => Object.keys(value).length > 0,
  "Mindestens ein Teamfeld ist erforderlich.",
);
const teamOutput = z.object({
  id: uuid,
  club_id: uuid,
  ...teamFields,
  // A sport of a newer service must not take the whole list away.
  sport_type: z.string().max(40),
  age_key: ageKeyOutput,
  gender: teamGender,
  required_resource_count: z.number().int(),
  buffer_before_minutes: z.number().int(),
  buffer_after_minutes: z.number().int(),
  is_active: z.boolean(),
}).strip();
const teamMemberFields = {
  role: z.enum(["PLAYER", "CAPTAIN", "COACH", "ASSISTANT_COACH", "MANAGER"]).optional(),
  jersey_number: z.number().int().min(0).max(999).nullable().optional(),
  position: z.string().trim().max(160).nullable().optional(),
} as const;
const teamMemberOutput = z.object({
  id: uuid, team_id: uuid, club_id: uuid, member_id: uuid,
  role: z.string(), jersey_number: z.number().int().nullable().optional(), position: z.string().nullable().optional(),
  is_active: z.boolean().optional(),
}).strip();
const teamMemberOperation = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("list"), club_id: uuid, team_id: uuid }).strict(),
  z.object({ operation: z.literal("add"), club_id: uuid, team_id: uuid, member_id: uuid, ...teamMemberFields }).strict(),
  z.object({ operation: z.literal("update"), club_id: uuid, team_id: uuid, member_id: uuid, changes: z.object(teamMemberFields).strict() }).strict(),
  z.object({ operation: z.literal("remove"), club_id: uuid, team_id: uuid, member_id: uuid }).strict(),
]);
const teamMemberResult = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("list"), items: z.array(teamMemberOutput) }).strict(),
  z.object({ operation: z.literal("add"), item: teamMemberOutput }).strict(),
  z.object({ operation: z.literal("update"), item: teamMemberOutput }).strict(),
  z.object({ operation: z.literal("remove"), deleted: z.literal(true), team_id: uuid, member_id: uuid }).strict(),
]);
const resourceFields = {
  priority: z.number().int().min(1).max(10_000).optional(),
  booking_duration_minutes: z.number().int().min(1).max(10_080).optional(),
  notes: optionalText,
} as const;
const resourceOutput = z.object({
  id: uuid, team_id: uuid, club_id: uuid, object_id: uuid,
  priority: z.number().int(), booking_duration_minutes: z.number().int(), notes: z.string().nullable().optional(),
  is_active: z.boolean().optional(),
}).strip();
const resourceOperation = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("list"), club_id: uuid, team_id: uuid }).strict(),
  z.object({ operation: z.literal("add"), club_id: uuid, team_id: uuid, object_id: uuid, ...resourceFields }).strict(),
  z.object({ operation: z.literal("update"), club_id: uuid, team_id: uuid, priority_id: uuid, changes: z.object(resourceFields).strict() }).strict(),
  z.object({ operation: z.literal("remove"), club_id: uuid, team_id: uuid, priority_id: uuid }).strict(),
]);
const resourceResult = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("list"), items: z.array(resourceOutput) }).strict(),
  z.object({ operation: z.literal("add"), item: resourceOutput }).strict(),
  z.object({ operation: z.literal("update"), item: resourceOutput }).strict(),
  z.object({ operation: z.literal("remove"), deleted: z.literal(true), id: uuid }).strict(),
]);

// ── Saisonale Mannschaften (K9) — `comvenio teams` mirror ──────────────
// Output shapes mirror the member-/event-service Read schemas 1:1 with the
// CLI --json payloads (Lastenheft 09 §1.3: identical return schemas).
const isoDateTime = z.string().min(1).max(64);
const seasonStatus = z.enum(["ENTWURF", "AKTIV", "ABGESCHLOSSEN"]);
const seasonVisibility = z.enum(["PUBLIC", "MEMBERS"]);
const seasonRole = z.enum(["PLAYER", "CAPTAIN", "COACH", "ASSISTANT_COACH", "MANAGER"]);
const seasonMemberStatus = z.enum(["ACTIVE", "INACTIVE", "LEFT"]);
const competitionType = z.enum(["LEAGUE", "CUP", "FRIENDLY", "TOURNAMENT", "OTHER"]);

const seasonalTeamFields = {
  department_id: uuid,
  name: shortText,
  sport_type: sportType,
  category_id: uuid.nullable().optional(),
  age_group: z.string().trim().max(80).nullable().optional(),
  age_key: ageKeyInput,
  gender: teamGender.optional(),
  description: optionalText,
  home_location: z.string().trim().max(500).nullable().optional(),
} as const;
const seasonalTeamCreate = z.object(seasonalTeamFields).strict();
const seasonalTeamPatch = seasonalTeamCreate.partial().refine(
  (value) => Object.keys(value).length > 0,
  "Mindestens ein Teamfeld ist erforderlich.",
);
const seasonalTeamOutput = z.object({
  id: uuid,
  club_id: uuid,
  department_id: uuid,
  name: z.string(),
  sport_type: z.string(),
  category_id: uuid.nullable().optional(),
  category_name_snapshot: z.string().nullable().optional(),
  age_group: z.string().nullable().optional(),
  age_key: ageKeyOutput,
  gender: z.string().optional(),
  description: z.string().nullable().optional(),
  home_location: z.string().nullable().optional(),
  archived_at: isoDateTime.nullable().optional(),
  is_active: z.boolean().optional(),
}).strip();

const seasonPatchFields = {
  name: shortText.optional(),
  starts_on: date.nullable().optional(),
  ends_on: date.nullable().optional(),
  default_visibility: seasonVisibility.optional(),
} as const;
const seasonCreate = z.object({ ...seasonPatchFields, name: shortText }).strict();
const seasonOutput = z.object({
  id: uuid,
  team_id: uuid,
  club_id: uuid,
  name: z.string(),
  starts_on: date.nullable().optional(),
  ends_on: date.nullable().optional(),
  status: seasonStatus,
  default_visibility: seasonVisibility,
  is_active: z.boolean().optional(),
}).strip();

const rosterEntryFields = {
  role: seasonRole.optional(),
  status: seasonMemberStatus.optional(),
  jersey_number: z.number().int().min(0).max(999).nullable().optional(),
  position: z.string().trim().max(160).nullable().optional(),
  is_primary_team: z.boolean().optional(),
} as const;
const rosterEntryOutput = z.object({
  id: uuid,
  team_season_id: uuid,
  member_id: uuid,
  role: z.string(),
  status: z.string(),
  jersey_number: z.number().int().nullable().optional(),
  position: z.string().nullable().optional(),
  joined_at: isoDateTime.nullable().optional(),
  left_at: isoDateTime.nullable().optional(),
  is_primary_team: z.boolean(),
  carried_over_from_season_id: uuid.nullable().optional(),
}).strip();
const rosterPreviewEntryOutput = z.object({
  member_id: uuid,
  role: z.string(),
  status: z.string(),
  jersey_number: z.number().int().nullable().optional(),
  position: z.string().nullable().optional(),
  already_in_target: z.boolean(),
}).strip();

const competitionFields = {
  name: shortText,
  type: competitionType.optional(),
  association: z.string().trim().max(255).nullable().optional(),
  external_label: z.string().trim().max(255).nullable().optional(),
  is_primary: z.boolean().optional(),
  visibility: seasonVisibility.optional(),
} as const;
const competitionCreate = z.object(competitionFields).strict();
const competitionPatch = competitionCreate.partial().refine(
  (value) => Object.keys(value).length > 0,
  "Mindestens ein Wettbewerbsfeld ist erforderlich.",
);
const competitionOutput = z.object({
  id: uuid,
  team_season_id: uuid,
  name: z.string(),
  type: z.string(),
  association: z.string().nullable().optional(),
  external_label: z.string().nullable().optional(),
  is_primary: z.boolean(),
  visibility: z.string(),
  is_active: z.boolean().optional(),
}).strip();

const syncRunOutput = z.object({
  id: uuid,
  subscription_id: uuid,
  trigger: z.string(),
  status: z.string(),
  created: z.number().int(),
  updated: z.number().int(),
  cancelled: z.number().int(),
  unchanged: z.number().int(),
  failed: z.number().int(),
  clarifications: z.number().int(),
  started_at: isoDateTime.nullable().optional(),
  finished_at: isoDateTime.nullable().optional(),
  error: z.string().nullable().optional(),
}).strip().overwrite(publicSyncRun); // BUG 7b331d46: no free service text in a run report
// AK-N-02: the backend only ever returns the masked source URL.
const icalSubscriptionOutput = z.object({
  id: uuid,
  team_season_id: uuid,
  masked_url: z.string(),
  status: z.string(),
  last_success_at: isoDateTime.nullable().optional(),
  last_error: z.string().nullable().optional(),
  last_error_at: isoDateTime.nullable().optional(),
  next_sync_at: isoDateTime.nullable().optional(),
  latest_run: syncRunOutput.nullable().optional(),
}).strip().overwrite(publicCalendarSubscription);
const activationPreviewOutput = z.object({
  token: z.string(),
  expires_at: isoDateTime,
  entries: z.array(z.object({
    external_id: z.string(),
    starts_at: isoDateTime.nullable().optional(),
    ends_at: isoDateTime.nullable().optional(),
    title: z.string().nullable().optional(),
    mapping: z.string().nullable().optional(),
  }).strip()),
  warnings: z.array(z.string()),
}).strip().overwrite(publicActivationPreview);
// Mannschaftstermine: GET /team-seasons/{id}/events and POST …/termine (event-service).
const terminKind = z.enum(["MATCH", "TRAINING", "EXCURSION", "OTHER"]);
// VisibilityScope of the event-service (app/models/event.py).
const terminVisibility = z.enum(["public", "member", "department", "private", "invite_only"]);
// The service parses an ISO datetime (Pydantic): date and time, optional seconds with a "." or ","
// fraction, optional zone. Free words, plain dates and impossible fields must not reach it.
const terminTime = isoDateTime.regex(
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:[.,]\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/u,
  { message: "Kein gültiger ISO-Zeitpunkt." },
);
const seasonEventOutput = z.object({
  event_id: uuid,
  title: z.string(),
  start_time: isoDateTime.nullable().optional(),
  end_time: isoDateTime.nullable().optional(),
  location: z.string().nullable().optional(),
  status: z.string(),
  home_state: z.string().nullable().optional(),
  competition_id: uuid.nullable().optional(),
  kind: z.string().optional(),
  source: z.string().optional(),
  series_id: uuid.nullable().optional(),
  opponent: z.string().nullable().optional(),
  can_edit: z.boolean().optional(),
  all_day: z.boolean().optional(),
}).strip();
const terminInput = z.object({
  kind: terminKind,
  title: z.string().trim().min(1).max(200).optional(),
  opponent: z.string().trim().min(1).max(200).optional(),
  home_state: z.enum(["HOME", "AWAY"]).optional(),
  competition_id: uuid.optional(),
  start_time: isoDateTime,
  end_time: isoDateTime.optional(),
  location: z.string().trim().max(500).optional(),
  note: z.string().trim().max(2_000).optional(),
  visibility: terminVisibility.optional(),
  announce_general: z.boolean().optional(),
  repeat: z.object({
    weekdays: z.array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"])).min(1).max(7),
    until: date.optional(),
  }).strict().optional(),
}).strict().refine((t) => t.kind !== "MATCH" || Boolean(t.opponent), { message: "Ein Spiel braucht einen Gegner." });
// PATCH …/termine/{event_id} (TerminUpdate): only the fields sent change; a new start without an
// end keeps the duration. A match title is always rebuilt from opponent and home state; other
// kinds rebuild it when `title` is sent (null or empty: the default title). null clears
// opponent, home state and competition — a match refuses that (TERMIN_MATCH_NEEDS_OPPONENT).
const terminUpdateInput = z.object({
  title: z.string().trim().max(200).nullable().optional(),
  opponent: z.string().trim().min(1).max(200).nullable().optional(),
  home_state: z.enum(["HOME", "AWAY"]).nullable().optional(),
  competition_id: uuid.nullable().optional(),
  start_time: terminTime.optional(),
  end_time: terminTime.optional(),
  location: z.string().trim().max(500).nullable().optional(),
  note: z.string().trim().max(2_000).nullable().optional(),
  visibility: terminVisibility.optional(),
  announce_general: z.boolean().optional(),
  scope: z.enum(["THIS", "FOLLOWING"]).optional(),
}).strict();
const terminOutput = z.object({
  event_id: uuid,
  series_id: uuid.nullable().optional(),
  kind: terminKind,
  title: z.string(),
  start_time: isoDateTime.nullable().optional(),
  end_time: isoDateTime.nullable().optional(),
  location: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  status: z.string(),
  home_state: z.string().nullable().optional(),
  opponent: z.string().nullable().optional(),
  competition_id: uuid.nullable().optional(),
  source: z.string().optional(),
  visibility: z.string(),
  announce_general: z.boolean(),
  repeat: z.object({
    weekdays: z.array(z.string()),
    until: date.nullable().optional(),
  }).strip().nullable().optional(),
  can_edit: z.boolean().optional(),
  booking_status: z.string().nullable().optional(),
}).strip();

const clarificationOutput = z.object({
  id: uuid,
  team_season_id: uuid,
  type: z.string(),
  status: z.string(),
  title: z.string(),
  reason: z.string(),
}).strip().overwrite(publicClarification);
// Contract calendar-sync-duplicates v1 §2/§3 (event-service DuplicatePlanRead, DuplicateCleanupResult).
const count = z.number().int().nonnegative();
const duplicateCounts = {
  fixtures: count,
  keep_count: count,
  remove_count: count,
  remove_cancelled_count: count,
  skipped_count: count,
  ambiguous_fixtures: count,
};
const duplicatePlanOutput = z.object({
  subscription_id: uuid,
  team_season_id: uuid,
  ...duplicateCounts,
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/u),
  sample: z.array(z.object({
    event_id: uuid,
    start_time: isoDateTime.nullable(),
    title: z.string().max(500).nullable().optional(),
    status: z.string(),
    keep_event_id: uuid,
  }).strip()).max(20),
  skipped: z.array(z.object({ event_id: uuid, reason: z.string() }).strip()).max(50),
}).strip().overwrite(publicDuplicatePlan);
// already_clean: the preview had nothing left to remove (contract v1 §3, second cleanup).
const duplicateCleanupOutput = z.object({
  subscription_id: uuid,
  removed_count: count,
  skipped_count: count,
  dismissed_clarifications: count,
  already_clean: z.boolean(),
  preview: z.object(duplicateCounts).strip(),
}).strip();
const clarificationResolution = z.discriminatedUnion("type", [
  z.object({ type: z.literal("UNKNOWN_COMPETITION"), action: z.enum(["CREATE_COMPETITION", "DISMISS"]) }).strict(),
  z.object({ type: z.literal("AMBIGUOUS_HOME_ROLE"), action: z.enum(["CONFIRM_HOME", "CONFIRM_AWAY"]), trigger_resource_reconcile: z.boolean() }).strict(),
  z.object({ type: z.literal("POSSIBLE_DUPLICATE"), action: z.enum(["KEEP_EXISTING", "KEEP_INCOMING", "DISMISS"]) }).strict(),
  z.object({ type: z.literal("RESOURCE_CONFLICT"), action: z.enum(["KEEP_CURRENT", "REASSIGN", "DISMISS"]) }).strict(),
]);
const clarificationResolveOutput = z.object({
  clarification: clarificationOutput,
  resource_reconcile_triggered: z.boolean().optional(),
}).strip();

const roleOutput = z.object({
  id: uuid,
  club_id: uuid,
  name: z.string(),
  description: z.string().nullable().optional(),
  is_protected: z.boolean(),
  is_active: z.boolean().optional(),
}).strip();
const permissionOutput = z.object({ permission_key: z.string(), allowed: z.boolean() }).strip();
const permissionDefinitionOutput = z.object({ key: z.string(), description: z.string(), module: z.string() }).strip();
const permissionValue = z.object({ permission_key: nonEmpty, allowed: z.boolean() }).strict();
const permissionMatrixOutput = z.object({
  role_id: uuid,
  mode: z.enum(["patch", "replace"]),
  before: z.array(permissionValue),
  after: z.array(permissionValue),
  changed: z.array(z.string()),
  changes: z.array(z.object({ permission_key: z.string(), before: z.boolean(), after: z.boolean() }).strict()),
}).strict();
const assignmentOutput = z.object({
  id: uuid,
  club_id: uuid,
  member_id: uuid,
  role_id: uuid,
  role_name: z.string().nullable(),
  scope: z.enum(["club", "department"]),
  department_id: uuid.nullable(),
  is_active: z.boolean().optional(),
}).strict();
const positionRoleOutput = z.object({
  id: uuid,
  club_id: uuid,
  position_id: uuid,
  role_id: uuid,
  role_name: z.string().nullable(),
  department_id: uuid.nullable(),
  is_active: z.boolean().optional(),
}).strict();

const contract = (input: z.ZodType, output: z.ZodType): K7ActionSchemaContract => ({ input, output });

// Club font upload (homepage-generator 18): the CLI fills the file fields from
// --file; family and licence note come from --input. At most 2 MB, TTF or WOFF2.
export const CLUB_FONT_MAX_BYTES = 2_097_152;
const fontUploadInput = z.object({
  club_id: uuid,
  source_file_id: uuid,
  filename: z.string().trim().min(1).max(255),
  content_type: z.enum(["font/ttf", "font/woff2"]),
  expected_size: z.number().int().min(1).max(CLUB_FONT_MAX_BYTES),
  family: z.string().trim().min(1).max(64).refine(
    (family) => !(PLATFORM_FONT_FAMILIES as readonly string[]).includes(family),
    "Familie der Schriftpaare: source plattform statt Upload verwenden",
  ),
  lizenz: z.string().trim().min(1).max(200),
  // event-seite-geruest v4 § 5, E10 (stage 3): the cut of this file. Both or neither; with them
  // the file joins its family (the same cut replaces it, the font id of the family stays).
  weight: z.number().int().min(100).max(900).multipleOf(100).optional().describe("Schnitt dieser Datei (100 bis 900); nur zusammen mit style."),
  style: z.enum(["normal", "italic"]).optional().describe("normal oder italic; nur zusammen mit weight."),
}).strict().refine((value) => (value.weight === undefined) === (value.style === undefined), {
  message: "weight und style nur zusammen angeben.",
  path: ["weight"],
});

// Weekly preview (event-wochenvorschau v1 § 9.3): a club in mode `neu` answers with the id and
// state of the event-service draft (run ids null), a club in mode `alt` with the ai-service run
// (weekly_preview_id null). The share token and the share address of a snapshot stay out.
const weeklyPreviewRunOutput = z.object({
  weekly_preview_id: uuid.nullable().default(null),
  run_id: uuid.nullable(),
  plan_id: uuid.nullable(),
  status: z.string().max(40),
  error: z.string().max(2_000).nullable(),
  function_run_id: uuid.nullable(),
}).strip().overwrite(publicWeeklyPreviewRun);
const weeklyPreviewEntry = z.object({
  event_id: z.string().max(80),
  title: z.string().max(500),
  start_time: z.string().max(40).nullable(),
  end_time: z.string().max(40).nullable().optional(),
  location: z.string().max(500).nullable().optional(),
  reason: z.string().max(40).optional(),
}).strip().overwrite(publicWeeklyPreviewEntry);
const weeklyPreviewSnapshotOutput = z.object({
  id: uuid,
  plan_id: uuid.nullable(),
  plan_run_id: uuid.nullable(),
  department_id: uuid,
  range_start: z.string().max(40),
  range_end: z.string().max(40),
  events: z.array(weeklyPreviewEntry),
  hidden: z.array(weeklyPreviewEntry),
  publish_at: z.string().max(40).nullable(),
  published_at: z.string().max(40).nullable(),
  created_at: z.string().max(40).nullable(),
  // Only rows of the event-service (mode `neu`) carry state, emptiness and version.
  zustand: z.string().max(40).optional(),
  leer: z.boolean().optional(),
  version: z.number().int().min(0).optional(),
}).strip().overwrite(publicWeeklyPreviewSnapshot);

// Automatisierungen (ai-service, automatisierungen-07): the routes of 01. `args` follow the intent
// schema of the chosen function, which the service checks; the trigger has a fixed shape.
const automationKind = z.enum(["club", "personal"]);
const approvalMode = z.enum(["click", "objection_window", "standing"]);
const capabilityId = z.string().trim().min(1).max(120);
const jsonObject = z.record(z.string().max(200), z.json());
const timestamp = z.string().max(40);
const automationTrigger = z.object({
  type: z.enum(["schedule", "manual", "event"]),
  rrule: z.string().trim().min(1).max(500).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  event_type: z.string().trim().min(1).max(80).optional(),
  department_id: uuid.optional(),
  subject_id: uuid.optional(),
}).strict();
const automationRunOutput = z.object({
  id: uuid,
  automation_id: uuid,
  trigger_type: z.string().max(40),
  scheduled_for: timestamp.nullable().optional(),
  state: z.string().max(40),
  reason: z.string().max(2_000).nullable().optional(),
  function_run_id: uuid.nullable().optional(),
  result_text: z.string().max(20_000).nullable().optional(),
  approval_request_id: uuid.nullable().optional(),
  delivery_state: z.string().max(40).nullable().optional(),
  delivered_message_id: z.string().max(80).nullable().optional(),
  trigger_event: jsonObject.nullable().optional(),
  started_at: timestamp.nullable().optional(),
  finished_at: timestamp.nullable().optional(),
  created_at: timestamp,
}).strip().overwrite(publicAutomationRun);
const automationOutput = z.object({
  id: uuid,
  club_id: uuid,
  kind: z.string().max(20),
  department_id: uuid.nullable().optional(),
  owner_user_id: uuid.nullable().optional(),
  name: z.string().max(200),
  capability_id: z.string().max(120),
  args: jsonObject,
  trigger: jsonObject,
  output: jsonObject,
  approval_mode: z.string().max(40),
  objection_hours: z.number().int().nullable().optional(),
  enabled: z.boolean(),
  paused_reason: z.string().max(80).nullable().optional(),
  failure_streak: z.number().int(),
  next_run_at: timestamp.nullable().optional(),
  last_run_at: timestamp.nullable().optional(),
  runs_today: z.number().int().optional(),
  last_run: automationRunOutput.nullable().optional(),
  version: z.number().int(),
  created_at: timestamp,
  updated_at: timestamp,
}).strip().overwrite(publicAutomation);
const automationOptionsOutput = z.object({
  kind: z.string().max(20),
  areas: z.array(z.object({
    department_id: uuid.nullable(),
    anchor_department_id: uuid,
    name: z.string().max(200),
    output: z.object({ type: z.string().max(40), label: z.string().max(200) }).strip(),
  }).strip()),
  functions: z.array(jsonObject),
  approval_modes: z.array(z.string().max(40)),
  event_types: z.array(z.object({ key: z.string().max(80), label: z.string().max(200) }).strip()),
}).strip();
const automationContext = entityContext("automation_id");
const automationVersion = z.number().int().min(1);
const automationChanges = {
  name: z.string().trim().min(1).max(200),
  args: jsonObject,
  department_id: uuid.nullable(),
  approval_mode: approvalMode,
  objection_hours: z.number().int().min(1).max(48).nullable(),
  enabled: z.boolean(),
};

export const K7_ACTION_SCHEMAS: Readonly<Record<K7ActionId, K7ActionSchemaContract>> = Object.freeze({
  "cai.whoami.01.whoami": contract(clubContext, z.object({ subject_id: uuid, club_id: uuid, display_name: z.string().nullable(), email: z.string().email().nullable() }).strict()),
  "cai.club.01.info": contract(clubContext, clubOutput),
  "cai.club.02.update": contract(z.object({ club_id: uuid, changes: clubProfilePatch }).strict(), clubOutput),
  "cai.club.03.settings": contract(clubContext, settingsReadPayload),
  "cai.club.04.settings_update": contract(z.object({ club_id: uuid, settings: settingsPayload.refine((value) => Object.keys(value).length > 0) }).strict(), settingsReadPayload),
  "cai.club.05.design": contract(z.object({ club_id: uuid, design_settings: designSettings.refine((value) => Object.keys(value).length > 0) }).strict(), settingsReadPayload),
  "cai.club.06.department_list": contract(z.object({ club_id: uuid, tree: z.boolean().optional() }).strict(), z.array(departmentOutput)),
  "cai.club.07.department_show": contract(entityContext("department_id"), departmentOutput),
  "cai.club.08.department_add": contract(z.object({ club_id: uuid, department: departmentCreate }).strict(), departmentOutput),
  "cai.club.09.department_update": contract(z.object({ club_id: uuid, department_id: uuid, changes: departmentPatch.refine((value) => Object.keys(value).length > 0) }).strict(), departmentOutput),
  "cai.club.10.department_delete": contract(entityContext("department_id"), deleted),
  "cai.club.11.weekly_preview_create": contract(
    z.object({
      club_id: uuid,
      department_id: uuid,
      department_name: shortText.optional(),
      team_ids: z.array(uuid).max(100).optional(),
      event_ids: z.array(uuid).max(100).optional(),
      // event-wochenvorschau v1.2 W7: weekend (Fr–So) only for clubs in mode `neu`; the handler refuses it otherwise.
      range: z.enum(["next_week", "next_7_days", "weekend"]).default("next_week"),
      telegram: z.boolean().default(false),
      idempotency_key: z.string().trim().min(1).max(120).optional(),
    }).strict(),
    weeklyPreviewRunOutput,
  ),
  "cai.club.12.weekly_preview_list": contract(
    z.object({
      club_id: uuid,
      department_id: uuid.optional(),
      // Required while the club is in mode `alt` (the old list reads one plan).
      plan_id: uuid.optional(),
      limit: z.number().int().min(1).max(100).default(20),
    }).strict(),
    z.array(weeklyPreviewSnapshotOutput),
  ),

  "cai.club.13.forum_board_list": contract(clubContext, z.array(forumBoardOutput)),
  "cai.club.14.forum_thread_list": contract(
    z.object({
      club_id: uuid,
      board_id: uuid,
      status: z.enum(["open", "closed", "pinned", "archived"]).optional(),
      limit: z.number().int().min(1).max(200).default(50),
      offset: z.number().int().min(0).default(0),
    }).strict(),
    z.array(forumThreadOutput),
  ),

  "cai.club.15.font_upload": contract(fontUploadInput, ASYNC_JOB_HANDLE_SCHEMA),
  "cai.club.16.automation_list": contract(
    z.object({ club_id: uuid, kind: automationKind.optional(), department_id: uuid.optional(), capability_id: capabilityId.optional() }).strict(),
    z.object({ items: z.array(automationOutput) }).strip(),
  ),
  "cai.club.17.automation_options": contract(
    z.object({ club_id: uuid, kind: automationKind, capability_id: capabilityId.optional() }).strict(),
    automationOptionsOutput,
  ),
  "cai.club.18.automation_show": contract(automationContext, automationOutput),
  "cai.club.19.automation_runs": contract(automationContext, z.object({ items: z.array(automationRunOutput) }).strip()),
  "cai.club.20.automation_create": contract(
    z.object({
      club_id: uuid,
      automation: z.object({
        kind: automationKind,
        capability_id: capabilityId,
        trigger: automationTrigger,
        name: automationChanges.name,
        args: automationChanges.args.optional(),
        department_id: automationChanges.department_id.optional(),
        approval_mode: automationChanges.approval_mode.optional(),
        objection_hours: automationChanges.objection_hours.optional(),
        enabled: automationChanges.enabled.optional(),
      }).strict(),
    }).strict(),
    automationOutput,
  ),
  "cai.club.21.automation_update": contract(
    z.object({
      club_id: uuid,
      automation_id: uuid,
      changes: z.object({
        expected_version: automationVersion,
        trigger: automationTrigger.optional(),
        name: automationChanges.name.optional(),
        args: automationChanges.args.optional(),
        department_id: automationChanges.department_id.optional(),
        approval_mode: automationChanges.approval_mode.optional(),
        objection_hours: automationChanges.objection_hours.optional(),
        enabled: automationChanges.enabled.optional(),
      }).strict().refine((value) => Object.keys(value).length > 1, "mindestens eine Änderung neben expected_version"),
    }).strict(),
    automationOutput,
  ),
  "cai.club.22.automation_pause": contract(
    z.object({ club_id: uuid, automation_id: uuid, expected_version: automationVersion.optional() }).strict(),
    automationOutput,
  ),
  "cai.club.23.automation_resume": contract(
    z.object({ club_id: uuid, automation_id: uuid, expected_version: automationVersion.optional() }).strict(),
    automationOutput,
  ),
  "cai.club.24.automation_run": contract(
    z.object({ club_id: uuid, automation_id: uuid, idempotency_key: z.string().trim().min(1).max(120).optional() }).strict(),
    automationRunOutput,
  ),
  "cai.club.25.automation_delete": contract(
    z.object({ club_id: uuid, automation_id: uuid, expected_version: automationVersion }).strict(),
    deleted,
  ),
  "cai.club.26.friendship_list": contract(clubContext, z.array(friendshipItem).max(2_000)),
  "cai.club.27.friendship_requests": contract(clubContext, z.object({
    incoming: z.array(friendshipOutput).max(2_000), sent: z.array(friendshipOutput).max(2_000),
  }).strip()),
  "cai.club.28.friendship_check": contract(z.object({ club_id: uuid, other_club_id: uuid }).strict(), z.object({
    are_friends: z.boolean(), in_same_community: z.boolean(), can_interact: z.boolean(), friendship_id: uuid.nullable().optional(),
  }).strip()),
  "cai.club.29.friendship_request": contract(
    z.object({ club_id: uuid, friend_club_id: uuid, message: z.string().trim().min(1).max(1_000).optional() }).strict(),
    friendshipOutput,
  ),
  "cai.club.30.friendship_respond": contract(z.object({ club_id: uuid, friendship_id: uuid, accept: z.boolean() }).strict(), friendshipOutput),
  "cai.club.31.friendship_end": contract(entityContext("friendship_id"), deleted),
  "cai.club.32.position_list": contract(clubContext, z.array(positionOutput).max(10_000)),
  "cai.club.33.position_create": contract(z.object({ club_id: uuid, position: z.object(positionFields).strict() }).strict(), positionOutput),
  "cai.club.34.position_update": contract(
    z.object({
      club_id: uuid, position_id: uuid,
      changes: z.object({ ...positionFields, name: positionFields.name.optional() }).strict()
        .refine((value) => Object.keys(value).length > 0, "changes nennt mindestens ein Feld."),
    }).strict(),
    positionOutput,
  ),
  "cai.club.35.position_delete": contract(entityContext("position_id"), deleted),
  "cai.club.36.channel_list": contract(clubContext, z.array(channelOutput).max(10_000)),
  "cai.club.37.channel_create": contract(z.object({
    club_id: uuid,
    channel: z.object({
      name: z.string().trim().min(1).max(200), description: z.string().trim().max(2_000).optional(),
      channel_type: z.enum(["group", "announcement"]).default("group"),
      visibility: z.enum(["public", "member", "department", "private"]).default("member"),
      department_id: uuid.optional(),
    }).strict().refine((value) => value.visibility !== "department" || value.department_id !== undefined, "visibility department braucht department_id."),
  }).strict(), channelOutput),
  "cai.club.38.message_list": contract(z.object({
    club_id: uuid, channel_id: uuid, limit: z.number().int().min(1).max(100).default(50),
    cursor: uuid.optional(), direction: z.enum(["before", "after"]).default("before"),
  }).strict(), z.object({ messages: z.array(messageOutput).max(100), has_more: z.boolean(), cursor: uuid.nullable().optional() }).strip()),
  "cai.club.40.font_remove": contract(z.object({ club_id: uuid, font_id: uuid }).strict(), z.object({
    fonts: z.array(clubFont).max(1_000),
    removed: z.object({ font_id: uuid, family: z.string().max(64), file_ids: z.array(uuid).max(8) }).strip(),
    file_kept: z.literal(true),
  }).strip()),
  "cai.club.39.message_post": contract(z.object({
    club_id: uuid, channel_id: uuid, content: z.string().trim().min(1).max(10_000),
  }).strict(), messageOutput),
  "cai.club.42.studio_share_get": contract(clubContext, studioShareOverview),
  "cai.club.43.studio_share_set": contract(studioShareSet, studioShareOutput),
  "cai.club.44.studio_share_revoke": contract(clubContext, studioShareRevoked),
  "cai.club.45.studio_sign_in_permission_get": contract(clubContext, studioSignInOverview),
  "cai.club.46.studio_sign_in_permission_set": contract(clubContext, studioSignInPermission),
  "cai.club.47.studio_sign_in_permission_revoke": contract(clubContext, studioSignInRevoked),
  "cai.member.01.list": contract(z.object({ club_id: uuid, limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).default(0) }).strict(), z.object({ items: z.array(memberListItem), limit: z.number().int(), offset: z.number().int(), total: z.number().int().nullable() }).strict()),
  "cai.member.02.show": contract(entityContext("member_id"), memberDetail),
  "cai.member.03.add": contract(z.object({ club_id: uuid, member: memberCreate }).strict(), memberListItem),
  "cai.member.04.update": contract(z.object({ club_id: uuid, member_id: uuid, changes: memberUpdate }).strict(), memberListItem),
  "cai.member.05.remove": contract(entityContext("member_id"), deleted),
  "cai.member.06.import": contract(z.object({ club_id: uuid, file_id: uuid }).strict(), z.object({ job_id: uuid, status: z.enum(["queued", "running"]) }).strict()),
  "cai.member.07.family_list": contract(clubContext, z.array(familyOutput)),
  "cai.member.08.family_show": contract(entityContext("family_id"), familyOutput),
  "cai.member.09.family_add": contract(z.object({ club_id: uuid, family: familyCreate }).strict(), familyOutput),
  "cai.member.10.family_update": contract(z.object({ club_id: uuid, family_id: uuid, changes: familyPatch }).strict(), familyOutput),
  "cai.member.11.family_delete": contract(entityContext("family_id"), deleted),
  "cai.member.12.status_list": contract(clubContext, z.array(statusOutput)),
  "cai.member.13.status_show": contract(entityContext("status_id"), statusOutput),
  "cai.member.14.status_add": contract(z.object({ club_id: uuid, status: statusCreate }).strict(), statusOutput),
  "cai.member.15.status_update": contract(z.object({ club_id: uuid, status_id: uuid, changes: statusPatch }).strict(), statusOutput),
  "cai.member.16.status_delete": contract(entityContext("status_id"), deleted),
  "cai.member.17.period_list": contract(entityContext("member_id"), z.array(periodOutput)),
  "cai.member.18.period_show": contract(entityContext("period_id"), periodOutput),
  "cai.member.19.period_add": contract(z.object({ club_id: uuid, period: periodCreate }).strict(), periodOutput),
  "cai.member.20.period_update": contract(z.object({ club_id: uuid, period_id: uuid, changes: periodPatch }).strict(), periodOutput),
  "cai.member.21.period_delete": contract(entityContext("period_id"), deleted),

  "cai.team.01.list": contract(clubContext, z.array(teamOutput)),
  "cai.team.02.show": contract(entityContext("team_id"), teamOutput),
  "cai.team.03.create": contract(z.object({ club_id: uuid, team: teamCreate }).strict(), teamOutput),
  "cai.team.04.update": contract(z.object({ club_id: uuid, team_id: uuid, changes: teamPatch }).strict(), teamOutput),
  "cai.team.05.delete": contract(entityContext("team_id"), deleted),
  "cai.team.06.member_list_add_update_remove": contract(teamMemberOperation, teamMemberResult),
  "cai.team.07.resource_list_add_update_remove": contract(resourceOperation, resourceResult),

  "cai.teams.01.list": contract(
    z.object({ club_id: uuid, department_id: uuid.optional(), include_descendants: z.boolean().optional() }).strict(),
    z.array(seasonalTeamOutput),
  ),
  "cai.teams.02.show": contract(entityContext("team_id"), seasonalTeamOutput),
  "cai.teams.03.create": contract(z.object({ club_id: uuid, team: seasonalTeamCreate }).strict(), seasonalTeamOutput),
  "cai.teams.04.update": contract(z.object({ club_id: uuid, team_id: uuid, changes: seasonalTeamPatch }).strict(), seasonalTeamOutput),
  "cai.teams.05.archive": contract(entityContext("team_id"), seasonalTeamOutput),
  "cai.teams.06.season_list": contract(entityContext("team_id"), z.array(seasonOutput)),
  "cai.teams.07.season_create": contract(z.object({ club_id: uuid, team_id: uuid, season: seasonCreate }).strict(), seasonOutput),
  "cai.teams.08.season_correct": contract(
    z.object({
      club_id: uuid,
      team_season_id: uuid,
      reason: z.string().trim().min(5).max(500),
      patch: z.object(seasonPatchFields).strict().refine((value) => Object.keys(value).length > 0, "Mindestens ein Korrekturfeld ist erforderlich."),
    }).strict(),
    seasonOutput,
  ),
  "cai.teams.09.season_activate": contract(entityContext("team_season_id"), seasonOutput),
  "cai.teams.10.season_complete": contract(entityContext("team_season_id"), seasonOutput),
  "cai.teams.11.roster_list": contract(entityContext("team_season_id"), z.array(rosterEntryOutput)),
  "cai.teams.12.roster_add": contract(
    z.object({ club_id: uuid, team_season_id: uuid, member_id: uuid, ...rosterEntryFields }).strict(),
    rosterEntryOutput,
  ),
  "cai.teams.13.roster_update": contract(
    z.object({
      club_id: uuid,
      roster_id: uuid,
      changes: z.object(rosterEntryFields).strict().refine((value) => Object.keys(value).length > 0, "Mindestens ein Kaderfeld ist erforderlich."),
    }).strict(),
    rosterEntryOutput,
  ),
  "cai.teams.14.roster_remove": contract(entityContext("roster_id"), z.object({ removed: z.literal(true), roster_id: uuid }).strict()),
  "cai.teams.15.roster_carry_over_preview": contract(
    z.object({ club_id: uuid, team_season_id: uuid, source_season_id: uuid }).strict(),
    z.array(rosterPreviewEntryOutput),
  ),
  "cai.teams.16.roster_carry_over": contract(
    z.object({ club_id: uuid, team_season_id: uuid, source_season_id: uuid, member_ids: z.array(uuid).min(1) }).strict(),
    z.array(rosterEntryOutput),
  ),
  "cai.teams.17.competition_list": contract(entityContext("team_season_id"), z.array(competitionOutput)),
  "cai.teams.18.competition_create": contract(
    z.object({ club_id: uuid, team_season_id: uuid, competition: competitionCreate }).strict(),
    competitionOutput,
  ),
  "cai.teams.19.competition_update": contract(
    z.object({ club_id: uuid, competition_id: uuid, changes: competitionPatch }).strict(),
    competitionOutput,
  ),
  "cai.teams.20.competition_delete": contract(entityContext("competition_id"), z.object({ deleted: z.literal(true), competition_id: uuid }).strict()),
  "cai.teams.21.ical_list": contract(entityContext("team_season_id"), z.array(icalSubscriptionOutput)),
  "cai.teams.22.ical_create": contract(
    z.object({ club_id: uuid, team_season_id: uuid, url: z.string().url().max(2_048) }).strict(),
    icalSubscriptionOutput,
  ),
  "cai.teams.23.ical_preview": contract(entityContext("subscription_id"), activationPreviewOutput),
  "cai.teams.24.ical_activate": contract(
    z.object({
      club_id: uuid,
      subscription_id: uuid,
      preview_token: z.string().min(1).max(500),
      mappings: z.record(z.string(), z.string()).optional(),
    }).strict(),
    icalSubscriptionOutput,
  ),
  "cai.teams.25.ical_deactivate": contract(entityContext("subscription_id"), icalSubscriptionOutput),
  "cai.teams.26.sync_now": contract(entityContext("subscription_id"), syncRunOutput),
  "cai.teams.27.sync_runs": contract(
    z.object({
      club_id: uuid,
      subscription_id: uuid,
      limit: z.number().int().min(1).max(100).default(20),
      offset: z.number().int().min(0).default(0),
    }).strict(),
    z.array(syncRunOutput),
  ),
  "cai.teams.28.clarification_list": contract(entityContext("team_season_id"), z.array(clarificationOutput)),
  "cai.teams.29.clarification_resolve": contract(
    z.object({ club_id: uuid, clarification_id: uuid, resolution: clarificationResolution }).strict(),
    clarificationResolveOutput,
  ),
  "cai.teams.30.termin_list": contract(entityContext("team_season_id"), z.array(seasonEventOutput)),
  "cai.teams.31.termin_create": contract(
    z.object({ club_id: uuid, team_season_id: uuid, termin: terminInput }).strict(),
    terminOutput,
  ),
  "cai.teams.32.termin_update": contract(
    z.object({ club_id: uuid, team_season_id: uuid, event_id: uuid, termin: terminUpdateInput }).strict(),
    terminOutput,
  ),
  "cai.teams.33.sync_duplicates": contract(entityContext("subscription_id"), duplicatePlanOutput),
  "cai.teams.34.sync_duplicates_cleanup": contract(entityContext("subscription_id"), duplicateCleanupOutput),

  "cai.role.01.list": contract(clubContext, z.array(roleOutput)),
  "cai.role.02.show": contract(entityContext("role_id"), roleOutput),
  "cai.role.03.create": contract(z.object({ club_id: uuid, role: z.object({ name: shortText, description: optionalText }).strict() }).strict(), roleOutput),
  "cai.role.04.update": contract(z.object({ club_id: uuid, role_id: uuid, changes: z.object({ name: shortText.optional(), description: optionalText }).strict().refine((value) => Object.keys(value).length > 0) }).strict(), roleOutput),
  "cai.role.05.delete": contract(entityContext("role_id"), deleted),
  "cai.role.06.permission_defs": contract(clubContext, z.array(permissionDefinitionOutput)),
  "cai.role.07.permission_set": contract(z.object({ club_id: uuid, role_id: uuid, permission_key: nonEmpty, allowed: z.boolean() }).strict(), permissionMatrixOutput),
  "cai.role.08.permissions_show_apply": contract(z.discriminatedUnion("operation", [
    z.object({ operation: z.literal("show"), club_id: uuid, role_id: uuid }).strict(),
    z.object({ operation: z.literal("apply"), club_id: uuid, role_id: uuid, values: z.array(permissionValue).min(1), replace: z.boolean().default(false) }).strict(),
  ]), z.discriminatedUnion("operation", [
    z.object({ operation: z.literal("show"), permissions: z.array(permissionOutput) }).strict(),
    z.object({ operation: z.literal("apply"), result: permissionMatrixOutput }).strict(),
  ])),
  "cai.role.09.assign": contract(z.object({ club_id: uuid, member_id: uuid, role_id: uuid, scope: z.enum(["club", "department"]), department_id: uuid.nullable().optional() }).strict().superRefine((value, ctx) => {
    if (value.scope === "department" && !value.department_id) ctx.addIssue({ code: "custom", message: "department_id ist erforderlich." });
    if (value.scope === "club" && value.department_id) ctx.addIssue({ code: "custom", message: "department_id ist bei Club-Scope nicht erlaubt." });
  }), assignmentOutput),
  "cai.role.10.unassign": contract(entityContext("assignment_id"), deleted),
  "cai.role.11.assignments": contract(z.object({ club_id: uuid, selector: z.discriminatedUnion("type", [
    z.object({ type: z.literal("club") }).strict(),
    z.object({ type: z.literal("role"), role_id: uuid }).strict(),
    z.object({ type: z.literal("member"), member_id: uuid }).strict(),
    z.object({ type: z.literal("department"), department_id: uuid }).strict(),
  ]) }).strict(), z.array(assignmentOutput)),
  "cai.role.12.position_link": contract(z.object({ club_id: uuid, position_id: uuid, role_id: uuid, department_id: uuid.nullable().optional() }).strict(), positionRoleOutput),
  "cai.role.13.position_unlink": contract(entityContext("assignment_id"), deleted),
  "cai.role.14.position_list": contract(entityContext("position_id"), z.array(positionRoleOutput)),
  "cai.role.15.effective": contract(z.object({ club_id: uuid, department_id: uuid.optional() }).strict(), z.object({ club_id: uuid, department_id: uuid.nullable(), permissions: z.array(permissionOutput) }).strict()),
  "cai.feedback.01.create": contract(feedbackCreate, feedbackOutput),
  "cai.feedback.02.list": contract(clubContext, z.array(feedbackOutput)),
  "cai.chronicle.01.backfill": contract(clubContext, chronicleBackfillOutput),
  "cai.persona.01.create": contract(z.object({ club_id: uuid, first_name: z.string().trim().min(1).max(60), last_name: z.string().trim().min(1).max(60).optional(), client_secret_hash: personaSecretHash }).strict(), personaCreated),
  "cai.persona.02.list": contract(personaClubContext, z.array(personaItem).max(500)),
  "cai.persona.03.delete": contract(personaClubContext.extend({ user_id: uuid }).strict(), deleted),
  "cai.persona.04.found_club": contract(z.object({
    club_id: uuid,
    first_name: z.string().trim().min(1).max(60),
    last_name: z.string().trim().min(1).max(60).optional(),
    club_name: z.string().trim().min(3).max(120),
    club_slug: z.string().trim().regex(/^test-[a-z0-9-]{2,60}$/u).optional(),
    client_secret_hash: personaSecretHash,
  }).strict(), personaFoundedClub),
  "cai.persona.05.password": contract(
    z.object({ club_id: uuid, user_id: uuid, password_hash: z.string().regex(PERSONA_PASSWORD_HASH) }).strict(),
    z.object({ user_id: uuid, password_set_at: z.string().max(64) }).strip(),
  ),
  "cai.persona.06.reissue": contract(
    z.object({ club_id: uuid, user_id: uuid, client_secret_hash: personaSecretHash, founded_club_id: uuid.optional() }).strict(),
    personaReissued,
  ),
  // dev-personas-kennwort v2 § B.1, § C.2, § C.4: the auth-service checks the range of the day (422).
  "cai.persona.07.birthdate": contract(
    z.object({ club_id: uuid, user_id: uuid, birthdate: z.string().regex(PERSONA_BIRTHDATE).nullable() }).strict(),
    // v2.1 § 2.15 Nr. 3: the answer says only whether a day is set.
    z.object({ user_id: uuid, birthdate_set: z.boolean() }).strict(),
  ),
  "cai.persona.08.club_join": contract(
    z.object({ club_id: uuid, user_id: uuid, target_club_id: uuid }).strict(),
    z.object({ user_id: uuid, club_id: uuid, member_id: z.string().max(64) }).strip(),
  ),
  "cai.persona.09.club_leave": contract(
    z.object({ club_id: uuid, user_id: uuid, target_club_id: uuid }).strict(),
    z.object({ left: z.literal(true), user_id: uuid, club_id: uuid }).strict(),
  ),
  "cai.profile.01.show": contract(clubContext, profileShowOutput),
  "cai.profile.02.design_update": contract(z.object({ club_id: uuid, design: profileDesign }).strict(), z.object({ user_id: uuid, design: profileDesign }).strict()),
  "cai.profile.03.header_upload": contract(profileHeaderUpload, ASYNC_JOB_HANDLE_SCHEMA),
  "cai.profile.04.header_remove": contract(clubContext, z.object({ removed: z.number().int().nonnegative() }).strip()),
  "cai.follow.01.request": contract(entityContext("user_id"), followOutput),
  "cai.follow.02.unfollow": contract(entityContext("user_id"), z.object({ unfollowed: z.literal(true), user_id: uuid }).strict()),
  "cai.follow.03.status": contract(entityContext("user_id"), followStatusOutput),
  "cai.follow.04.requests": contract(followListInput, z.array(followRequestOutput).max(200)),
  "cai.follow.05.requests_sent": contract(followListInput, z.array(followRequestOutput).max(200)),
  "cai.follow.06.accept": contract(entityContext("follower_id"), followOutput),
  "cai.follow.07.reject": contract(entityContext("follower_id"), z.object({ rejected: z.literal(true), follower_id: uuid }).strict()),
  "cai.follow.08.follower_remove": contract(entityContext("follower_id"), z.object({ removed: z.literal(true), follower_id: uuid }).strict()),
  "cai.follow.09.followers": contract(followUserListInput, z.array(followOutput).max(200)),
  "cai.follow.10.following": contract(followUserListInput, z.array(followOutput).max(200)),
  "cai.notification.01.inbox": contract(notificationInboxInput, z.array(notificationOutput).max(200)),
});
