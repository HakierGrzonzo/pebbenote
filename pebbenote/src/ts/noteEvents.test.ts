import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import {
  AuthMessage,
  EventSocket,
  NoteEvent,
  NoteEvents,
  eventsUrl,
} from "./noteEvents";

// Lets pending promise callbacks and awaits run
const flush = () => new Promise((resolve) => setImmediate(resolve));

class FakeSocket implements EventSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  sent: string[] = [];
  closedWith: number | undefined;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(data);
  }
  close(code?: number) {
    this.closedWith = code;
  }
  receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

let sockets: FakeSocket[];
let events: NoteEvent[];
let linkInvalid: number;
let connection: boolean[];
let auth: () => Promise<AuthMessage | null>;

function start() {
  const noteEvents = new NoteEvents({
    url: "ws://backend/api/events",
    auth: () => auth(),
    onEvent: (event) => events.push(event),
    onLinkInvalid: () => linkInvalid++,
    onConnection: (online) => connection.push(online),
    connect: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
  });
  noteEvents.start();
  return noteEvents;
}

// The last socket, opened and signed in
async function signedIn() {
  await flush();
  const socket = sockets[sockets.length - 1];
  socket.onopen?.();
  socket.receive({ type: "ready" });
  return socket;
}

async function tick(ms: number) {
  mock.timers.tick(ms);
  await flush();
}

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  sockets = [];
  events = [];
  linkInvalid = 0;
  connection = [];
  let tokens = 0;
  auth = async () => ({ type: "auth", token: `t${++tokens}` });
});

afterEach(() => {
  mock.timers.reset();
});

describe("eventsUrl", () => {
  it("swaps the scheme", () => {
    assert.equal(
      eventsUrl("http://localhost:8000"),
      "ws://localhost:8000/api/events",
    );
    assert.equal(
      eventsUrl("https://example.com/"),
      "wss://example.com/api/events",
    );
  });
});

describe("NoteEvents", () => {
  it("signs in with the first message", async () => {
    start();
    await flush();
    assert.equal(sockets[0].url, "ws://backend/api/events");
    assert.deepEqual(sockets[0].sent, []);
    sockets[0].onopen?.();
    assert.deepEqual(sockets[0].sent, [
      JSON.stringify({ type: "auth", token: "t1" }),
    ]);
  });

  it("passes the events on", async () => {
    start();
    const socket = await signedIn();
    socket.receive({
      type: "note_changed",
      note_id: "n1",
      version: 2,
      title: "T",
    });
    socket.receive({ type: "resync" });
    socket.receive({ type: "something new" });
    socket.onmessage?.({ data: "not json" });
    assert.deepEqual(events, [
      { type: "all" },
      { type: "note_changed", noteId: "n1", version: 2, title: "T" },
      { type: "all" },
    ]);
  });

  it("opens no socket when not signed in", async () => {
    auth = async () => null;
    start();
    await flush();
    await tick(60_000);
    assert.deepEqual(sockets, []);
  });

  it("reconnects at once with a fresh token when the token expires", async () => {
    start();
    const socket = await signedIn();
    socket.onclose?.({ code: 4401 });
    await flush();
    assert.equal(sockets.length, 2);
    sockets[1].onopen?.();
    assert.deepEqual(sockets[1].sent, [
      JSON.stringify({ type: "auth", token: "t2" }),
    ]);
  });

  it("waits before retrying a token that was never taken", async () => {
    start();
    await flush();
    sockets[0].onclose?.({ code: 4401 });
    await flush();
    assert.equal(sockets.length, 1);
    await tick(1000);
    assert.equal(sockets.length, 2);
  });

  it("retries with a growing delay, reset once signed in", async () => {
    start();
    await flush();
    sockets[0].onclose?.({ code: 1006 });
    await tick(1000);
    assert.equal(sockets.length, 2);
    sockets[1].onclose?.({ code: 1006 });
    await tick(1999);
    assert.equal(sockets.length, 2);
    await tick(1);
    assert.equal(sockets.length, 3);

    const socket = await signedIn();
    socket.onclose?.({ code: 1006 });
    await tick(1000);
    assert.equal(sockets.length, 4);
  });

  it("retries when the token can not be had", async (t) => {
    t.mock.method(console, "error", () => {});
    auth = async () => {
      throw new Error("down");
    };
    start();
    await flush();
    assert.deepEqual(sockets, []);
    auth = async () => ({ type: "auth", token: "t" });
    await tick(1000);
    assert.equal(sockets.length, 1);
  });

  it("stops for a link that does not work", async () => {
    start();
    const socket = await signedIn();
    socket.onclose?.({ code: 4404 });
    await tick(60_000);
    assert.equal(linkInvalid, 1);
    assert.equal(sockets.length, 1);
  });

  it("closes on stop and does not come back", async () => {
    const noteEvents = start();
    const socket = await signedIn();
    noteEvents.stop();
    assert.equal(socket.closedWith, 1000);
    socket.onclose?.({ code: 1000 });
    socket.receive({ type: "resync" });
    await tick(60_000);
    assert.equal(sockets.length, 1);
    assert.equal(events.length, 1);
  });

  it("opens nothing when stopped while getting the token", async () => {
    start().stop();
    await flush();
    assert.deepEqual(sockets, []);
  });

  it("cancels a pending retry on stop", async () => {
    const noteEvents = start();
    await flush();
    sockets[0].onclose?.({ code: 1006 });
    noteEvents.stop();
    await tick(60_000);
    assert.equal(sockets.length, 1);
  });
});

describe("NoteEvents connection", () => {
  it("is online once the token is taken", async () => {
    start();
    await flush();
    sockets[0].onopen?.();
    assert.deepEqual(connection, []);
    sockets[0].receive({ type: "ready" });
    assert.deepEqual(connection, [true]);
  });

  it("is offline when the socket closes, online again after", async () => {
    start();
    const socket = await signedIn();
    socket.onclose?.({ code: 1006 });
    assert.deepEqual(connection, [true, false]);
    await tick(1000);
    await signedIn();
    assert.deepEqual(connection, [true, false, true]);
  });

  it("stays online through a token refresh", async () => {
    start();
    const socket = await signedIn();
    socket.onclose?.({ code: 4401 });
    await signedIn();
    assert.deepEqual(connection, [true]);
  });

  it("is offline when signed out during a token refresh", async () => {
    start();
    const socket = await signedIn();
    auth = async () => null;
    socket.onclose?.({ code: 4401 });
    await flush();
    assert.deepEqual(connection, [true, false]);
  });

  it("is offline once when it can not get online", async (t) => {
    t.mock.method(console, "error", () => {});
    auth = async () => {
      throw new Error("down");
    };
    start();
    await tick(1000);
    await tick(2000);
    assert.deepEqual(connection, [false]);
  });

  it("reports nothing on a stop before connecting", async () => {
    start().stop();
    await flush();
    assert.deepEqual(connection, []);
  });

  it("is offline on stop", async () => {
    const noteEvents = start();
    await signedIn();
    noteEvents.stop();
    assert.deepEqual(connection, [true, false]);
  });
});
