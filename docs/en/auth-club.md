---
id: auth-club
kategorie: thema
domaenen: [login, logout, whoami, action, club, feedback, chronicle, profile, persona, follow, notification]
stichwoerter: [login, sign-in, club, scopes, permissions, machine-grant, automation, ci, feedback, wish, chronicle, profile, header-image, persona, test-account, follow, follow-request, notification]
---

# Sign-in and club context

## Purpose

Before any work with the CLI, a sign-in is established and the club context
is checked. This article covers signing in, signing out, checking identity,
the available actions, and reading and changing the club profile, settings,
departments and design.

## Requirements and permissions

Sign in with `comvenio login`; which actions your club has enabled and which
scopes they need is shown by `comvenio action list --json`.

A valid sign-in is required for every further command. The sign-in only
decides *that* someone is signed in; *what* is allowed follows from the
requested scopes and additionally from the role in the club. Write steps on
the club profile or settings need the permission to manage club settings.

## Workflows

### Installing the CLI

The CLI is source-available and is built from the public repository; there
is no npm package. You need `git` and [Bun](https://bun.sh).

```bash
git clone https://github.com/TES-Factory/comvenio-cli.git
cd comvenio-cli
bun install
bun run build
mkdir -p ~/.local/bin && mv comvenio ~/.local/bin/
comvenio help
```

`bun run build` creates a standalone file `comvenio` (`comvenio.exe` on
Windows) that runs without Bun; its folder must be on your search path
(`PATH`). To update: run `git pull` in the folder, repeat `bun install` and
`bun run build`, and replace the file. `comvenio --version` names the build
date and commit (for example `0.1.0+2026-09-29.abc1234`); if `comvenio help`
shows no list of topics, an outdated version is installed.

### Signing in

```bash
comvenio login
comvenio login --scopes club.read,event.read --json
comvenio login --scopes club.read,role.read.self,member.read.basic,team.read,event.read,task.read --json
```

`login` opens the system browser and signs in through an open,
PKCE-protected OAuth flow. Without `--scopes`, `login` requests all scopes;
what is actually allowed continues to be decided by the roles in the club.
`--scopes` deliberately restricts the sign-in, for example to read-only
access: read-only scopes end in `.read` (the third example above). Which
scopes an action needs is listed under "Commands and actions" in every topic.

All scopes: `public.read`, `club.read`, `club.write`, `member.read.basic`, `member.read.details`, `member.write`, `team.read`, `team.write`, `role.read.self`, `role.write`, `event.read`, `event.write`, `booking.read`, `booking.write`, `object.read`, `object.write`, `content.read`, `content.write`, `task.read`, `task.write`, `supply.read`, `supply.write`, `meeting.read`, `meeting.write`, `sponsor.read`, `sponsor.write`, `finance.read`, `finance.write`, `files.read`, `files.write`, `files.export`, `files.import`, `admin.write`, `connector.grants`.

Credentials are not stored in the open in the CLI state: on Windows the
operating system's credential store protects the entry for the current
user, on macOS the keychain, on Linux the respective secret service. The
file `~/.comvenio-cli-state.json` only contains non-secret details such as
environment, club, client id and scopes. Before storing, the club actually
bound to the sign-in is verified.

Options:

| Flag | Meaning |
|---|---|
| `--scopes <csv>` | restrict the sign-in to these scopes (without: all) |
| `--json` | machine-readable output |

The file `~/.comvenio-cli-state.json` must, as a matter of principle, never
be committed, logged or printed in a response.

### A second sign-in in its own profile

A profile holds exactly one sign-in. Running `comvenio login` again in the
same profile replaces it, also when switching the environment
(`--env prod` → `--env dev`) or the club. If you need two sign-ins side by
side, for example auditor and treasurer (four-eyes approval) or PROD and DEV,
choose a second profile with the environment variable `COMVENIO_CLI_PROFILE`:

```powershell
# PowerShell: only in this window
$env:COMVENIO_CLI_PROFILE = "dev"
comvenio login --env dev
comvenio whoami
```

```bash
# Bash: for a single command or the whole shell
COMVENIO_CLI_PROFILE=dev comvenio login --env dev
export COMVENIO_CLI_PROFILE=dev
comvenio whoami
```

Each profile has its own state file `~/.comvenio-cli-state.<profile>.json`
and its own credential store entry: on Windows the file
`%APPDATA%\Comvenio\cli-oauth.<profile>.dpapi`, on macOS and Linux an entry of
the service `comvenio-cli-oauth` with the profile name as account. Without
the variable (or empty) the profile `default` applies, with the previous
locations `~/.comvenio-cli-state.json` and `cli-oauth.dpapi`. A sign-in in
another profile leaves it untouched.

Allowed are lower-case letters, digits and hyphen, at most 32 characters,
starting with a letter or digit. Any other value stops with
"COMVENIO_CLI_PROFILE ist ungültig: …".

A script that writes can bind every call to one counterpart:
`COMVENIO_EXPECT_CONNECTOR` names the connector address as
`comvenio whoami --json` shows it under `connectorUrl` (for example
`https://mcpdev.comvenio.app/cli`), `COMVENIO_EXPECT_CLUB` the club. The call
checks both against the sign-in it loaded itself and stops without calling
when that names another address (also another port or scheme) or another
club — for example after a new `comvenio login` in the middle of a run.

### Signing in without a browser (machine grant)

Scripts, CI runs and servers do not sign in through the browser but with a
machine grant of the club. A club admin with the permission to manage club
settings creates it in the web app under club settings → "Automation": a
name, a few scopes and an expiry of 30, 90 or 365 days. Client id
(`cvg_client_…`) and secret (`cvgs_…`) are shown exactly once.

```bash
export COMVENIO_CLIENT_ID=cvg_client_…
export COMVENIO_CLIENT_SECRET=cvgs_…
comvenio whoami --json
comvenio action list --json
```

When both variables are set, `whoami` and `action list|call|confirm` use them
to get short-lived access and keep it in memory only; nothing is written to
the file `~/.comvenio-cli-state.json` or to the credential store, and the
variables take precedence over a stored sign-in. The secret is never accepted
as an argument, because it would end up in the shell history; in CI it
belongs in the protected secrets of the run. A grant for the test
environment additionally needs `COMVENIO_ENV=dev` (default: `prod`).

The grant acts with the rights of the person who created it and never with
more than its scopes; if that person loses rights, the grant loses them too.
`admin.write`, `role.write`, `connector.grants` and `member.read.details` are
blocked for machine grants. Critical actions still require the second step
`action confirm`. The other commands without an action do not run with a
machine grant.

If a grant has been revoked or has expired, or its secret was renewed, the
CLI reports `AUTH_REQUIRED`; if one of the two variables is missing, the
message names it.

### Working with actions

```bash
comvenio action list --json
comvenio action call cai.event.01.list \
  --input '{"range":{"from":"2026-07-24","to":"2026-08-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true}}' \
  --json
```

`action list` only returns actions that are actually visible for the current
sign-in, club, scopes and current permissions. Action id and input schema
come from the server-side contract of the respective action. Write actions
receive replay protection; critical changes additionally require
`action confirm` with a short-lived preview. Club, user identity and scopes
cannot be overridden through the input — `club_id` therefore never belongs
in `--input`.

### Connecting an AI assistant (connector)

Claude, ChatGPT and other assistants with MCP support work with Comvenio
directly, without the CLI. In the assistant, add a custom connector
("Custom connector" or "Add connector") with the address
`https://mcp.comvenio.app/mcp`; the assistant then opens the Comvenio
sign-in in the browser, where you choose your club and confirm the requested
scopes. The connector uses the same actions, scopes and confirmations as the
CLI; club and rights come from this sign-in and your role in the club. The
customer help (`comvenio_hilfe`) is available there even without signing in.
To disconnect: remove the connector in the assistant.

### Checking identity

```bash
comvenio whoami --json
```

The output includes, among other fields, user id, email, name, club id and
environment. During a brief outage of identity verification, `whoami` may
show cached identity fields; an expired or missing sign-in is still reported
correctly regardless.

### Signing out

```bash
comvenio logout --json
```

`logout` revokes the sign-in on the server and then removes the local
credential entry. If the server-side revocation temporarily fails, a warning
is shown; the local sign-in is removed anyway.

### Reading club information

Not yet available as an action — do this in the web app. It shows name,
short name, address, email, phone, website and founding date of the club.

### Checking public club bodies and legal information

Not yet available as an action — do this in the web app. It shows released
club bodies with their positions and the club's public legal notice details.

### Changing club profile and settings

```bash
comvenio action call cai.club.03.settings --input '{}' --json
comvenio action call cai.club.02.update \
  --input '{"changes":{"name":"New club name"}}' \
  --json
comvenio action call cai.club.04.settings_update \
  --input '{"settings":{"notification_settings":{"notification_frequency":"weekly"}}}' \
  --json
```

`cai.club.02.update` submits a partial profile record in `changes`. Valid
fields include name, description, address, city, postal code, country,
state, phone number, email, website, founding date, social media addresses,
default language, default timezone and the responsible person.
`cai.club.04.settings_update` performs a field-by-field merge in `settings`
for these areas: `organization_type`, `design_settings`, `features`,
`homepage_config`, `privacy_settings`, `contact_info`, `seo_settings`,
`notification_settings` and `locale_settings`.

### Managing departments

```bash
comvenio action call cai.club.06.department_list --input '{}' --json
comvenio action call cai.club.06.department_list --input '{"tree":true}' --json
comvenio action call cai.club.07.department_show \
  --input '{"department_id":"<department-id>"}' \
  --json
comvenio action call cai.club.08.department_add \
  --input '{"department":{"name":"Dart","description":"Dart department","slug":"dart","color_theme_1":"#123456","parent_department_id":null,"is_default":false}}' \
  --json
comvenio action call cai.club.09.department_update \
  --input '{"department_id":"<department-id>","changes":{"name":"Dart"}}' \
  --json
```

When updating, the responsible person and a new parent department are also
allowed. The club is taken from the active sign-in context when creating.

Deleting is critical and runs through a preview and confirmation:

```bash
comvenio action call cai.club.10.department_delete \
  --input '{"department_id":"<department-id>"}' \
  --json
# the response contains preview_id and confirmation_token
comvenio action confirm \
  --preview-id <preview-id> \
  --confirmation-token=<token> \
  --idempotency-key <key>
```

### Org chart: maintaining positions

The positions of the club (such as chair, treasurer, secretary) are the basis
of the org chart on the club homepage. Every member may read them; creating,
changing and deleting needs the right to manage the club's areas.

```bash
comvenio action call cai.club.32.position_list --input '{}' --json
comvenio action call cai.club.33.position_create   --input '{"position":{"name":"Treasurer","description":"Keeps the club accounts","max_count":1,"order_index":2}}'   --json
comvenio action call cai.club.34.position_update   --input '{"position_id":"<position-id>","changes":{"order_index":1}}'   --json
```

A position can belong to an organ (`group_id`) and a department
(`department_id`); both must belong to your own club. `max_count` limits how
many people hold the position. The club's default position can be neither
changed nor deleted. Deleting is critical and runs through preview and
confirmation:

```bash
comvenio action call cai.club.35.position_delete   --input '{"position_id":"<position-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <key> --json
```

### Messenger: channels and messages

Read the club's channels in the messenger, create a new channel, read the
messages of a channel and write a message. Direct messages between two people
do not appear here. Which channels you see and where you may write is decided,
as in the app, by your rights in the club and in the channel.

```bash
comvenio action call cai.club.36.channel_list --input '{}' --json
comvenio action call cai.club.38.message_list   --input '{"channel_id":"<channel-id>","limit":20}' --json
```

A page holds at most 100 messages, newest first; use `cursor` from the answer
and `direction` (`before` or `after`) to page on. Each message says with `own`
whether you wrote it; who wrote the others is shown in the app. Mentions of
people appear as `@Erwähnung`. Direct messages and personal chats can be
neither read nor written here; nothing is sent in channels where you may only
read.

Creating a channel and sending a message are critical, because other members
see them and may be notified:

```bash
comvenio action call cai.club.37.channel_create   --input '{"channel":{"name":"Festival committee","description":"Summer festival planning","channel_type":"group","visibility":"member"}}'   --json
comvenio action call cai.club.39.message_post   --input '{"channel_id":"<channel-id>","content":"Hello everyone, meeting on Friday at 7 pm."}'   --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <key> --json
```

`channel_type` is `group` (everyone writes) or `announcement`; `visibility` is
`public`, `member` (default), `department` (then with `department_id`) or
`private`.

### Setting the club design

`cai.club.05.design` merges the design settings in `design_settings`: fields
left out are kept. The full set of fields — colors, font, spacing, custom
CSS, header — is in the schema:
`comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"design"}'`.

```bash
comvenio action call cai.club.05.design \
  --input '{"design_settings":{"homepage_theme":"modern","homepage_template":"flex","primary_color":"#123456","accent_color":"#e7b23c"}}' \
  --json
```

Fonts for web and app are set by the font roles in `tokens.type`:
`source: plattform` for the families of the font pairs (Merriweather, Lato,
Oswald, Open Sans, Nunito, Montserrat, Source Sans 3), `source: system` for
`serif`, `sans-serif` or `system-ui`, `source: verein` for an uploaded club
font with a `font_id` from `design_settings.fonts`. The app loads club fonts
as TTF only.

```bash
comvenio action call cai.club.05.design \
  --input '{"design_settings":{"tokens":{"type":{"heading":{"family":"Merriweather","source":"plattform","weight":700},"body":{"family":"Lato","source":"plattform"}}}}}' \
  --json
```

### Uploading a club font

`cai.club.15.font_upload` uploads a font of your own (TTF or WOFF2, at most
2 MB, with a licence note) and registers it in `design_settings.fonts`. The
answer names the `font_id`; use it in `tokens.type` with `source: verein`. A
font of the same family is replaced, and roles that used it point to the new
file; a new family is added, and the number of families is not limited. The app loads TTF only.
`cai.club.03.settings` lists roles whose font is missing from the register in
`design_settings.font_hinweise`.

```bash
comvenio action call cai.club.15.font_upload \
  --file ./JagaSerif.ttf \
  --input '{"club_id":"<club-id>","family":"Jaga Serif","lizenz":"SIL OFL 1.1"}' \
  --json
```

Before an upload without a cut, the job checks whether an event page or a
design theme uses the current font of the same family. If so, it stops with
`CONFLICT` before the file is consumed: the page would lose its font, because
the family would get a new id. Upload it as a cut instead (`weight` and
`style`); the family then keeps its id.

### Releasing club data for Comvenio Studio

A club can allow Comvenio Studio (a TES product) to read chosen sources of its
public data for one Studio space (contract `club-data-read` v1 § 4). All three
actions need the club-wide right `manage_club_settings` as a real club role; a
right only in a department or operator access is not enough.

- `cai.club.42.studio_share_get` shows the active release, the last ended ones
  and the snapshot proofs.
- `cai.club.43.studio_share_set` grants or changes the release: space id
  `studio_space_id` (shown in Comvenio Studio in the club's space), sources
  `sources` out of `club_profile`, `events`, `event`, `program`, `areas`,
  `festival_head`, `travel`, `faq`, `sponsors`, `menu`, `news` and an optional
  purpose `note` (at most 200 characters, no personal data). Other sources for
  the same space replace the release; another space revokes the current one and
  starts a new one.
- `cai.club.44.studio_share_revoke` revokes the active release.

Granting, changing and revoking first return a preview naming recipient,
sources, scope, copies and revocation. Only `comvenio action confirm` makes it
effective. If the release changed since the preview, the confirmation sends
nothing (`CONFLICT` `share_changed`).

```bash
comvenio action call cai.club.42.studio_share_get --json
comvenio action call cai.club.43.studio_share_set   --input '{"studio_space_id":"<space>","sources":["events","program"]}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <key> --json
comvenio action call cai.club.44.studio_share_revoke --json
```

### Allowing the sign-in with Comvenio for Comvenio Studio

Members aged 18 or over can sign in to Comvenio Studio with their Comvenio
account and decide themselves whether Comvenio passes their membership (name and
id of the club) to Comvenio Studio. The club board has to allow this once;
without it the club stays invisible there (contract `comvenio-sign-in` v3 § 4.9,
age limit v4 § 1). All three actions need the club-wide right `manage_club_settings` as a real club
role, reading included.
The three actions are released on DEV only until the sign-in with Comvenio (v3)
goes to PROD; on PROD the connector does not know them yet.

- `cai.club.45.studio_sign_in_permission_get` shows the active permission, the
  last 20 revoked ones and the current text for the board (`notice`, version
  `verein-2`, with its hash).
- `cai.club.46.studio_sign_in_permission_set` allows the sign-in. There is no
  input besides `club_id`: the confirmation binds to the hash of the text the
  preview named. If the permission is already active, nothing changes.
- `cai.club.47.studio_sign_in_permission_revoke` revokes the permission; no new
  sign-in passes the club on afterwards.

Allowing and revoking first return a preview. The preview of the permission shows
the text `verein-2` paragraph by paragraph, word for word, as far as it fits; read
the complete text beforehand with `cai.club.45.studio_sign_in_permission_get`
(`notice.paragraphs`). If the text or the state changed since the preview, the
confirmation sends nothing (`CONFLICT` `notice_outdated` or `permission_conflict`).
Whether the club may allow this and how it informs its members is the club's
responsibility.

```bash
comvenio action call cai.club.45.studio_sign_in_permission_get --json
comvenio action call cai.club.46.studio_sign_in_permission_set --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <key> --json
comvenio action call cai.club.47.studio_sign_in_permission_revoke --json
```

### Reading, checking and disconnecting Instagram connections (DEV only)

`cai.club.48.social_connections` shows the Instagram accounts through which the
club can publish posts about its events. It needs the right
`manage_club_settings`. Connecting is not possible in the CLI: a person signs in
to Instagram in the browser for this.

- `list` names all connections of the club, also ended ones: `id`,
  `instagram_username`, `status` (`active` or `inactive`), `lock_reason` (why it
  ended), `created_at` and `access_expires_at` (until when the access is valid).
  `available: false` means that connecting is not switched on in this
  environment.
- `check` asks Instagram whether the account is still released for Comvenio.
  `connection_ok: false` names the reason in `lock_reason`; if the access is
  invalid, Comvenio ends the connection. If Instagram cannot be reached, nothing
  changes (`social_instagram_unavailable`).
- `disconnect` (with confirmation) ends the connection. Planned posts are locked
  (`locked_publications` gives the number); posts already published stay on
  Instagram.

```bash
comvenio action call cai.club.48.social_connections --input '{"operation":"list"}' --json
comvenio action call cai.club.48.social_connections --input '{"operation":"check","connection_id":"<connection-id>"}' --json
comvenio action call cai.club.48.social_connections --input '{"operation":"disconnect","connection_id":"<connection-id>"}' --json
```

### Removing a club font

`cai.club.40.font_remove` takes one family out of `design_settings.fonts`. The
call first returns a preview; the font is removed only with `comvenio action
confirm`. It is refused with `CONFLICT` while a font role in `tokens.type`, an
event page or a design theme uses the family; the message names the places.
Switch those to another font first (the role with `cai.club.05.design`), then
remove it. The font files stay stored and publicly retrievable and remain in
the club's file list. The family can be registered again with them or uploaded
anew. Single cuts cannot be removed yet.

```bash
comvenio action call cai.club.40.font_remove   --input '{"font_id":"<font-id>"}'   --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <key> --json
```

A font list without a registered family sent through `cai.club.04` or
`cai.club.05` is refused (`CONFLICT`): always send the complete list from
`cai.club.03.settings` to change it, and use this action to remove a family.

Before every design change, use the homepage preview and check afterward.
The complete workflow for the public page is in the club homepage article.

### Maintaining the club logo

Not yet available as an action — do this in the web app. The most recently
uploaded logo there takes effect immediately everywhere the platform shows
the club logo: homepage header, image widget with the club logo as source,
club selection.

### Sending feedback to Comvenio

Errors, improvements and wishes go straight to the Comvenio team — like
"Give feedback" in the web app and the app. The kind is `ERROR`,
`IMPROVEMENT`, `WISHLIST` or `FEEDBACK`; the subject is optional (at most
200 characters). The call returns a preview; it is sent only with `comvenio
action confirm`. The CLI notes which AI assistant and which CLI version the
feedback came through; neither the club nor any person is sent along. Read
your own feedback with its state and the team's answer with `cai.feedback.02.list`.

### Chronicle backfill (platform admins only)

`cai.chronicle.01.backfill` adds to people's chronicles what the clubs keep in
their member records: memberships, honors and positions. It runs across all
clubs and is therefore open only to the `MasterAdmin` role; everyone else gets
`FORBIDDEN`. It only creates missing entries, so a second run changes nothing.
The call returns a preview; it starts only with `comvenio action confirm`. The
answer carries counts only (`members`, `created`, `updated`, `failed`, `users`). A second run
corrects title and date of the entries the backfill created itself.

### Test personas (development environment only)

On the development environment a club admin creates test personas: an account,
a membership with the member role and a machine grant that acts as that person.
The persona commands always work against the fixed development environment,
whatever the sign-in, a profile or a variable says; the admin's sign-in must
come from `comvenio login --env dev`, otherwise nothing is sent. With
`COMVENIO_CLIENT_ID` or `COMVENIO_CLIENT_SECRET` set, `create`, `found-club`,
`delete` and `forget` refuse (`PERSONA_MACHINE_GRANT_SET`);
`COMVENIO_EXPECT_CLUB` binds them to the expected club.

```bash
comvenio persona create --first-name Gast --json
comvenio persona found-club --first-name Gast --club-name "FEST-SIM Verein" --yes --json
comvenio persona reissue --persona <user_id> --yes --json  # issue the access anew (another machine)
comvenio persona password --persona <user_id> --json
comvenio persona birthdate --persona <user_id> --date 2010-06-15 --json   # or --clear
comvenio persona join-club --persona <user_id> --club <club_id> --json
comvenio persona leave-club --persona <user_id> --club <club_id> --yes --json
comvenio persona web-login --persona <user_id> --app <work-tree> --session <name>
comvenio persona web-logout --session <name>
comvenio persona delete --persona <user_id> --yes --json
comvenio persona forget --json
```

- **Secrets stay local.** The CLI creates the grant secret and the password
  itself and keeps both only in the operating system's key store (service
  `comvenio-cli-persona`, name `dev|<user_id>`). Creating sends only the
  SHA-256 of the secret, setting the password only its bcrypt hash. No output
  shows a secret or password. Without a key store the CLI stores nothing, not
  in a file either.
- **Issue the access anew.** `persona reissue` revokes the persona's access and
  issues a new one for the same persona, for a second machine or after a lost
  key store (only with `--yes`, with a preview). The new secret is first stored
  as a pending entry (`dev|reissue|<user_id>`); when the outcome is unclear
  (`PERSONA_REISSUE_UNKNOWN`, `PERSONA_REISSUE_RATE`), repeat the same command
  later, it takes the same secret. The password is then unknown on this machine:
  run `persona password`. Other machines lose their access; `persona forget`
  cleans up there.
- **Password.** `persona password` signs in with the persona's grant and sets a
  new random password. If the outcome is unknown (`OUTCOME_UNKNOWN`), run it
  again; until then `web-login` refuses.
- **Birthdate and test family** (contract dev-personas-kennwort v2 § E, DEV only).
  `persona birthdate`, `persona join-club` and `persona leave-club` run like
  `persona password` on the persona's grant from the key store and check that the
  token names exactly this persona. With `COMVENIO_AS_PERSONA` of another persona
  they stop with `PERSONA_ACT_AS_MISMATCH` before anything is read.
  - `birthdate --date YYYY-MM-DD` sets the birthdate (1900-01-01 to today),
    `--clear` removes it. Any other form gives `PERSONA_BIRTHDATE_INVALID`.
    The output is only `{user_id, birthdate_set}` (v2.1 § 2.15): the day appears
    in no output, no error message and no action result; it stays only in the
    shell history of the calling machine.
  - `join-club --club <club_id>` joins a club of the same test family (same
    founding origin, on the run's allow list, not the persona's own club); the
    persona becomes a member there, without a grant. Otherwise
    `PERSONA_FAMILY_ONLY`; an existing entry gives `PERSONA_MEMBER_CONFLICT`.
  - `leave-club --club <club_id>` shows only the preview without `--yes` and
    changes nothing; with `--yes` the persona leaves. From its own club:
    `PERSONA_HOME_CLUB`; without a membership `PERSONA_NOT_MEMBER`; if the club
    changed the membership (another role, department, position, photo):
    `PERSONA_MEMBERSHIP_CHANGED`, then the club's admin cleans up by hand.
  - The service's error codes reach the CLI unchanged as its error code
    (`PERSONA_SELF_ONLY`, `PERSONA_CLUB_NOT_ALLOWED`, `PERSONA_NOT_FOUND`, …),
    since v2.1 also `PERSONA_SCOPE_REQUIRED` (access without `club.write`; have an
    admin delete the persona), `PERSONA_NOT_ACTIVE` (no active access;
    `persona reissue` or `persona delete`) and `PERSONA_JOIN_UNFINISHED` (join
    stored but hidden; end it with `leave-club --yes`, then join again). Each
    message names the next step and no club (`docs/en/fehlerbilder.md`).
  - **Unknown outcome** (`OUTCOME_UNKNOWN` after 502/503, v2.1 § 2.13):
    `birthdate` can be repeated (the same value is harmless). Before joining
    again, first read the target club's member list; one entry per club and
    account is ensured, a repeat with an existing entry gives
    `PERSONA_MEMBER_CONFLICT`. Repeating `leave-club` after a success gives
    `PERSONA_NOT_MEMBER`, which means "already ended".
- **Deleting with family clubs.** `persona delete` first ends the memberships in
  clubs of the test family. `PERSONA_FOREIGN_MEMBERSHIP`: the persona is also a
  member outside the family; nothing was deleted, that club's admin ends the
  membership by hand, then `persona delete` again. `PERSONA_MEMBERSHIP_CHANGED`: a
  family membership was changed; access and account stay, after the cleanup the
  same command continues. Neither message names a club. Since v2.1:
  `PERSONA_DEPENDENTS_REMAIN` (a founding persona goes only after the personas
  it created in its test club; delete those first) and
  `PERSONA_BINDING_AMBIGUOUS` (accesses in more than one club; nothing changed,
  the platform's operators clean up by hand).
- **Browser sign-in.** `web-login` starts the web app from the work tree and a
  browser that reaches only the own machine and the development environment,
  and signs the persona in on the normal form ("stay signed in" off). The output
  names the CDP address on the own machine for a browser tool to take over. The
  command keeps running; when it ends (Ctrl+C or `web-logout`), the browser
  ends. If a `.env*` file of the work tree points the dev proxy elsewhere, it
  stops with `PERSONA_APP_NOT_DEV`. The password goes only to the sign-in of
  the development environment; if the web app tries to send it elsewhere, the
  send is blocked (`PERSONA_LOGIN_TARGET_NOT_DEV`). `web-login` needs Node and
  Chromium and runs from the CLI's source checkout (`bun link`); the standalone
  binary reports `PERSONA_BROWSER_UNAVAILABLE`. If the end of a session is not
  confirmed, its entry stays and `web-logout` can be run again.
- **Errors** name a fixed code (`PERSONA_…`) in the detail line, never the text
  of the browser or a server.
- `found-club` and `delete` need `--yes`; without it nothing is sent. `delete`
  removes the key store entry only once the deletion is confirmed. `forget`
  removes an entry only when the persona is no longer listed and its grant is
  refused; everything else stays as unverified.
- As actions: `cai.persona.01.create` and `cai.persona.04.found_club` require
  `client_secret_hash`, `cai.persona.02.list` shows the club's personas,
  `cai.persona.03.delete` revokes the grant, ends the membership and removes the
  account, `cai.persona.05.password` is set by the persona itself only,
  `cai.persona.06.reissue` issues a persona's access anew (with confirmation),
  `cai.persona.07.birthdate`, `cai.persona.08.club_join` and
  `cai.persona.09.club_leave` (with confirmation) act for the persona itself
  only; the target club is `target_club_id` there, because `club_id` is always the
  club of the sign-in.
  Personas exist only in approved clubs; on production the actions are absent.

**Acting as a persona.** With `COMVENIO_AS_PERSONA=<user_id>` every command acts
as that persona, for example `finance pair`, `finance key-status`, every finance
command (it unlocks first by itself) or `action call`.
The CLI reads the persona's grant and secret from the key store inside the
process and signs in with them on the fixed development environment; the secret
appears in no variable, argument or output, and no child process inherits it.
Redirects are not followed. A token not bound to the persona's club in the key
store is not taken (`PERSONA_CLUB_MISMATCH`). The persona has its own device
key, apart from the admin's and independent of the profile; `persona delete`
(once the deletion is confirmed) and `persona forget` remove it as well. Writing
actions go through the preview and `comvenio action confirm` as usual.

```bash
COMVENIO_AS_PERSONA=<user_id> comvenio finance pair --label "Persona Gast"
COMVENIO_AS_PERSONA=<user_id> comvenio action call cai.finance.01.plan_list --json
```

The command stops with a fixed code and sends nothing: without a key store entry
`PERSONA_NOT_IN_KEYCHAIN`; with `COMVENIO_ENV=prod`, a sign-in of the profile on
production or another `COMVENIO_EXPECT_CONNECTOR` `PERSONA_TARGET_NOT_DEV`; next
to `COMVENIO_CLIENT_ID` or `COMVENIO_CLIENT_SECRET` `PERSONA_ACT_AS_CONFLICT`;
with the variable set but empty `PERSONA_ACT_AS_EMPTY` (no fall back to the
admin's sign-in). `login`, `logout`, `found-club` and `forget` refuse with
`PERSONA_ACT_AS_CONFLICT` while `COMVENIO_AS_PERSONA` is set, before they touch
the stored sign-in. `password` and `web-login` refuse a different `--persona`
with `PERSONA_ACT_AS_MISMATCH` before they read the key store. With the variable
set, `create` and `delete` run as the founding persona (below).

**Founding persona in its own test club.** A persona that founded its club with
`persona found-club` is its founder there: its grant also carries `admin.write`
and `role.write` (`whoami` shows them), and the test club is active at once. With
`COMVENIO_AS_PERSONA=<founder>` it creates further personas as members of its
club, deletes them again and assigns roles. This holds only on the development
environment and only in the club it founded itself; the server checks both on
every call. Created personas are ordinary members without founder rights; each
sets its own password.

```bash
COMVENIO_AS_PERSONA=<founder> comvenio persona create --first-name Kassier --json
comvenio persona password --persona <new_user_id> --json
COMVENIO_AS_PERSONA=<founder> comvenio action call cai.role.09.assign --input '{"member_id":"<member-id>","role_id":"<role-id>","scope":"club"}' --json
COMVENIO_AS_PERSONA=<founder> comvenio persona delete --persona <new_user_id> --yes --json
```

- Without `admin.write` on the persona's token (no founding persona, or founded
  before this change) `create`/`delete` stop with `PERSONA_ACT_AS_NOT_FOUNDER`;
  only the sign-in was sent, no action.
- `delete` of the founding persona itself or with `--founded-club` refuses with
  `PERSONA_ACT_AS_CONFLICT`. `found-club` stays with people.
- In another club the server answers `PERMISSION_DENIED`
  (`PERSONA_FOUNDER_ONLY`).

### Design the header of your own profile

The header of the public profile shows a header image or, without one, a
colour with a pattern. The `cai.profile.*` actions always apply to the
signed-in person, never to anyone else — no club permission is needed.

- `cai.profile.01.show` shows design and header image (`design`,
  `header_image`; both `null` while nothing is set).
- `cai.profile.02.design_update` sets `farbe` (`#rrggbb`, `null` = the club's
  colour) and `muster` (`streifen`, `punkte` or `keins`).
- `cai.profile.03.header_upload` uploads a JPEG, PNG or WebP up to 10 MB with
  `--file` as the header image; it replaces the previous one. The sign-in also
  needs `files.import` and `files.write`.
- `cai.profile.04.header_remove` removes the header image (preview, then
  `comvenio action confirm`); the header shows colour and pattern again.

### Following and follow requests

Following a person starts as a follow request; the follow counts only once the
person accepts it. The `cai.follow.*` actions always apply to the signed-in
person — no club permission is needed. People are named by their id
(`user_id` or `follower_id`).

- `cai.follow.01.request` sends a follow request (`status` `pending`).
- `cai.follow.02.unfollow` withdraws an open request or unfollows (preview,
  then `comvenio action confirm`).
- `cai.follow.03.status` shows your state towards a person (`follow_status`
  `none`, `pending` or `accepted`) and their counts.
- `cai.follow.04.requests` lists open requests to you,
  `cai.follow.05.requests_sent` the ones you sent; `user` names id, first and
  last name of the other person.
- `cai.follow.06.accept` accepts a person's request; `cai.follow.07.reject`
  rejects it and `cai.follow.08.follower_remove` removes a follower (both with
  preview and confirmation).
- `cai.follow.09.followers` and `cai.follow.10.following` list the confirmed
  followers and followed people of a person.

Lists take `limit` (1–200) and `offset`. The service answers with clear
reasons, for example "Follow request already pending" when a request is
already open.

### Reading your own notifications

`cai.notification.01.inbox` shows your notifications, newest first — also
those without a club such as follow requests (`club_id` is `null` then). Each
entry names its topic (`kind`), `title`, `body`, `is_unread` and
`created_at`; for follow requests `data` carries the id and name of the other
person. `unread_only: true` returns unread ones only, `limit` (1–200)
caps the number.

## Examples

Sign in with restricted scopes, then check identity:

```bash
comvenio login --scopes club.read,event.read --json
comvenio whoami --json
```

Call an existing action with input:

```bash
comvenio action list --json
comvenio action call cai.event.01.list \
  --input '{"range":{"from":"2026-07-24","to":"2026-08-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true}}' \
  --json
```

Create a new department:

```bash
comvenio action call cai.club.08.department_add \
  --input '{"department":{"name":"Dart","description":"Dart department","slug":"dart","color_theme_1":"#123456","parent_department_id":null,"is_default":false}}' \
  --json
```

Send a wish to Comvenio (preview, then confirm) and read the answers:

```bash
comvenio action call cai.feedback.01.create \
  --input '{"feedback":{"kind":"WISHLIST","subject":"Yearly series","message":"Please allow series on existing templates."}}' \
  --json
comvenio action call cai.feedback.02.list --json
```

Header of your own profile: set the design, upload a header image, look at it:

```bash
comvenio action call cai.profile.02.design_update --input '{"design":{"farbe":"#1f5f3a","muster":"punkte"}}' --json
comvenio action call cai.profile.03.header_upload --file ./header.jpg --json
comvenio action call cai.profile.01.show --json
```

## Commands and actions

<!-- gen:docs befehle -->

**login**

- No action yet — this area works through the web app.

**logout**

- No action yet — this area works through the web app.

**whoami**

- `cai.whoami.01.whoami` — whoami (read) · Scopes: `club.read`

**action**

- No action yet — this area works through the web app.

**club**

- `cai.club.02.update` — update (change) · Scopes: `admin.write`
- `cai.club.03.settings` — settings (read) · Scopes: `club.read`
- `cai.club.04.settings_update` — settings-update (change) · Scopes: `admin.write`
- `cai.club.05.design` — design (change) · Scopes: `admin.write`
- `cai.club.06.department_list` — department-list (read) · Scopes: `club.read`
- `cai.club.07.department_show` — department-show (read) · Scopes: `club.read`
- `cai.club.08.department_add` — department-add (change) · Scopes: `admin.write`
- `cai.club.09.department_update` — department-update (change) · Scopes: `admin.write`
- `cai.club.10.department_delete` — department-delete (change with confirmation) · Scopes: `admin.write`
- `cai.club.13.forum_board_list` — forum-board-list (read) · Scopes: `club.read`
- `cai.club.14.forum_thread_list` — forum-thread-list (read) · Scopes: `club.read`
- `cai.club.15.font_upload` — font-upload (change) · Scopes: `club.read`, `admin.write`, `files.import`, `files.write`
- `cai.club.16.automation_list` — automation-list (read) · Scopes: `club.read`
- `cai.club.17.automation_options` — automation-options (read) · Scopes: `club.read`
- `cai.club.18.automation_show` — automation-show (read) · Scopes: `club.read`
- `cai.club.19.automation_runs` — automation-runs (read) · Scopes: `club.read`
- `cai.club.20.automation_create` — automation-create (change with confirmation) · Scopes: `club.write`
- `cai.club.21.automation_update` — automation-update (change with confirmation) · Scopes: `club.write`
- `cai.club.22.automation_pause` — automation-pause (change) · Scopes: `club.write`
- `cai.club.23.automation_resume` — automation-resume (change) · Scopes: `club.write`
- `cai.club.24.automation_run` — automation-run (change with confirmation) · Scopes: `club.write`
- `cai.club.25.automation_delete` — automation-delete (change with confirmation) · Scopes: `club.write`
- `cai.club.26.friendship_list` — friendship-list (read) · Scopes: `club.read`
- `cai.club.27.friendship_requests` — friendship-requests (read) · Scopes: `club.read`
- `cai.club.28.friendship_check` — friendship-check (read) · Scopes: `club.read`
- `cai.club.29.friendship_request` — friendship-request (change with confirmation) · Scopes: `club.write`
- `cai.club.30.friendship_respond` — friendship-respond (change with confirmation) · Scopes: `club.write`
- `cai.club.31.friendship_end` — friendship-end (change with confirmation) · Scopes: `club.write`
- `cai.club.32.position_list` — position-list (read) · Scopes: `club.read`
- `cai.club.33.position_create` — position-create (change) · Scopes: `admin.write`
- `cai.club.34.position_update` — position-update (change) · Scopes: `admin.write`
- `cai.club.35.position_delete` — position-delete (change with confirmation) · Scopes: `admin.write`
- `cai.club.36.channel_list` — channel-list (read) · Scopes: `club.read`
- `cai.club.37.channel_create` — channel-create (change with confirmation) · Scopes: `club.write`
- `cai.club.38.message_list` — message-list (read) · Scopes: `club.read`
- `cai.club.39.message_post` — message-post (change with confirmation) · Scopes: `club.write`
- `cai.club.40.font_remove` — font-remove (change with confirmation) · Scopes: `club.read`, `admin.write`
- `cai.club.41.event_copy_defaults` — list, set, reset (read, change, change with confirmation) · Scopes: `club.read`, `admin.write`
- `cai.club.42.studio_share_get` — studio-share-get (read) · Scopes: `club.read`
- `cai.club.43.studio_share_set` — studio-share-set (change with confirmation) · Scopes: `club.read`, `admin.write`
- `cai.club.44.studio_share_revoke` — studio-share-revoke (change with confirmation) · Scopes: `club.read`, `admin.write`
- `cai.club.45.studio_sign_in_permission_get` — studio-sign-in-permission-get (read) · Scopes: `club.read`
- `cai.club.46.studio_sign_in_permission_set` — studio-sign-in-permission-set (change with confirmation) · Scopes: `club.read`, `admin.write`
- `cai.club.47.studio_sign_in_permission_revoke` — studio-sign-in-permission-revoke (change with confirmation) · Scopes: `club.read`, `admin.write`
- `cai.club.48.social_connections` — list, check, disconnect (read, change, change with confirmation) · Scopes: `club.read`, `admin.write`

**feedback**

- `cai.feedback.01.create` — feedback create (change with confirmation) · Scopes: `club.write`
- `cai.feedback.02.list` — feedback list (read) · Scopes: `club.read`

**chronicle**

- `cai.chronicle.01.backfill` — chronicle backfill (change with confirmation) · Scopes: `admin.write`

**profile**

- `cai.profile.01.show` — profile show (read) · Scopes: `club.read`
- `cai.profile.02.design_update` — profile design (change) · Scopes: `club.write`
- `cai.profile.03.header_upload` — profile header-upload (change) · Scopes: `club.write`, `files.import`, `files.write`
- `cai.profile.04.header_remove` — profile header-remove (change with confirmation) · Scopes: `club.write`

**persona**

- `cai.persona.01.create` — persona create (change) · Scopes: `club.write`
- `cai.persona.02.list` — persona list (read) · Scopes: `club.read`
- `cai.persona.03.delete` — persona delete (change with confirmation) · Scopes: `club.write`
- `cai.persona.04.found_club` — persona found-club (change with confirmation) · Scopes: `club.write`
- `cai.persona.05.password` — persona password (change) · Scopes: `club.write`
- `cai.persona.06.reissue` — persona reissue (change with confirmation) · Scopes: `club.write`
- `cai.persona.07.birthdate` — persona birthdate (change) · Scopes: `club.write`
- `cai.persona.08.club_join` — persona join-club (change) · Scopes: `club.write`
- `cai.persona.09.club_leave` — persona leave-club (change with confirmation) · Scopes: `club.write`

**follow**

- `cai.follow.01.request` — follow request (change) · Scopes: `club.write`
- `cai.follow.02.unfollow` — follow unfollow (change with confirmation) · Scopes: `club.write`
- `cai.follow.03.status` — follow status (read) · Scopes: `club.read`
- `cai.follow.04.requests` — follow requests (read) · Scopes: `club.read`
- `cai.follow.05.requests_sent` — follow requests-sent (read) · Scopes: `club.read`
- `cai.follow.06.accept` — follow accept (change) · Scopes: `club.write`
- `cai.follow.07.reject` — follow reject (change with confirmation) · Scopes: `club.write`
- `cai.follow.08.follower_remove` — follow follower-remove (change with confirmation) · Scopes: `club.write`
- `cai.follow.09.followers` — follow followers (read) · Scopes: `club.read`
- `cai.follow.10.following` — follow following (read) · Scopes: `club.read`

**notification**

- `cai.notification.01.inbox` — notification inbox (read) · Scopes: `club.read`
<!-- /gen:docs -->

## Errors

- `AUTH_REQUIRED` — the sign-in has expired, was revoked, or is missing.
  With a machine grant: one of the variables `COMVENIO_CLIENT_ID` or
  `COMVENIO_CLIENT_SECRET` is missing (the message names it), or the grant
  was revoked, has expired or has a new secret.
  `comvenio help fehler AUTH_REQUIRED`.
- `SCOPE_REQUIRED` — the requested sign-in is missing the scope for this
  action; the next command shows the matching sign-in to repeat.
  `comvenio help fehler SCOPE_REQUIRED`.
- `PERMISSION_DENIED` — the scopes match, but the club role does not allow
  the action; an administrator of the club grants this permission.
  `comvenio help fehler PERMISSION_DENIED`.
- `VALIDATION_FAILED` — the input does not match the action's schema, for
  example a missing required field in `changes`, `settings` or
  `department`. `comvenio help fehler VALIDATION_FAILED`.
- `OUTCOME_UNKNOWN` — `action confirm` (for example on `department_delete`)
  ended with a timeout or server error; do not retry, check the current
  state first. `comvenio help fehler OUTCOME_UNKNOWN`.
- `USAGE_ERROR` — also a command the CLI no longer has; use the matching
  action instead. `comvenio help fehler USAGE_ERROR`.
- `CLUB_SELECTION_REQUIRED` — no club is assigned to the current connection.
  `comvenio help fehler CLUB_SELECTION_REQUIRED`.
- `ACTION_NOT_LISTED` — the action is currently not in the enabled list;
  right after a new release this can be temporary.
  `comvenio help fehler ACTION_NOT_LISTED`.
