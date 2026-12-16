/**
 * End-to-end smoke test: serves the production build, opens it in Chromium on the recorded
 * session and walks the main flows. Exits non-zero on the first failed check.
 *
 *   npm run build && npm run test:e2e
 *   npm run test:e2e -- --screenshots docs/screenshots
 *
 * Needs a Chromium binary: CHROME_PATH, or a browser installed for playwright-core.
 * Coin images are switched off and requests to other hosts are refused, so the run needs no
 * network and checks that a replay never calls out.
 */
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Browser, Page } from "playwright-core";
import { chromium } from "playwright-core";
import { REPLAY_SOURCE } from "../src/core/settings.ts";
import { serveStatic } from "../server/http.ts";

const SETTINGS_KEY = "curvewatch.settings.v1";
const DIST = "dist";

const { values } = parseArgs({ options: { screenshots: { type: "string" }, headed: { type: "boolean", default: false } } });

if (!existsSync(join(DIST, "index.html"))) {
  console.error("No build in dist/. Run npm run build first.");
  process.exit(1);
}

const server = createServer((request, response) => {
  void serveStatic(DIST, request, response).then((served) => {
    if (!served) response.writeHead(404).end();
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let failures = 0;
async function check(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
    console.info(`ok    ${name}`);
  } catch (error) {
    failures++;
    console.error(`FAIL  ${name}\n      ${(error as Error).message.split("\n")[0]}`);
  }
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

/** Closes alert toasts so screenshots show the panels under them. */
async function dismissToasts(page: Page): Promise<void> {
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  // The list re-renders after each close, so always take the first one; a toast may also expire on its own.
  for (let attempt = 0; attempt < 10 && (await dismiss.count()) > 0; attempt++) {
    await dismiss
      .first()
      .click({ timeout: 1_000 })
      .catch(() => undefined);
  }
}

async function storedSettings(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), SETTINGS_KEY);
}

/** Opens the dashboard on the recording, with images off so nothing leaves this machine. */
async function openDashboard(browser: Browser, width: number, height: number, scale = 1) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
  await context.addInitScript(
    ([key, source]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ source, images: false }));
    },
    [SETTINGS_KEY, REPLAY_SOURCE] as const,
  );
  const page = await context.newPage();
  const problems: string[] = [];
  const outside: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    outside.push(url);
    return route.abort();
  });
  await page.goto(origin);
  return { context, page, problems, outside };
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  headless: !values.headed,
  args: ["--no-sandbox"],
});

