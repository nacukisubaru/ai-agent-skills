#!/usr/bin/env node
/**
 * Login to Bitrix through a temporary PHP bridge and verify the admin session.
 *
 * Why a bridge: the login form is captcha-protected after failed attempts. The
 * bridge calls $USER->Login() directly, sets the Bitrix session cookie in the
 * browser, and is deleted in `finally`, even when the check fails.
 *
 * Usage:
 *   node login.mjs --base-url http://127.0.0.1:8081 \
 *     --env .opencode/.env.local \
 *     --project-root /path/to/checkout \
 *     [--public-path project/public] \
 *     [--bridge-path project/public/local/tmp-login.php] \
 *     [--screenshot /tmp/admin.png]
 *
 * Credentials are read from SITE_ADMIN_LOGIN (or SITE_ADMIN_EMAIL) and
 * SITE_ADMIN_PASSWORD. Nothing secret is printed.
 *
 * Playwright is resolved from the current project, from NODE_PATH, or from the
 * agent image path `/opt/runner/node_modules`. Set PLAYWRIGHT_MODULE to point at
 * another node_modules directory.
 */

import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = argv.indexOf(name);
  return index === -1 ? fallback : argv[index + 1];
};

const baseUrl = (flag("--base-url") ?? process.env.SITE_BASE_URL ?? "").replace(/\/+$/, "");
if (!baseUrl) {
  console.error("usage: login.mjs --base-url <url> [--env <file>] [--project-root <dir>]");
  process.exit(2);
}
const envPath = resolve(flag("--env") ?? ".opencode/.env.local");
const projectRoot = resolve(flag("--project-root") ?? process.cwd());
const publicRel =
  flag("--public-path") ??
  (existsSync(resolve(projectRoot, "project/public")) ? "project/public" : "public");
const publicRoot = resolve(projectRoot, publicRel);
const bridgeRel = flag("--bridge-path") ?? `${publicRel}/local/tmp-login.php`;
const screenshot = flag("--screenshot");

function loadEnv(file) {
  if (!existsSync(file)) {
    return {};
  }
  const values = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (match) {
      values[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
  }
  return values;
}

const env = loadEnv(envPath);
const login = env.SITE_ADMIN_LOGIN || env.SITE_ADMIN_EMAIL;
const password = env.SITE_ADMIN_PASSWORD;
if (!login || !password) {
  console.error(
    `login.mjs: SITE_ADMIN_LOGIN or SITE_ADMIN_EMAIL + SITE_ADMIN_PASSWORD are missing in ${envPath}`,
  );
  process.exit(2);
}

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    // Continue with explicit module paths.
  }
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    "/opt/runner/node_modules",
    process.env.NODE_PATH,
  ].filter(Boolean);
  for (const candidate of candidates) {
    for (const base of String(candidate).split(":").filter(Boolean)) {
      try {
        return createRequire(resolve(base, "noop.js"))("playwright");
      } catch {
        // Try the next candidate.
      }
    }
  }
  throw new Error(
    "login.mjs: playwright module not found; install it or set PLAYWRIGHT_MODULE/NODE_PATH",
  );
}

function phpString(value) {
  return `base64_decode('${Buffer.from(value, "utf8").toString("base64")}')`;
}

const token = randomBytes(16).toString("hex");
const bridgeAbs = resolve(projectRoot, bridgeRel);
const bridgeUrlRel = relative(publicRoot, bridgeAbs);
if (bridgeUrlRel.startsWith("..") || bridgeUrlRel === "") {
  console.error(
    `login.mjs: bridge ${bridgeAbs} is outside the public root ${publicRoot}; pass --public-path`,
  );
  process.exit(2);
}
mkdirSync(dirname(bridgeAbs), { recursive: true });
const bridge = `<?php
require $_SERVER['DOCUMENT_ROOT'] . '/bitrix/modules/main/include/prolog_before.php';
global $USER;
header('Content-Type: text/plain; charset=utf-8');
if (($_GET['token'] ?? '') !== ${phpString(token)}) {
    http_response_code(403);
    echo 'FORBIDDEN';
    exit;
}
$login = ${phpString(login)};
$password = ${phpString(password)};
if (strpos($login, '@') !== false) {
    $row = CUser::GetList('id', 'asc', ['EMAIL' => $login], ['FIELDS' => ['ID', 'LOGIN']])->Fetch();
    if (is_array($row)) {
        $login = (string) $row['LOGIN'];
    }
}
$ok = $USER->Login($login, $password, 'Y');
echo $ok ? 'OK user=' . (int) $USER->GetID() : 'FAIL';
`;

let browser;
try {
  writeFileSync(bridgeAbs, bridge, { encoding: "utf8", mode: 0o644 });
  const { chromium } = await loadPlaywright();
  const executablePath =
    process.env.CHROMIUM_BIN ||
    ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].find(
      (candidate) => existsSync(candidate),
    );
  browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });

  const bridgeUrlPath = bridgeUrlRel.split(sep).join("/");
  await page.goto(`${baseUrl}/${bridgeUrlPath}?token=${token}`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  const bridgeText = (await page.locator("body").innerText()).trim();
  if (!/^OK user=\d+/m.test(bridgeText)) {
    throw new Error(`bridge login failed: ${bridgeText.slice(0, 200)}`);
  }

  await page.goto(`${baseUrl}/bitrix/admin/`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page
    .waitForFunction(() => !document.querySelector('input[name="USER_PASSWORD"]'), undefined, {
      timeout: 30_000,
    })
    .catch(() => undefined);
  const state = await page.evaluate(() => ({
    url: location.href,
    title: document.title,
    hasLoginForm: Boolean(document.querySelector('input[name="USER_PASSWORD"]')),
    hasAdminMenu: Boolean(
      document.querySelector(
        ".adm-menu, #adm-header, .bx-admin-prefix, #adm-workarea, .adm-detail-content",
      ),
    ),
  }));
  if (state.hasLoginForm || !state.hasAdminMenu) {
    throw new Error(`admin session was not established: ${JSON.stringify(state)}`);
  }
  if (screenshot) {
    await page.screenshot({ path: screenshot, fullPage: false });
  }
  console.log(
    JSON.stringify(
      {
        ok: true,
        url: state.url,
        title: state.title,
        hasAdminMenu: state.hasAdminMenu,
        screenshot: screenshot ?? null,
        errors: errors.slice(0, 5),
      },
      null,
      2,
    ),
  );
} finally {
  if (browser) {
    await browser.close().catch(() => undefined);
  }
  rmSync(bridgeAbs, { force: true });
}
