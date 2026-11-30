// Types only: config.ts needs the generated env.ts, which tests run without
import type { ConfigNote, ConfigResult } from "./config";

// What the config page (src/config.html) shows
export type ConfigState = {
  // Empty when the default is used
  backendUrl: string;
  defaultUrl: string;
  // Also when the notes can't be loaded
  signedIn: boolean;
  // null when they can't be loaded
  notes: ConfigNote[] | null;
  // Set when the user has to sign in
  signInUrl: string | null;
  // Permissions the user has to allow
  blocked: string[];
};

export type ConfigReply =
  | ConfigState
  | { ok: true }
  // unchanged: nothing was saved, so the same changes can be sent again
  | { error: string; unchanged?: true };

export interface ConfigMessagesDeps {
  defaultUrl: string;
  getStoredUrl(): string;
  setBaseUrl(url: string): void;
  isSignedIn(): boolean;
  signOut(): void;
  // Whether the error means signing in again, signing out if it does
  handleAuthError(e: unknown): boolean;
  // The url to sign in at, null when it can't be started
  beginSignIn(): Promise<string | null>;
  listNotes(): Promise<ConfigNote[]>;
  applyChanges(result: ConfigResult): Promise<void>;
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
  let notes: ConfigNote[] | null = null;
  let signInUrl: string | null = null;
  if (deps.isSignedIn()) {
    try {
      notes = await deps.listNotes();
    } catch (e) {
      console.error("Failed to list notes", String(e));
      if (deps.handleAuthError(e)) signInUrl = await deps.beginSignIn();
    }
  } else {
    signInUrl = await deps.beginSignIn();
  }
  return {
    backendUrl: deps.getStoredUrl(),
    defaultUrl: deps.defaultUrl,
    // After the requests, a rejected session signs out
    signedIn: deps.isSignedIn(),
    notes,
    signInUrl,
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
    return {
      error: "The backend URL has to start with https://",
      unchanged: true,
    };
  }
  deps.setBaseUrl(backendUrl || "");
  // No await in try/finally: pkts compiles it to calls of missing helpers
  const error = await deps.applyChanges(result).then(
    () => null,
    (e: unknown) => e ?? new Error("Unknown error"),
  );
  // Not awaited, the page waits for the reply
  deps.refresh();
  if (error !== null) throw error;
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
