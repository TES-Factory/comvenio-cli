---
id: plattformwerbung
kategorie: thema
domaenen: [advertising]
stichwoerter: [plattformwerbung, werbung, anzeige, werbekonto, kampagne, werbemittel, angebot]
---

# Plattformwerbung

## Wozu

Eine Firma wirbt mit einer eigenen Anzeige in der Startseite von Comvenio. Hier steuert sie das selbst: Konten, Pakete, Kampagnen und Buchungen ansehen, eine Anzeige anlegen und ändern, einreichen, pausieren und fortsetzen, ein Angebot abbrechen oder ein neues anfragen.

## Voraussetzungen und Rechte

Nur DEV, bis Comvenio die Plattformwerbung veröffentlicht.

- **Ein eigenes Werbekonto.** Du legst es in der Web-App im Werbeportal an. Comvenio prüft es, bevor du eine Anzeige anlegen oder einreichen kannst.
- **Du handelst nicht als Privatperson.** Das bestätigst du beim Anlegen des Werbekontos. Einem älteren Konto kann die Bestätigung fehlen (`business_confirmed_at: null` in `cai.advertising.01.account_list`). Es bleibt verifiziert, und laufende Anzeigen laufen weiter; vor der nächsten Anfrage gibst du sie einmal im Werbeportal: Öffne dort die Anzeige und reiche sie ein oder frage das neue Angebot an.
- **Die Actions handeln für dich, nicht für einen Verein.** Ein Recht im Verein brauchst du dafür nicht. Jede Action arbeitet nur mit Werbekonten, zu denen du gehörst.
- **Anmeldung mit `comvenio login`.** Zum Lesen genügt der Scope `club.read`, zum Schreiben kommt `club.write` dazu. Bei der Anmeldung wählst du einen Verein, in dem du Mitglied bist; für die Werbung hat er keine Bedeutung. Wer in keinem Verein ist, nutzt das Werbeportal in der Web-App.
- **Sponsoren eines Vereins** haben keine Plattformwerbung, siehe [sponsoring.md](sponsoring.md).

## Abläufe

### Von der Idee zum Angebot

1. Werbekonto ansehen: `cai.advertising.01.account_list`. `verification_state` sagt, wie weit die Prüfung ist: `new` (noch nicht geprüft), `verified`, `rejected` (mit Grund in `verification_note`) oder `changed` (nach einer Änderung neu zu prüfen). Bei `rejected` änderst du deine Angaben in der Web-App im Werbeportal, dann prüft Comvenio neu.
2. Paket wählen: `cai.advertising.02.package_list` zeigt Preis (`price_cents`, netto, zzgl. USt), Laufzeit in Tagen, „bis zu“ so viele Einblendungen (`included_impressions`) und wie viele Kategorien die Zielgruppe haben darf (`max_target_categories`).
3. Kampagne anlegen: `cai.advertising.06.campaign_create` mit Name, Wunschpaket (`requested_package_id`), Wunschtag (`requested_start_on`, ein Tag ab heute) und Zielgruppe.
4. Werbemittel anlegen: `cai.advertising.08.creative_create` mit Titel (höchstens 80 Zeichen), Text (höchstens 200), Link und auf Wunsch Beschriftung des Knopfs (höchstens 30, sonst „Mehr erfahren“) und Bild.
5. Einreichen: `cai.advertising.10.campaign_submit`. Du siehst erst eine Vorschau mit Paket, Preis, Laufzeit, Inhalt, Zielgruppe und den Regeln, erst `comvenio action confirm` reicht ein.

Comvenio prüft die Anzeige und schickt dir ein Angebot. Es gilt 14 Tage. Bis zu deiner Zahlung brichst du es kostenlos ab, erst mit der Zahlung wird es verbindlich.

### Was in eine Anzeige gehört

- **Genau ein Werbemittel** je Kampagne.
- **Link:** beginnt mit `https://` und nennt eine Domain, ohne Zugangsdaten und ohne IP-Adresse, höchstens 500 Zeichen.
- **Bild:** Lade es im Werbeportal hoch (JPEG, PNG oder WebP bis 5 MB). Die Actions nehmen nur seine Kennung (`hero_image_file_id`), nie eine Adresse; `null` entfernt das Bild. Die Kennung eines schon benutzten Bildes zeigt `cai.advertising.04.campaign_show`.
- **Nicht angenommen werden** Alkohol, Tabak und Vapes, Glücksspiel und Sportwetten, Erotik, Waffen, Parteien und politische Anliegen, Heilmittel mit Heilversprechen, Kredite und direkte Kaufaufforderungen an Kinder. Im Verein lesen Kinder und Jugendliche mit.

### Zielgruppe

`targeting_config` hat zwei Felder. Leer heißt: alle Vereine.

