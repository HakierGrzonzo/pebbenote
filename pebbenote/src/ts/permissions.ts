import ipaddr from "ipaddr.js";

// The phone only lets the app reach hosts covered by a permission, declared in
// usesPermissions (see scripts/use-env.mjs) or approved on the first request.

const LOCAL_NETWORK = "LocalNetwork";

// No URL class in every PebbleKit JS runtime
function hostOf(url: string): string | null {
  const match =
    /^https?:\/\/(?:[^/?#@]*@)?(\[[^\]]+\]|[^:/?#]+)(?=[:/?#]|$)/i.exec(url);
  if (!match) return null;
  return match[1]
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
}

// The ipaddr.js ranges the phone counts as the local network
const LOCAL_RANGES = [
  "unspecified",
  "loopback",
  "private",
  "linkLocal",
  "carrierGradeNat",
  "uniqueLocal",
];

function isLocal(host: string) {
  if (ipaddr.isValid(host)) {
    // process() turns IPv4-mapped IPv6 addresses into IPv4 ones
    return LOCAL_RANGES.includes(ipaddr.process(host).range());
  }
  // Names the phone counts as local, it doesn't resolve them
  return (
    host === "localhost" ||
    /\.(localhost|local|home\.arpa|internal)$/.test(host)
  );
}

// The permission a request to the url needs, named like the phone does:
// "Internet/<host>" or "LocalNetwork". Null when it isn't an http(s) url.
export function networkPermission(url: string): string | null {
  const host = hostOf(url);
  if (!host) return null;
  return isLocal(host) ? LOCAL_NETWORK : `Internet/${host}`;
}

export type PermissionState = "granted" | "prompt" | "denied";
export type PermissionQuery = (permission: string) => Promise<PermissionState>;

// Asks the phone, without counting as a use of the permission. Phone apps
// without permissions, and the emulator, don't have the API: they block nothing.
export function queryPermission(permission: string): Promise<PermissionState> {
  // pkts typings omit it
  const { permissions } = Pebble as unknown as {
    permissions?: { query: PermissionQuery };
  };
  return permissions
    ? permissions.query(permission)
    : Promise.resolve("granted");
}

// The permissions the urls need that the user hasn't allowed. One that can't
// be checked counts as allowed, so the actual error is shown instead.
export async function blockedPermissions(
  urls: string[],
  query: PermissionQuery = queryPermission,
): Promise<string[]> {
  const needed = new Set(
    urls.map(networkPermission).filter((p): p is string => p !== null),
  );
  const blocked: string[] = [];
  for (const permission of needed) {
    try {
      if ((await query(permission)) !== "granted") blocked.push(permission);
    } catch (e) {
      console.error("Failed to check permission", permission, String(e));
    }
  }
  return blocked;
}

const POLL_INTERVAL_MS = 3000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

export interface PermissionWatcherDeps {
  // The permissions still missing
  blocked(): Promise<string[]>;
  onAllowed(): unknown;
  sleep?(ms: number): Promise<unknown>;
}

// Waits for the user to allow missing permissions: the phone has no event for it
export class PermissionWatcher {
  private watching = false;

  constructor(private deps: PermissionWatcherDeps) {}

  // Does nothing when already waiting
  async watch() {
    if (this.watching) return;
    this.watching = true;
    let allowed = false;
    // pkts compiles await in try/finally to calls of missing helpers, and
    // an async function with a loop returns a promise without catch()
    try {
      allowed = await this.waitUntilAllowed();
    } catch (e) {
      console.error("Failed to wait for permissions", String(e));
    }
    // Before onAllowed, which can run into another missing permission
    this.watching = false;
    if (allowed) await this.deps.onAllowed();
  }

  private async waitUntilAllowed() {
    const sleep =
      this.deps.sleep ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    const attempts = POLL_TIMEOUT_MS / POLL_INTERVAL_MS;
    for (let i = 0; i < attempts; i++) {
      await sleep(POLL_INTERVAL_MS);
      if ((await this.deps.blocked()).length === 0) return true;
    }
    return false;
  }
}
