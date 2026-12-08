/**
 * Process entry: opens the port and starts the in-process background work.
 * The app itself is composed in `./app`, which tests and scripts can import
 * without any of this happening.
 */
import { app } from "./app";
import { env } from "./env";
import { startProber } from "./modules/fingerprint/service";
import { startScheduler } from "./modules/muster/service";

export { app };

/** Consumed by web/mobile through Eden Treaty. Type-only — erased at build. */
export type { App } from "./app";

app.listen(env.PORT);

// Runs in-process rather than as its own service: it is a minute timer and a
// Redis key, and the lock is what makes several API processes safe (design D9),
// so a separate deployable would add an operational unit for no guarantee.
startScheduler();

// Likewise in-process, and behind the same kind of Redis lease: the prober is
// an interval and fifty-eight short-lived sockets, not a service.
startProber();

console.log(`[api] listening on http://localhost:${env.PORT}`);
console.log(`[api] openapi docs at http://localhost:${env.PORT}/openapi`);