- `categories`: `FUSSBALL`, `TENNIS`, `SCHWIMMEN`, `LEICHTATHLETIK`, `HANDBALL`, `BASKETBALL`, `VOLLEYBALL`, `GOLF`, `REITEN`, `TANZEN`, `KAMPFSPORT`, `TISCHTENNIS`, `BADMINTON`, `HOCKEY`, `RUGBY`, `KLETTERN`, `RADSPORT`, `MOTORSPORT`, `SKIFAHREN`, `SCHIESSEN`, `BOGENSCHIESSEN`, `SEGELN`, `RUDERN`, `TURNEN`, `BOXEN`, `RINGEN`, `MUSIK`, `THEATER`, `SCHACH`, `KUNST`, `LESEN`, `FOTOGRAFIE`. Höchstens so viele, wie das Paket erlaubt.
- `postal_prefixes`: die ersten zwei oder drei Ziffern der Postleitzahl, höchstens 20 Einträge.

Name, Zielgruppe und Wunschtag änderst du mit `cai.advertising.07.campaign_update` ohne neue Prüfung. Was du nicht nennst, bleibt: Nennst du nur `categories`, gelten die Postleitzahlen weiter, und umgekehrt. Eine leere Liste (`[]`) leert das Feld. Die Antwort zeigt die Zielgruppe, die danach gilt. Das Wunschpaket steht mit dem Angebot fest.

### Eine Anzeige ändern

`cai.advertising.09.creative_update` ändert Titel, Text, Knopf, Link oder Bild. Die Vorschau sagt, was der Stand der Anzeige daraus macht:

| Stand (`status`) | Was die Änderung bewirkt |
|---|---|
| `draft` | Nichts weiter; reiche die Anzeige danach ein. |
| `rejected` | Reiche die Anzeige danach erneut ein. Ist sie schon gebucht, läuft die bezahlte Laufzeit weiter. |
| `pending_review` | Comvenio prüft die neue Fassung. |
| `approved`, `scheduled`, `active`, `paused` | Comvenio prüft neu. Bis zur Freigabe ist die Anzeige nicht zu sehen; die bezahlte Laufzeit läuft weiter. |
| `completed` | Die Anzeige wird wieder ein Entwurf. |

Steht alles schon so in der Anzeige, ändert sich nichts, und Comvenio prüft nicht neu. Eine pausierte Anzeige bleibt auch nach der Freigabe pausiert, bis du sie fortsetzt.

### Nach einer Ablehnung erneut einreichen

Lehnt Comvenio eine geänderte Anzeige ab, bleibt ihre Buchung bestehen. `cai.advertising.10.campaign_submit` reicht sie erneut ein, und die Vorschau sagt, was gilt:

- **Schon bezahlt:** Comvenio prüft nur den Inhalt. Preis und Laufzeit bleiben, auch wenn es das Paket nicht mehr gibt; eine laufende Laufzeit verlängert sich nicht.
- **Offenes Angebot:** Es gilt weiter bis zu seinem letzten Tag, zu seinem Preis. Das gewählte Paket muss noch angeboten werden.
- **Abgelaufenes Angebot:** Nach der Freigabe fragst du mit `cai.advertising.14.offer_request` ein neues an.

### Pausieren und fortsetzen

`cai.advertising.11.campaign_pause` nimmt eine laufende oder geplante Anzeige aus der Startseite. Die Laufzeit läuft weiter, eine Erstattung gibt es dafür nicht; darum kommt erst die Vorschau. `cai.advertising.12.campaign_resume` setzt sie fort. Hat Comvenio die Anzeige angehalten (`paused_by: platform`, Grund in `pause_note`), setzt nur Comvenio sie fort.

### Angebot abbrechen oder neu anfragen

`cai.advertising.13.offer_cancel` bricht das offene Angebot einer Kampagne ab. Das kostet nichts, und die Anzeige bleibt gespeichert. Nach einer Zahlung geht das nicht mehr. Ist die Anzeige freigegeben und das Angebot abgebrochen oder abgelaufen, fragst du mit `cai.advertising.14.offer_request` ein neues an; geprüft wird dafür nicht noch einmal. Wird die Anzeige gerade geprüft, geht das nach der Freigabe. Ist sie abgelehnt, fragst du mit dem erneuten Einreichen ein neues Angebot an.

### Den Stand lesen

`cai.advertising.04.campaign_show` zeigt Kampagne, Werbemittel und die letzte Buchung (`booking`). `delivery_blocked` sagt, warum eine laufende Anzeige gerade nicht zu sehen ist: `account_not_verified` (dein Konto ist nicht verifiziert) oder `ads_disabled` (Comvenio liefert gerade keine Anzeigen aus). In der Buchung stehen Preis, Laufzeit (`starts_on` bis `ends_on`), `delivered_impressions` und `clicks`. „Bis zu“ heißt: Die Anzeige endet am letzten Tag, auch wenn es weniger Einblendungen geworden sind. Eine Buchung mit `legacy: true` stammt aus der Zeit vor der heutigen Plattformwerbung und hat keine Wirkung mehr.

### Was nur Comvenio macht

Konto und Anzeige prüfen, das Angebot erstellen, eine Zahlung eintragen, die Anzeige starten, stornieren und erstatten. Dafür gibt es keine Action. Zahlungsaufforderung und Rechnung schickt dir Comvenio direkt, nicht über die Actions.

## Beispiele

