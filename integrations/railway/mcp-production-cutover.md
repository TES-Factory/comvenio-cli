# MCP-Produktions-Cutover auf `mcp.comvenio.app`

Dieses Runbook beschreibt den koordinierten Cutover des bestehenden Comvenio-AI-Connector-Features. Geheimwerte werden nie in Git, Logs oder Tickets geschrieben.

## Zielbild

```text
ChatGPT / Claude
  -> https://mcp.comvenio.app
  -> Cloudflare Worker comvenio-api-gateway
  -> https://comvenio-cli-production.up.railway.app
```

Der OAuth-Authorization-Server bleibt `https://api.comvenio.app/auth`. Die kanonische OAuth-Resource und Token-Audience ist `https://mcp.comvenio.app`.

## 1. Cloudflare – Worker `comvenio-api-gateway`

Repository und Verzeichnis: `comvenio-tools/cloudflare-worker-gateway/`.

1. Die Custom Domain `mcp.comvenio.app` dem Worker `comvenio-api-gateway` zuordnen. Sie steht als `custom_domain = true` versioniert in `wrangler.toml`; Wrangler erzeugt DNS-Eintrag und Zertifikat automatisch.
2. Ein kryptografisch zufälliges Secret mit mindestens 32 Zeichen als Worker-Secret `MCP_ORIGIN_SHARED_SECRET` hinterlegen. Nicht unter `[vars]` eintragen.
3. Den Worker deployen. Er muss Upstream-Redirects manuell behandeln, externe OAuth-Callbacks unverändert weiterreichen und den Header `X-Comvenio-Edge-Secret` selbst setzen.

Der Worker kann vor dem Railway-Cutover bereitgestellt werden: Der bisherige MCP-Server ignoriert den zusätzlichen Header. Damit lässt sich DNS und Routing vorab stabilisieren.

## 2. Railway – Service `comvenio-cli`

Repository: `comvenio-cli`; Railway-Konfiguration: `railway.json`.

Railway-Dienst: Projekt `comvenio` → Environment `production` → Service
`comvenio-cli`, Service-ID `8bc975b9-e01a-49f7-b95d-96b5d9c24d0d`. Diese ID
nennt den Dienst eindeutig, etwa für `railway logs --service` oder
`railway deployment list --service`.

Welcher Commit live läuft, zeigt heute nur die Deploy-Liste (Railway bzw.
GitHub-Deployments von `comvenio-cli`); einen Versions-Endpunkt neben
`/health` gibt es noch nicht. Er ist als Vorrat `0f723a3e` vorgemerkt.

Folgende Service-Variablen setzen oder aktualisieren:

```text
COMVENIO_MCP_ENV=production
MCP_PUBLIC_ORIGIN=https://mcp.comvenio.app
MCP_EDGE_SHARED_SECRET=<exakt derselbe Wert wie MCP_ORIGIN_SHARED_SECRET im Worker>
COMVENIO_API_BASE_URL=https://api.comvenio.app
AUTH_SERVICE_BASE_URL=https://api.comvenio.app/auth
MCP_PROD_ALLOWED_HOSTS=mcp.comvenio.app
MCP_PROD_ALLOWED_ORIGINS=<exakte freigegebene Provider-Origins>
INTERNAL_API_KEY=<identischer interner Key wie im auth-service>
MCP_CIMD_CLIENT_PINS_JSON=<vollständiger, geprüfter Pin aus integrations/release/cimd-client-allowlist.v1.json>
MCP_SHARED_STATE_REDIS_URL=<private redis://- oder rediss://-URL der Railway-Redis-Instanz>
MCP_SHARED_STATE_ENCRYPTION_KEY=<separater base64url-kodierter 32-Byte-Schlüssel>
MCP_RELEASE_SCOPE=full_connector_v1
```

Die Variablen gehören exakt nach **Railway → Projekt `comvenio` → Environment
`production` → Service `comvenio-cli` → Variables**. Sie gehören weder in den
`auth-service` noch in `Redis-Data` oder Cloudflare.

Existiert im Production-Environment noch kein Redis-Service, wird dort zuerst
über `+ New` → `Database` → `Redis` eine private Instanz angelegt. Anschließend
wird `MCP_SHARED_STATE_REDIS_URL` im Service `comvenio-cli` über
`Add Reference` auf `REDIS_URL` dieses Redis-Service gebunden. Die
`${{Redis.REDIS_URL}}`-Syntax darf nicht als ungeprüfter Freitext übernommen
werden: Der Servicename ist projektspezifisch, und Railway muss die Referenz in
eine echte `redis://`- oder `rediss://`-URL auflösen.

`RAILWAY_PUBLIC_DOMAIN` wird von Railway bereitgestellt und nur für Host-Allowlist sowie `/health` verwendet. Nach dem Deploy müssen direkte Railway-Aufrufe auf `/.well-known/*`, `/ready`, `/mcp` und `/widgets/*` ohne Edge-Secret mit 403 enden. `GET /health` und `GET /health/ready` bleiben erreichbar.

Der Deploy-Healthcheck (`healthcheckPath` in `railway.json`) ist `/health/ready`. Er antwortet erst mit 200, wenn alle Pflicht-Abhängigkeiten der Instanz erreichbar sind (Redis, Anmeldung, Rechte, Katalog, Dateien), und meldet nur `ready` oder `not_ready`. Das Freigabetor `provider_registrations` zählt dort nicht, nur auf `/ready`: Eine Instanz, die bedienen kann, geht live, auch solange der Connector nicht bei jedem Anbieter freigegeben ist. Railway schaltet den Verkehr erst nach 200 um; vorher bediente eine neue Instanz Anfragen, bevor sie bereit war.

