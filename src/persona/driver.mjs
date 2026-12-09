// Browser driver of `comvenio persona web-login` (contract dev-personas-kennwort v1 § 4). It runs
// under Node: playwright-core 1.63.0 does not get Chromium started under Bun on Windows (pipe
// transport and connectOverCDP both hang). The CLI starts it with a cleaned environment and
// writes one JSON line with the configuration, the password included, to stdin; nothing secret
// goes into arguments. On stdout it writes JSON events with fixed codes only, never a library
// text. It stays until stdin closes or the browser ends; then the browser is closed.

// Before Playwright is loaded (§ 4.4): no debug channel may log calls or values.
for (const name of ["DEBUG", "PWDEBUG", "DEBUG_FILE", "DEBUG_COLORS", "PW_TEST_SCREENSHOT_NO_FONTS_READY"]) {
  delete process.env[name];
}

const FORM = '[data-ui-spec="comvenio/oeffentlich/login#zugangsdaten"]';
const REMEMBER = '[data-ui-spec="comvenio/oeffentlich/login#angemeldet-bleiben"] input[type="checkbox"]';
const EMAIL = `${FORM} input[type="email"]`;
const PASSWORD = `${FORM} input[autocomplete="current-password"]`;

let browser = null;
let ending = false;

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

async function end(code, event) {
  if (ending) return;
  ending = true;
  if (event) emit(event);
  try {
    if (browser) await browser.close();
  } catch {
    // The browser may already be gone.
  }
  process.exit(code);
}

process.on("uncaughtException", () => void end(1, { event: "error", code: "BROWSER_FAILED" }));
process.on("unhandledRejection", () => void end(1, { event: "error", code: "BROWSER_FAILED" }));

function readConfig() {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const onData = (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      process.stdin.off("data", onData);
      try {
        resolve(JSON.parse(buffer.slice(0, newline)));
      } catch {
        reject(new Error("config"));
      }
    };
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", onData);
    process.stdin.once("end", () => reject(new Error("config")));
  });
}

async function main() {
  let config;
  try {
    config = await readConfig();
  } catch {
    return end(1, { event: "error", code: "BROWSER_FAILED" });
  }
  // The CLI ends this process by closing stdin (or by the close message).
  process.stdin.on("data", (chunk) => {
    if (String(chunk).includes('"close"')) void end(0, { event: "closed" });
  });
  process.stdin.on("end", () => void end(0, { event: "closed" }));

  let playwright;
  try {
    playwright = await import("playwright-core");
  } catch {
    return end(1, { event: "error", code: "BROWSER_UNAVAILABLE" });
  }
  const { existsSync } = await import("node:fs");
  try {
    if (!existsSync(playwright.chromium.executablePath())) throw new Error("missing");
  } catch {
    return end(1, { event: "error", code: "BROWSER_UNAVAILABLE" });
  }
  try {
    browser = await playwright.chromium.launch({
      headless: config.headless !== false,
      args: config.args,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
  } catch {
    return end(1, { event: "error", code: "BROWSER_FAILED" });
  }
  browser.on("disconnected", () => void end(0, { event: "closed" }));
  // The CDP endpoint for browser-use answers on loopback only.
  try {
    const version = await fetch(`http://127.0.0.1:${config.cdp_port}/json/version`);
    if (!version.ok) throw new Error("cdp");
  } catch {
    return end(1, { event: "error", code: "BROWSER_FAILED" });
  }
  emit({ event: "browser", cdp_port: config.cdp_port });

  // A context of its own without persistence; service workers are blocked (§ 4.2).
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  try {
    await page.goto(`${config.app_url}${config.login_path}`, { waitUntil: "domcontentloaded", timeout: config.form_timeout_ms });
    await page.waitForSelector(EMAIL, { state: "visible", timeout: config.form_timeout_ms });
    await page.waitForSelector(PASSWORD, { state: "attached", timeout: config.form_timeout_ms });
  } catch {
    // Geheimnistest 1: the field never appeared, the password was never entered.
    return end(1, { event: "error", code: "LOGIN_FORM_MISSING" });
  }

  let response;
  try {
    // § 4.4: the native value setter plus an input event, as a person typing would cause. Not
    // fill or type: those write the value into Playwright's call log.
    await page.evaluate(({ email, password, emailSelector, passwordSelector }) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const put = (element, value) => {
        setter.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      };
      put(document.querySelector(emailSelector), email);
      put(document.querySelector(passwordSelector), password);
    }, { email: config.email, password: config.password, emailSelector: EMAIL, passwordSelector: PASSWORD });
    config.password = null;
    // „Angemeldet bleiben“ off (§ 4.4).
    const remember = page.locator(REMEMBER);
    if (await remember.count()) await remember.setChecked(false, { timeout: config.form_timeout_ms });
    const answer = page.waitForResponse(
      (candidate) => candidate.request().method() === "POST" && new URL(candidate.url()).pathname.endsWith("/auth/login"),
      { timeout: config.login_timeout_ms },
    );
    await page.evaluate((selector) => {
      document.querySelector(selector).closest("form").requestSubmit();
    }, EMAIL);
    response = await answer;
  } catch {
    return end(1, { event: "error", code: "LOGIN_FAILED" });
  }
  const status = response.status();
  if (status === 401 || status === 403 || status === 422) return end(1, { event: "error", code: "LOGIN_REJECTED" });
  if (status < 200 || status >= 300) return end(1, { event: "error", code: "LOGIN_FAILED" });
  emit({ event: "logged_in" });
}

main().catch(() => void end(1, { event: "error", code: "BROWSER_FAILED" }));