```bash
comvenio action call cai.advertising.01.account_list --input '{}'
comvenio action call cai.advertising.02.package_list --input '{}'

comvenio action call cai.advertising.06.campaign_create --input '{
  "advertiser_id": "<werbekonto-id>",
  "name": "Frühjahrscheck",
  "requested_package_id": "<paket-id>",
  "requested_start_on": "2027-03-01",
  "targeting_config": { "categories": ["RADSPORT", "FUSSBALL"], "postal_prefixes": ["94", "943"] }
}'

comvenio action call cai.advertising.08.creative_create --input '{
  "campaign_id": "<kampagnen-id>",
  "creative": {
    "title": "Rad fertig für den Frühling",
    "body": "Check für 49 Euro, ohne Termin.",
    "cta_url": "https://www.example.org/radcheck"
  }
}'
```

```bash
comvenio action call cai.advertising.10.campaign_submit --input '{"campaign_id":"<kampagnen-id>"}'
# Die Antwort zeigt Paket, Preis und Regeln und liefert preview_id und confirmation_token
comvenio action confirm \
  --preview-id <preview-id> \
  --confirmation-token=<confirmation-token> \
  --idempotency-key <idempotency-key>
```

```bash
comvenio action call cai.advertising.03.campaign_list --input '{"advertiser_id":"<werbekonto-id>","status":"active"}'
comvenio action call cai.advertising.04.campaign_show --input '{"campaign_id":"<kampagnen-id>"}'
comvenio action call cai.advertising.05.booking_list --input '{"advertiser_id":"<werbekonto-id>","status":"pending_payment"}'
comvenio action call cai.advertising.07.campaign_update --input '{"campaign_id":"<kampagnen-id>","changes":{"requested_start_on":null}}'
comvenio action call cai.advertising.12.campaign_resume --input '{"campaign_id":"<kampagnen-id>"}'

# Mit Vorschau und Bestätigung wie beim Einreichen
comvenio action call cai.advertising.09.creative_update --input '{"campaign_id":"<kampagnen-id>","changes":{"title":"Frische Kanten vor der Vereinsfahrt"}}'
comvenio action call cai.advertising.11.campaign_pause --input '{"campaign_id":"<kampagnen-id>"}'
comvenio action call cai.advertising.13.offer_cancel --input '{"campaign_id":"<kampagnen-id>"}'
comvenio action call cai.advertising.14.offer_request --input '{"campaign_id":"<kampagnen-id>"}'
```

## Befehle und Actions

<!-- gen:docs befehle -->

**advertising**

- `cai.advertising.01.account_list` — advertising account-list (lesen) · Scopes: `club.read`
- `cai.advertising.02.package_list` — advertising package-list (lesen) · Scopes: `club.read`
- `cai.advertising.03.campaign_list` — advertising campaign-list (lesen) · Scopes: `club.read`
- `cai.advertising.04.campaign_show` — advertising campaign-show (lesen) · Scopes: `club.read`
- `cai.advertising.05.booking_list` — advertising booking-list (lesen) · Scopes: `club.read`
- `cai.advertising.06.campaign_create` — advertising campaign-create (ändern) · Scopes: `club.write`
- `cai.advertising.07.campaign_update` — advertising campaign-update (ändern) · Scopes: `club.write`
- `cai.advertising.08.creative_create` — advertising creative-create (ändern) · Scopes: `club.write`
- `cai.advertising.09.creative_update` — advertising creative-update (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.advertising.10.campaign_submit` — advertising campaign-submit (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.advertising.11.campaign_pause` — advertising campaign-pause (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.advertising.12.campaign_resume` — advertising campaign-resume (ändern) · Scopes: `club.write`
- `cai.advertising.13.offer_cancel` — advertising offer-cancel (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.advertising.14.offer_request` — advertising offer-request (ändern mit Bestätigung) · Scopes: `club.write`
<!-- /gen:docs -->

## Fehler

- `PERMISSION_DENIED` mit `advertising_access_required` oder `advertising_verification_required`: Zu deiner Anmeldung gehört kein solches Werbekonto, oder es ist nicht verifiziert. Mehr: `comvenio help fehler PERMISSION_DENIED`
- `VALIDATION_FAILED` mit einem Grund, der mit `advertising_` beginnt: Zum Einreichen fehlt etwas (der Grund nennt es), deinem Werbekonto fehlt die Bestätigung, keine Privatperson zu sein, oder Link, Paket, Zielgruppe oder Wunschtag passen nicht. Mehr: `comvenio help fehler VALIDATION_FAILED`
- `CONFLICT` mit einem Grund, der mit `advertising_` beginnt: Der Stand der Anzeige oder ihres Angebots lässt den Schritt nicht zu, oder etwas hat sich seit der Vorschau geändert. Mehr: `comvenio help fehler CONFLICT`
- `OUTCOME_UNKNOWN`: Die Antwort blieb aus. Lies zuerst den Stand mit `cai.advertising.04.campaign_show` und wiederhole nur, was noch fehlt. Mehr: `comvenio help fehler OUTCOME_UNKNOWN`
