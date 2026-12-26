---
id: plattformwerbung
kategorie: thema
domaenen: [advertising]
stichwoerter: [platform advertising, advertising, ad, advertising account, campaign, creative, offer]
---

# Platform advertising

## Purpose

A firm advertises with its own ad on the Comvenio start page. Here it runs this itself: view accounts, packages, campaigns and bookings, create and change an ad, submit, pause and resume it, cancel an offer or ask for a new one.

## Requirements and permissions

DEV only until Comvenio releases platform advertising.

- **Your own advertising account.** You create it in the advertising portal of the web app. Comvenio reviews it before you can create or submit an ad.
- **You are not acting as a private person.** You confirm this when you create the advertising account. An older account may lack the confirmation (`business_confirmed_at: null` in `cai.advertising.01.account_list`). It stays verified and running ads go on; before the next request you give it once in the advertising portal: open the ad there and submit it or request the new offer.
- **The actions act for you, not for a club.** You need no right in a club. Every action works only with advertising accounts you belong to.
- **Sign-in with `comvenio login`.** Reading needs the scope `club.read`, writing also needs `club.write`. When you sign in you choose a club you are a member of; it has no meaning for the advertising. If you are in no club, use the advertising portal in the web app.
- **Sponsors of a club** have no platform advertising, see [sponsoring.md](sponsoring.md).

## Workflows

### From the idea to the offer

1. View the advertising account: `cai.advertising.01.account_list`. `verification_state` says how far the review is: `new` (not reviewed yet), `verified`, `rejected` (with the reason in `verification_note`) or `changed` (to be reviewed again after a change). With `rejected` you change your details in the advertising portal of the web app, then Comvenio reviews it again.
2. Choose a package: `cai.advertising.02.package_list` shows the price (`price_cents`, net, plus VAT), the term in days, "up to" how many impressions (`included_impressions`) and how many categories the target group may have (`max_target_categories`).
3. Create the campaign: `cai.advertising.06.campaign_create` with name, wished package (`requested_package_id`), wished day (`requested_start_on`, a day from today on) and target group.
4. Create the creative: `cai.advertising.08.creative_create` with title (at most 80 characters), text (at most 200), link and, if you like, the label of the button (at most 30, otherwise "Mehr erfahren") and an image.
5. Submit: `cai.advertising.10.campaign_submit`. You first see a preview with package, price, term, content, target group and the rules; only `comvenio action confirm` submits.

Comvenio reviews the ad and sends you an offer. It is valid for 14 days. Until you pay, you cancel it free of charge; only the payment makes it binding.

### What belongs in an ad

- **Exactly one creative** per campaign.
- **Link:** starts with `https://` and names a domain, without credentials and without an IP address, at most 500 characters.
- **Image:** upload it in the advertising portal (JPEG, PNG or WebP up to 5 MB). The actions take only its identifier (`hero_image_file_id`), never an address; `null` removes the image. `cai.advertising.04.campaign_show` shows the identifier of an image already in use.
- **Not accepted:** alcohol, tobacco and vapes, gambling and sports betting, erotic content, weapons, parties and political causes, remedies with healing promises, loans and direct appeals to children to buy. Children and young people read along in the club.

### Target group

`targeting_config` has two fields. Empty means: all clubs.

- `categories`: `FUSSBALL`, `TENNIS`, `SCHWIMMEN`, `LEICHTATHLETIK`, `HANDBALL`, `BASKETBALL`, `VOLLEYBALL`, `GOLF`, `REITEN`, `TANZEN`, `KAMPFSPORT`, `TISCHTENNIS`, `BADMINTON`, `HOCKEY`, `RUGBY`, `KLETTERN`, `RADSPORT`, `MOTORSPORT`, `SKIFAHREN`, `SCHIESSEN`, `BOGENSCHIESSEN`, `SEGELN`, `RUDERN`, `TURNEN`, `BOXEN`, `RINGEN`, `MUSIK`, `THEATER`, `SCHACH`, `KUNST`, `LESEN`, `FOTOGRAFIE`. At most as many as the package allows.
- `postal_prefixes`: the first two or three digits of the postal code, at most 20 entries.

