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

function isLocalIpv4(host: string) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const [a, b] = host.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function isLocal(host: string) {
  if (host.includes(":")) {
    return /^(::1?$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/.test(host);
  }
  return (
    host === "localhost" ||
    /\.(localhost|local|home\.arpa|internal)$/.test(host) ||
    isLocalIpv4(host)
  );
}

// The permission a request to the url needs, named like the phone does:
// "Internet/<host>" or "LocalNetwork". Null when it isn't an http(s) url.
export function networkPermission(url: string): string | null {
  const host = hostOf(url);
  if (!host) return null;
  return isLocal(host) ? LOCAL_NETWORK : `Internet/${host}`;
}