try {
  const { context, page, problems, outside } = await openDashboard(browser, 1440, 900, values.screenshots ? 2 : 1);
  const table = page.locator("#coin-table");
  const rows = table.locator("tbody tr");

  await check("the recording loads and the coin table fills", async () => {
    await rows.first().waitFor({ timeout: 20_000 });
    expect((await rows.count()) > 3, `only ${await rows.count()} rows`);
  });

  await check("launches and the tape fill", async () => {
    await page.locator("section[aria-labelledby='launches-title'] li").first().waitFor({ timeout: 20_000 });
    await page.getByRole("list", { name: "Latest trades" }).locator("li").first().waitFor({ timeout: 20_000 });
  });

  // Rows reorder four times a second while the replay runs; pause it before clicking.
  await page.getByRole("region", { name: "Recorded session" }).getByRole("radio", { name: "8×" }).click();
  // Screenshots wait for about two minutes of recording, so the lists and charts have history.
  await page.waitForTimeout(values.screenshots ? 15_000 : 6_000);
  await page.getByRole("button", { name: "Pause" }).click();

  if (values.screenshots) {
    mkdirSync(values.screenshots, { recursive: true });
    await dismissToasts(page);
    await page.screenshot({ path: join(values.screenshots, "dashboard.png") });
    await page.getByRole("button", { name: /^Alerts/ }).click();
    await page.screenshot({ path: join(values.screenshots, "alerts.png") });
    await page.keyboard.press("Escape");
  }

  let symbol = "";
  await check("a row opens the coin detail and puts the coin in the URL", async () => {
    const open = rows.first().locator("th button").last();
    // CoinName renders the symbol first; coins without metadata show a short mint instead.
    const [first] = await open.locator("span span").allInnerTexts();
    symbol = (first ?? (await open.innerText())).trim();
    await open.click();
    const detail = page.locator("aside[aria-labelledby='detail-title']");
    await detail.waitFor({ timeout: 5_000 });
    expect(new URL(page.url()).searchParams.has("coin"), "no ?coin= in the URL");
    await detail.getByRole("region", { name: "Market cap chart" }).waitFor();
  });

  if (values.screenshots) await page.screenshot({ path: join(values.screenshots, "detail.png") });

  await check("watching a coin adds it to the Watchlist tab and to storage", async () => {
    const detail = page.locator("aside[aria-labelledby='detail-title']");
    await detail.getByRole("button", { name: /^Add .* to watchlist$/ }).click();
    await page.getByRole("tab", { name: /Watchlist/ }).click();
    await rows.first().waitFor({ timeout: 5_000 });
    expect((await rows.count()) === 1, `watchlist shows ${await rows.count()} rows`);
    await page.waitForTimeout(500);
    const stored = (await storedSettings(page)) as { watchlist?: { tokens?: unknown[] } };
    expect(stored.watchlist?.tokens?.length === 1, "the watchlist did not reach localStorage");
  });

  await check("search narrows the list", async () => {
    // The coin came from the Hot list, and the paused replay keeps that list as it was.
    await page.getByRole("tab", { name: /^Hot/ }).click();
    const before = await rows.count();
    await page.keyboard.press("Escape");
    await page.keyboard.press("/");
    await page.keyboard.type(symbol);
    await page.waitForTimeout(600);
    const after = await rows.count();
    expect(after >= 1 && after <= before, `search for ${symbol}: ${before} rows before, ${after} after`);
    // A query can also match inside mint addresses, so only one shown name has to contain it.
    const names = await rows.locator("th").allInnerTexts();
    expect(
      names.some((text) => text.toLowerCase().includes(symbol.toLowerCase())),
      `no row named like ${symbol}`,
    );
    await page.getByPlaceholder("Name, symbol or mint").fill("");
  });

  await check("a settings switch is saved", async () => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Alerts", exact: true }).click();
    const sound = dialog.getByRole("switch", { name: "Sound" });
    const was = (await sound.getAttribute("aria-checked")) === "true";
    await sound.click();
    await page.waitForTimeout(500);
    const stored = (await storedSettings(page)) as { notifications?: { sound?: boolean } };
    expect(stored.notifications?.sound === !was, "the switch did not reach localStorage");
  });

  if (values.screenshots) {
    await page.getByRole("dialog").getByRole("button", { name: "Data source", exact: true }).click();
    await page.screenshot({ path: join(values.screenshots, "settings.png") });
  }

  await check("the page logged no errors and made no outside requests", async () => {
    expect(problems.length === 0, `errors: ${problems.slice(0, 3).join(" | ")}`);
    expect(outside.length === 0, `requests to: ${outside.slice(0, 3).join(", ")}`);
  });
  await context.close();

  const phone = await openDashboard(browser, 390, 844, values.screenshots ? 3 : 1);
  await check("a phone gets the single pane with a tab bar", async () => {
    const tabbar = phone.page.getByRole("navigation", { name: "Panels" });
    await tabbar.waitFor({ timeout: 20_000 });
    await phone.page.locator("#coin-table tbody tr").first().waitFor({ timeout: 20_000 });
    await tabbar.getByRole("button", { name: "Tape", exact: true }).click();
    await phone.page.getByRole("list", { name: "Latest trades" }).waitFor();
    expect(phone.problems.length === 0, `errors: ${phone.problems.slice(0, 3).join(" | ")}`);
  });
  if (values.screenshots) {
    // The compact replay bar cycles 1×, 2×, 4×, 8×.
    for (let i = 0; i < 3; i++) await phone.page.getByRole("button", { name: /^Playback speed/ }).click();
    await phone.page.waitForTimeout(15_000);
    await phone.page.getByRole("button", { name: "Pause" }).click();
    await phone.page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Coins", exact: true }).click();
    await dismissToasts(phone.page);
    await phone.page.screenshot({ path: join(values.screenshots, "phone.png") });
  }
  await phone.context.close();
} finally {
  await browser.close();
  server.close();
}

console.info(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