You change name, target group and wished day with `cai.advertising.07.campaign_update` without a new review. What you do not name stays: if you name only `categories`, the postal codes still count, and the other way round. An empty list (`[]`) empties the field. The answer shows the target group that counts from then on. The wished package is fixed with the offer.

### Changing an ad

`cai.advertising.09.creative_update` changes title, text, button, link or image. The preview says what the state of the ad makes of it:

| State (`status`) | What the change does |
|---|---|
| `draft` | Nothing else; submit the ad afterwards. |
| `rejected` | Submit the ad again afterwards. If it is already booked, the paid term keeps running. |
| `pending_review` | Comvenio reviews the new version. |
| `approved`, `scheduled`, `active`, `paused` | Comvenio reviews again. Until the approval the ad is not visible; the paid term keeps running. |
| `completed` | The ad becomes a draft again. |

If everything already stands in the ad like that, nothing changes and Comvenio does not review again. A paused ad stays paused after the approval until you resume it.

### Submitting again after a rejection

If Comvenio rejects a changed ad, its booking stays. `cai.advertising.10.campaign_submit` submits it again, and the preview says what applies:

- **Already paid:** Comvenio reviews only the content. Price and term stay, even if the package no longer exists; a running term is not extended.
- **Open offer:** it stays valid until its last day, at its price. The chosen package must still be offered.
- **Expired offer:** after the approval you ask for a new one with `cai.advertising.14.offer_request`.

### Pausing and resuming

`cai.advertising.11.campaign_pause` takes a running or scheduled ad off the start page. The term keeps running and nothing is refunded for it; that is why the preview comes first. `cai.advertising.12.campaign_resume` resumes it. If Comvenio has stopped the ad (`paused_by: platform`, reason in `pause_note`), only Comvenio resumes it.

### Cancelling an offer or asking for a new one

`cai.advertising.13.offer_cancel` cancels the open offer of a campaign. It costs nothing and the ad stays saved. After a payment this is no longer possible. If the ad is approved and the offer was cancelled or has expired, you ask for a new one with `cai.advertising.14.offer_request`; the ad is not reviewed again for it. While the ad is being reviewed, this is possible after the approval. If it is rejected, submitting it again asks for a new offer.

### Reading the state

`cai.advertising.04.campaign_show` shows campaign, creative and the latest booking (`booking`). `delivery_blocked` says why a running ad is not visible right now: `account_not_verified` (your account is not verified) or `ads_disabled` (Comvenio is not delivering ads at the moment). The booking holds price, term (`starts_on` to `ends_on`), `delivered_impressions` and `clicks`. "Up to" means: the ad ends on the last day, even if there were fewer impressions. A booking with `legacy: true` is from before today's platform advertising and has no effect any more.

### What only Comvenio does

Reviewing account and ad, making the offer, recording a payment, starting the ad, cancelling a booking and refunding. There is no action for this. Comvenio sends you the payment request and the invoice directly, not through the actions.

## Examples

```bash
comvenio action call cai.advertising.01.account_list --input '{}'
comvenio action call cai.advertising.02.package_list --input '{}'

comvenio action call cai.advertising.06.campaign_create --input '{
  "advertiser_id": "<advertising-account-id>",
  "name": "Spring check",
  "requested_package_id": "<package-id>",
  "requested_start_on": "2027-03-01",
  "targeting_config": { "categories": ["RADSPORT", "FUSSBALL"], "postal_prefixes": ["94", "943"] }
}'

comvenio action call cai.advertising.08.creative_create --input '{
  "campaign_id": "<campaign-id>",
  "creative": {
    "title": "Your bike, ready for spring",
    "body": "Check for 49 euros, no appointment needed.",
    "cta_url": "https://www.example.org/bike-check"
  }
}'
```

