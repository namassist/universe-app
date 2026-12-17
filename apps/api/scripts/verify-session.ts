/**
 * Log in as the verification account and write a Playwright `storageState`
 * file, so an agent checking a screen in headless Brave starts signed in.
 *
 *   bun run verify:session /path/outside/the/repo/state.json [--web <url>] [--api <url>]
 *
 * Reads `VERIFY_LOGIN`, `VERIFY_PASSWORD` and optionally `VERIFY_ROLE` (a
 * role name, default "Superadmin") from `apps/api/.env`, and logs in through
 * the running API (`--api`, else `VERIFY_API_URL`, else http://localhost:3001)
 * exactly as the login form does, then switches role the way the role picker
 * does.
 *
 * `VERIFY_THEME=light|dark` (optional) also stores the theme the way the
 * theme toggle does (`localStorage["universe-theme"]` on the web origin:
 * `--web`, else `VERIFY_WEB_URL`, else http://localhost:3000), so the page
 * renders in that theme from the first paint. Unset, the browser's colour
 * scheme decides. `bun run verify:stack` passes both URLs, so the theme always
 * lands on the origin under test.
 *
 * With `NODE_ENV=test` (a worktree's own database) the account in `.env` is not
 * there, so the seeded superadmin (`SUPERADMIN_IDENTIFIER` / `SUPERADMIN_PASSWORD`) signs in.
 *
 * The local database is a copy of production, so the account is a real one:
 * nothing here prints the password or the session id, and the state file is
 * refused inside the repository, where it could be committed.
 */

import { resolve } from "node:path";

const USAGE =
  "Usage: bun run verify:session <state.json outside the repo> " +
  "[--web <url>] [--api <url>]";
const [out, ...flags] = process.argv.slice(2);
if (!out) {
  console.error(USAGE);
  process.exit(1);
}

/** `--web` / `--api`, each an http(s) URL, or undefined when not given. */
const urls: { web?: string; api?: string } = {};
for (let i = 0; i < flags.length; i += 2) {
  const flag = flags[i]!;
  const value = flags[i + 1];
  if (flag !== "--web" && flag !== "--api") {
    console.error(`Unknown option ${flag}.\n${USAGE}`);
    process.exit(1);
  }
  let url: URL | undefined;
  try {
    url = value ? new URL(value) : undefined;
  } catch {
    url = undefined;
  }
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    console.error(`${flag} takes an http(s) URL, not "${value ?? ""}".`);
    process.exit(1);
  }
  // The theme is stored per origin; the API is a base URL, as the env var is.
  if (flag === "--web") urls.web = url.origin;
  else urls.api = url.href.replace(/\/$/, "");
}
const outPath = resolve(out);
const repoRoot = resolve(import.meta.dir, "../../..");
if (outPath.startsWith(`${repoRoot}/`)) {
  console.error(
    "Write the state file outside the repository (the session scratchpad)."
  );
  process.exit(1);
}

const testDatabase = process.env.NODE_ENV === "test";
const identifier = (
  testDatabase ? process.env.SUPERADMIN_IDENTIFIER : process.env.VERIFY_LOGIN
)?.trim();
const password = testDatabase
  ? process.env.SUPERADMIN_PASSWORD
  : process.env.VERIFY_PASSWORD;
const wantedRole = (process.env.VERIFY_ROLE ?? "Superadmin").trim();
const api = urls.api ?? process.env.VERIFY_API_URL ?? "http://localhost:3001";
const web = new URL(
  urls.web ?? process.env.VERIFY_WEB_URL ?? "http://localhost:3000"
).origin;
const theme = process.env.VERIFY_THEME?.trim() || undefined;
if (theme && theme !== "light" && theme !== "dark") {
  console.error(`VERIFY_THEME is "light" or "dark", not "${theme}".`);
  process.exit(1);
}
if (!identifier || !password) {
  console.error(
    "Set VERIFY_LOGIN and VERIFY_PASSWORD in apps/api/.env (see .env.example)."
  );
  process.exit(1);
}

const COOKIE = "universe_session";

type Role = { id: string; name: string };
type Login = { principal: { roleId: string; roles: Role[] } };

const login = await fetch(`${api}/v1/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ identifier, password }),
});
if (!login.ok) {
  console.error(
    `Login refused: ${login.status} ${await login.text()}. Is the API running?`
  );
  process.exit(1);
}
const { principal } = (await login.json()) as Login;
const session = login.headers
  .getSetCookie()
  .map((c) => c.split(";")[0]!)
  .find((c) => c.startsWith(`${COOKIE}=`))
  ?.slice(COOKIE.length + 1);
if (!session) {
  console.error("The login answered without a session cookie.");
  process.exit(1);
}

const role = principal.roles.find(
  (r) => r.name.toLowerCase() === wantedRole.toLowerCase()
);
if (!role) {
  console.error(
    `The account holds no role "${wantedRole}". It holds: ${principal.roles
      .map((r) => r.name)
      .join(", ")}.`
  );
  process.exit(1);
}
if (role.id !== principal.roleId) {
  const switched = await fetch(`${api}/v1/auth/switch-role`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: `${COOKIE}=${session}`,
    },
    body: JSON.stringify({ roleId: role.id }),
  });
  if (!switched.ok) {
    console.error(`Switching to ${role.name} refused: ${switched.status}.`);
    process.exit(1);
  }
}

/* Cookies ignore the port, so one `localhost` cookie reaches both the web
   (:3000) and the API (:3001), as it does in a real browser. */
await Bun.write(
  outPath,
  JSON.stringify(
    {
      cookies: [
        {
          name: COOKIE,
          value: session,
          domain: "localhost",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      // The key `apps/web/components/providers/theme-provider.tsx` and the
      // inline theme script in `apps/web/app/layout.tsx` read.
      origins: theme
        ? [
            {
              origin: web,
              localStorage: [{ name: "universe-theme", value: theme }],
            },
          ]
        : [],
    },
    null,
    2
  )
);
console.log(
  `Signed in as ${role.name}${theme ? `, ${theme} theme` : ""}; ` +
    `storageState written to ${outPath}`
);