`MCP_SHARED_STATE_REDIS_URL` und `MCP_SHARED_STATE_ENCRYPTION_KEY` sind in
Production ein Pflichtpaar. Fehlt einer der Werte, ist die Redis-URL ungültig,
ist der decodierte Schlüssel nicht exakt 32 Byte lang oder ist Redis beim
Prozessstart nicht erreichbar, beendet sich der MCP-Prozess bewusst fail-closed.
Der Schlüssel wird beispielsweise als 43 Zeichen langer, ungepaddeter
base64url-Wert gespeichert und darf weder aus `MCP_EDGE_SHARED_SECRET` noch aus
`INTERNAL_API_KEY` abgeleitet werden.

Ein geeigneter Schlüssel kann lokal in PowerShell erzeugt und ohne Ausgabe im
Terminal direkt in die Zwischenablage kopiert werden:

```powershell
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try {
    $rng.GetBytes($bytes)
} finally {
    $rng.Dispose()
}
$key = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
Set-Clipboard -Value $key
Write-Host 'MCP-Schlüssel wurde in die Zwischenablage kopiert.'
```

## 3. Railway – Service `auth-service`

Repository und Verzeichnis: `Backend/Microservice-Backend/auth-service/`.

Die Service-Variable atomar auf den kanonischen Resource-Identifier setzen:

```text
MCP_PUBLIC_ORIGIN=https://mcp.comvenio.app
OAUTH_ISSUER=https://api.comvenio.app/auth
OAUTH_CIMD_CLIENT_PINS_JSON=<exakt derselbe vollständige Pin wie im Service comvenio-cli>
```

Alle neu ausgestellten Connector-Access-Tokens müssen anschließend `aud=https://mcp.comvenio.app` tragen. Railway-Origin und Edge-Origin dürfen nicht parallel als gültige Audience akzeptiert werden.

## 4. Reihenfolge und produktiver Nachweis

1. Cloudflare-Custom-Domain und Worker-Secret per Wrangler vorab bereitstellen.
2. Neue Connector-Verbindungen für das kurze Cutover-Fenster pausieren. Der Wechsel der Audience
   ist nicht rückwärtskompatibel; ein Zwischenstand muss bewusst fail-closed bleiben.
3. `auth-service` mit der neuen Resource deployen und unmittelbar danach
   `comvenio-cli` mit demselben Edge-Secret und
   `MCP_PUBLIC_ORIGIN=https://mcp.comvenio.app` deployen.
4. Erst nach erfolgreichem Deploy in ChatGPT den Connector-Endpoint auf `https://mcp.comvenio.app/mcp` ändern beziehungsweise neu scannen.
5. Die vom Portal tatsächlich gelieferte CIMD-Client-ID und den Metadaten-Fingerprint beobachten. Den Pin nur ändern, wenn sich einer dieser Werte wirklich geändert hat.
6. Im ChatGPT-Connector ausschließlich `club.read` als Basis- und
   Standard-Scope hinterlegen. Die `allowed_scopes` des CIMD-Pins sind nur die
   serverseitige Obergrenze des bekannten Clients und erteilen keine Rechte.
   `task.read`, `booking.write` und alle anderen Aktions-Scopes fordert
   ChatGPT aus den `securitySchemes` des konkret aufgerufenen Tools per
   OAuth-Step-up an. Nach einer Änderung des Pins oder der Portal-Scopes die
   bestehende Verbindung trennen und erneut autorisieren.
7. OAuth Authorization Code + PKCE, Token-Audience, Widerruf, Rechteverlust,
   anonyme Public-Reads, `cv_my_tasks_read` ohne Club-ID,
   `cv_my_task_reminder_write` ohne Benutzer-/Empfänger-ID sowie alle fünf
   Widget-Ressourcen für Event/Kalender, Mitgliederverwaltung,
   Buchungen, News und Bestätigung über den kanonischen Host prüfen.
8. Claude verwendet später denselben Endpoint; ein eigener Anthropic-MCP-Server ist nicht vorgesehen.

## Fehler- und Recovery-Pfad

- Worker ohne gültiges Secret: `mcp.comvenio.app` antwortet 503 und kontaktiert Railway nicht.
- Direkter Origin-Aufruf ohne Secret: MCP-Server antwortet außerhalb `/health` mit 403.
- OAuth-Resource-Mismatch: Connector-Verbindung stoppen; `MCP_PUBLIC_ORIGIN` in `auth-service` und `comvenio-cli` auf exakte Gleichheit prüfen.
- Container beendet sich vor `/health`: im Railway-Service `comvenio-cli` den
  JSON-Eintrag `comvenio_mcp_start_failed` prüfen. Bei
  `invalid_runtime_configuration` nennt `configuration_field` ausschließlich
  den fehlenden oder ungültigen Variablennamen. `shared_state_unavailable`
  bedeutet, dass Redis nicht erreichbar ist oder die Authentifizierung
  ablehnt. Geheimwerte, interne Hosts und Verbindungsadressen werden nicht
  protokolliert.
- Fehlerhafter Release: vorherige erfolgreiche Railway-Deployments beider Services wiederherstellen und ihre Variablen gemeinsam zurücksetzen; anschließend den vorherigen Worker-Deploy wiederherstellen. Kein einzelner Teil-Rollback mit gemischten Audiences.
