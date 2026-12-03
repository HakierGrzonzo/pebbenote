// Types only: config.ts needs the generated env.ts, which tests run without
import type { ConfigResult } from "./config";

// What the config page (src/config.html) shows
export type ConfigState = {
  // Empty when the default is used
  backendUrl: string;
  defaultUrl: string;
  // Also when the backend can't be reached
  signedIn: boolean;
  // The code of the device sign in, when the user has to sign in
  signInCode: string | null;
  // The web app, where the user approves signInCode or manages the notes.
  // null when the backend or the sign in can't be reached.
  webUrl: string | null;
  // Permissions the user has to allow
  blocked: string[];
};

export type ConfigReply = ConfigState | { ok: true } | { error: string };

export interface ConfigMessagesDeps {
  defaultUrl: string;
  getStoredUrl(): string;
  // The stored or the default url, without a trailing slash
  getBaseUrl(): string;
  setBaseUrl(url: string): void;
  isSignedIn(): boolean;
  signOut(): void;
  // Whether the error means signing in again, signing out if it does
  handleAuthError(e: unknown): boolean;
  // The user code to approve, null when the sign in can't be started
  beginSignIn(): Promise<string | null>;
  // A request with the session: checks it, and makes the phone ask for the
  // network permissions
  checkSession(): Promise<unknown>;
  blocked(): Promise<string[]>;
  // Updates the watch
  refresh(): unknown;
}

function isValidUrl(url: string) {
  return /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)([:/]|$))\S*$/.test(
    url,
  );
}

async function load(deps: ConfigMessagesDeps): Promise<ConfigState> {
  let reachable = false;
  let signInCode: string | null = null;
  if (deps.isSignedIn()) {
    try {
      await deps.checkSession();
      reachable = true;
    } catch (e) {
      console.error("Failed to check the session", String(e));
      if (deps.handleAuthError(e)) signInCode = await deps.beginSignIn();
    }
  } else {
    signInCode = await deps.beginSignIn();
  }
  const base = deps.getBaseUrl();
  let webUrl: string | null = null;
  if (signInCode !== null) {
    webUrl = `${base}/watch?user_code=${encodeURIComponent(signInCode)}`;
  } else if (reachable) {
    webUrl = `${base}/`;
  }
  return {
    backendUrl: deps.getStoredUrl(),
    defaultUrl: deps.defaultUrl,
    // After the requests, a rejected session signs out
    signedIn: deps.isSignedIn(),
    signInCode,
    webUrl,
    // After the requests, those are what makes the phone ask the user
    blocked: await deps.blocked(),
  };
}

async function save(
  result: ConfigResult,
  deps: ConfigMessagesDeps,
): Promise<ConfigReply> {
  const { backendUrl } = result;
  if (backendUrl && !isValidUrl(backendUrl)) {
    return { error: "The backend URL has to start with https://" };
  }
  deps.setBaseUrl(backendUrl || "");
  // Not awaited, the page waits for the reply
  deps.refresh();
  return { ok: true };
}

// Answers a message from the config page. Never rejects: the page would be
// left waiting.
export async function handleConfigMessage(
  message: unknown,
  deps: ConfigMessagesDeps,
): Promise<ConfigReply> {
  const { type, result } = (message ?? {}) as {
    type?: string;
    result?: ConfigResult;
  };
  try {
    if (type === "load") return await load(deps);
    if (type === "save" && result) return await save(result, deps);
    if (type === "signOut") {
      deps.signOut();
      // Makes the watch show that it has to sign in
      deps.refresh();
      return { ok: true };
    }
    return { error: "Unknown message" };
  } catch (e) {
    console.error("Failed to handle config message", type, String(e));
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
