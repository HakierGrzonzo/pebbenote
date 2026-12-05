// A client of WS /api/events, which tells which notes changed. Events carry
// the note id, the version of its text and its title: the note is refetched
// through the normal routes. The same as fe/src/noteEvents.ts.

/**
 * A note changed, its text is at version and it has the title, or anything
 * shown may have (signed in again, events lost)
 */
export type NoteEvent =
  | { type: "note_changed"; noteId: string; version: number; title: string }
  | { type: "all" };

export type AuthMessage =
  | { type: "auth"; token: string }
  | { type: "auth"; share_token: string };

/** The parts of a WebSocket the client uses, so tests can fake it */
export interface EventSocket {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  send(data: string): void;
  close(code?: number): void;
}

export interface NoteEventsOptions {
  url: string;
  /** The first message, with a fresh token. Null when not signed in. */
  auth(): Promise<AuthMessage | null>;
  onEvent(event: NoteEvent): void;
  /** The socket connected (the server took the token) or lost it */
  onConnection?(online: boolean): void;
  /** The share link doesn't work (anymore) */
  onLinkInvalid?(): void;
  connect?(url: string): EventSocket;
}

// The token is missing, not valid or has expired: get a fresh one
const CLOSE_UNAUTHORIZED = 4401;
// The share link doesn't work: don't come back
const CLOSE_INVALID_LINK = 4404;
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 30_000;

// PebbleKit JS has the WebSocket of browsers. Its handlers take the event
// types of the DOM, these take only what is read.
function phoneSocket(url: string): EventSocket {
  return new WebSocket(url) as unknown as EventSocket;
}

/** ws(s)://<backend>/api/events, from the http(s) url of the backend */
export function eventsUrl(base: string): string {
  return base.replace(/\/+$/, "").replace(/^http/i, "ws") + "/api/events";
}

// ready: whether the server took the token, so a 4401 is the token expiring
type Open = { state: "open"; socket: EventSocket; ready: boolean };

type State =
  | { state: "stopped" }
  // Getting the token, the socket opens once it is there
  | { state: "signing-in" }
  | Open
  | { state: "waiting"; timer: ReturnType<typeof setTimeout> };

export class NoteEvents {
  private current: State = { state: "stopped" };
  private retryMs = RETRY_MIN_MS;
  // Null until the first connect succeeds or fails
  private online: boolean | null = null;

  constructor(private readonly options: NoteEventsOptions) {}

  start(): void {
    if (this.current.state === "stopped") this.connect();
  }

  stop(): void {
    const current = this.current;
    this.current = { state: "stopped" };
    if (current.state === "open") current.socket.close(1000);
    if (current.state === "waiting") clearTimeout(current.timer);
    // Nothing to tell when it never got online
    if (this.online) this.setOnline(false);
  }

  private setOnline(online: boolean): void {
    if (online === this.online) return;
    this.online = online;
    this.options.onConnection?.(online);
  }

  private async connect(): Promise<void> {
    const signingIn: State = { state: "signing-in" };
    this.current = signingIn;
    let message: AuthMessage | null;
    try {
      message = await this.options.auth();
    } catch (e) {
      // Like Keycloak being down, may work later
      console.error("Failed to get a token for note events", String(e));
      if (this.current === signingIn) this.retry();
      return;
    }
    if (this.current !== signingIn) return;
    if (message === null) {
      this.current = { state: "stopped" };
      this.setOnline(false);
      return;
    }
    const connect = this.options.connect ?? phoneSocket;
    const socket = connect(this.options.url);
    const open: Open = { state: "open", socket, ready: false };
    this.current = open;
    // Sent once it opens: a browser WebSocket queues nothing while connecting
    socket.onopen = () => socket.send(JSON.stringify(message));
    socket.onmessage = ({ data }) => {
      if (this.current === open) this.receive(open, data);
    };
    socket.onclose = ({ code }) => {
      if (this.current === open) this.closed(code, open.ready);
    };
  }

  private receive(open: Open, data: unknown): void {
    let event: {
      type?: unknown;
      note_id?: unknown;
      version?: unknown;
      title?: unknown;
    };
    try {
      event = JSON.parse(String(data));
    } catch {
      return;
    }
    if (event.type === "ready") {
      open.ready = true;
      this.retryMs = RETRY_MIN_MS;
      this.setOnline(true);
      this.options.onEvent({ type: "all" });
    } else if (event.type === "resync") {
      this.options.onEvent({ type: "all" });
    } else if (
      event.type === "note_changed" &&
      typeof event.note_id === "string" &&
      typeof event.version === "number" &&
      typeof event.title === "string"
    ) {
      this.options.onEvent({
        type: "note_changed",
        noteId: event.note_id,
        version: event.version,
        title: event.title,
      });
    }
  }

  private closed(code: number, wasReady: boolean): void {
    if (code === CLOSE_UNAUTHORIZED && wasReady) {
      // The token expired, a fresh one gets in at once: still online
      this.connect();
      return;
    }
    this.setOnline(false);
    if (code === CLOSE_INVALID_LINK) {
      this.current = { state: "stopped" };
      this.options.onLinkInvalid?.();
    } else {
      this.retry();
    }
  }

  private retry(): void {
    this.setOnline(false);
    const timer = setTimeout(() => this.connect(), this.retryMs);
    this.current = { state: "waiting", timer };
    this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
  }
}