```bash
comvenio action call cai.advertising.10.campaign_submit --input '{"campaign_id":"<campaign-id>"}'
# The answer shows package, price and rules and returns preview_id and confirmation_token
comvenio action confirm \
  --preview-id <preview-id> \
  --confirmation-token=<confirmation-token> \
  --idempotency-key <idempotency-key>
```

```bash
comvenio action call cai.advertising.03.campaign_list --input '{"advertiser_id":"<advertising-account-id>","status":"active"}'
comvenio action call cai.advertising.04.campaign_show --input '{"campaign_id":"<campaign-id>"}'
comvenio action call cai.advertising.05.booking_list --input '{"advertiser_id":"<advertising-account-id>","status":"pending_payment"}'
comvenio action call cai.advertising.07.campaign_update --input '{"campaign_id":"<campaign-id>","changes":{"requested_start_on":null}}'
comvenio action call cai.advertising.12.campaign_resume --input '{"campaign_id":"<campaign-id>"}'

# With preview and confirmation, as for submitting
comvenio action call cai.advertising.09.creative_update --input '{"campaign_id":"<campaign-id>","changes":{"title":"Fresh edges before the club trip"}}'
comvenio action call cai.advertising.11.campaign_pause --input '{"campaign_id":"<campaign-id>"}'
comvenio action call cai.advertising.13.offer_cancel --input '{"campaign_id":"<campaign-id>"}'
comvenio action call cai.advertising.14.offer_request --input '{"campaign_id":"<campaign-id>"}'
```

## Commands and actions

<!-- gen:docs befehle -->

**advertising**

- `cai.advertising.01.account_list` — advertising account-list (read) · Scopes: `club.read`
- `cai.advertising.02.package_list` — advertising package-list (read) · Scopes: `club.read`
- `cai.advertising.03.campaign_list` — advertising campaign-list (read) · Scopes: `club.read`
- `cai.advertising.04.campaign_show` — advertising campaign-show (read) · Scopes: `club.read`
- `cai.advertising.05.booking_list` — advertising booking-list (read) · Scopes: `club.read`
- `cai.advertising.06.campaign_create` — advertising campaign-create (change) · Scopes: `club.write`
- `cai.advertising.07.campaign_update` — advertising campaign-update (change) · Scopes: `club.write`
- `cai.advertising.08.creative_create` — advertising creative-create (change) · Scopes: `club.write`
- `cai.advertising.09.creative_update` — advertising creative-update (change with confirmation) · Scopes: `club.write`
- `cai.advertising.10.campaign_submit` — advertising campaign-submit (change with confirmation) · Scopes: `club.write`
- `cai.advertising.11.campaign_pause` — advertising campaign-pause (change with confirmation) · Scopes: `club.write`
- `cai.advertising.12.campaign_resume` — advertising campaign-resume (change) · Scopes: `club.write`
- `cai.advertising.13.offer_cancel` — advertising offer-cancel (change with confirmation) · Scopes: `club.write`
- `cai.advertising.14.offer_request` — advertising offer-request (change with confirmation) · Scopes: `club.write`
<!-- /gen:docs -->

## Errors

- `PERMISSION_DENIED` with `advertising_access_required` or `advertising_verification_required`: your sign-in has no such advertising account, or the account is not verified. More: `comvenio help fehler PERMISSION_DENIED`
- `VALIDATION_FAILED` with a reason that starts with `advertising_`: something is missing for the submission (the reason names it), your advertising account lacks the confirmation that you are not a private person, or link, package, target group or wished day do not fit. More: `comvenio help fehler VALIDATION_FAILED`
- `CONFLICT` with a reason that starts with `advertising_`: the state of the ad or its offer does not allow the step, or something changed since the preview. More: `comvenio help fehler CONFLICT`
- `OUTCOME_UNKNOWN`: the answer did not arrive. Read the state with `cai.advertising.04.campaign_show` first and repeat only what is still missing. More: `comvenio help fehler OUTCOME_UNKNOWN`
