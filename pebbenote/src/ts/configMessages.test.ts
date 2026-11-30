import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import type { ConfigNote, ConfigResult } from "./config";
import {
  handleConfigMessage,
  type ConfigMessagesDeps,
  type ConfigState,
} from "./configMessages";

const NOTE: ConfigNote = {
  note_id: "n1",
  title: "Groceries",
  is_default: true,
  share_url: null,
  share_expires_at: null,
};

const RESULT: ConfigResult = {
  backendUrl: "https://notes.example.com",
  newNotes: ["milk"],
  deletedIds: [],
  defaultId: null,
};

let calls: string[];

function makeDeps(
  overrides: Partial<ConfigMessagesDeps> = {},
): ConfigMessagesDeps {
  return {
    defaultUrl: "https://default.example.com",
    getStoredUrl: () => "",
    setBaseUrl: (url) => calls.push(`url ${url}`),
    isSignedIn: () => true,
    signOut: () => calls.push("signOut"),
    handleAuthError: () => false,
    beginSignIn: async () => "https://auth.example.com/device",
    listNotes: async () => [NOTE],
    applyChanges: async () => {
      calls.push("apply");
    },
    blocked: async () => [],
    refresh: () => calls.push("refresh"),
    ...overrides,
  };
}

beforeEach(() => {
  calls = [];
});

describe("load", () => {
  const load = (deps: ConfigMessagesDeps) =>
    handleConfigMessage({ type: "load" }, deps) as Promise<ConfigState>;

  test("signed in: the notes", async () => {
    assert.deepEqual(await load(makeDeps()), {
      backendUrl: "",
      defaultUrl: "https://default.example.com",
      signedIn: true,
      notes: [NOTE],
      signInUrl: null,
      blocked: [],
    });
  });

  test("signed out: the sign in url", async () => {
    const state = await load(makeDeps({ isSignedIn: () => false }));
    assert.equal(state.signedIn, false);
    assert.equal(state.notes, null);
    assert.equal(state.signInUrl, "https://auth.example.com/device");
  });

  const listNotes = () => Promise.reject(new Error("failed"));

  test("an ended session: the sign in url", async () => {
    let signedIn = true;
    const state = await load(
      makeDeps({
        listNotes,
        isSignedIn: () => signedIn,
        handleAuthError: () => {
          signedIn = false;
          return true;
        },
      }),
    );
    assert.equal(state.signedIn, false);
    assert.equal(state.notes, null);
    assert.equal(state.signInUrl, "https://auth.example.com/device");
  });

  test("a blocked backend: neither, but the permission", async () => {
    const order: string[] = [];
    const state = await load(
      makeDeps({
        listNotes: () => {
          order.push("request");
          return listNotes();
        },
        blocked: async () => {
          order.push("check");
          return ["Internet/notes.example.com"];
        },
      }),
    );
    assert.equal(state.notes, null);
    assert.equal(state.signInUrl, null);
    assert.equal(state.signedIn, true);
    assert.deepEqual(state.blocked, ["Internet/notes.example.com"]);
    // The request is what makes the phone ask
    assert.deepEqual(order, ["request", "check"]);
  });
});

describe("save", () => {
  const save = (result: ConfigResult, deps = makeDeps()) =>
    handleConfigMessage({ type: "save", result }, deps);

  test("sets the url, then applies the changes and updates the watch", async () => {
    assert.deepEqual(await save(RESULT), { ok: true });
    assert.deepEqual(calls, [
      "url https://notes.example.com",
      "apply",
      "refresh",
    ]);
  });

  test("an empty url goes back to the default", async () => {
    await save({ ...RESULT, backendUrl: "" });
    assert.equal(calls[0], "url ");
  });

  test("an invalid url changes nothing", async () => {
    const reply = await save({ ...RESULT, backendUrl: "http://example.com" });
    assert.ok("error" in reply && reply.unchanged);
    assert.deepEqual(calls, []);
  });

  test("failed changes are an error, the watch is still updated", async () => {
    const applyChanges = () => Promise.reject(new Error("Network error"));
    assert.deepEqual(await save(RESULT, makeDeps({ applyChanges })), {
      error: "Network error",
    });
    assert.deepEqual(calls, ["url https://notes.example.com", "refresh"]);
  });

  test("doesn't wait for the watch", async () => {
    const refresh = () => new Promise(() => {});
    assert.deepEqual(await save(RESULT, makeDeps({ refresh })), { ok: true });
  });
});

test("signOut signs out, then updates the watch", async () => {
  assert.deepEqual(await handleConfigMessage({ type: "signOut" }, makeDeps()), {
    ok: true,
  });
  assert.deepEqual(calls, ["signOut", "refresh"]);
});

describe("other messages get an error", () => {
  for (const message of [null, undefined, "load", {}, { type: "save" }]) {
    test(JSON.stringify(message) ?? "undefined", async () => {
      assert.deepEqual(await handleConfigMessage(message, makeDeps()), {
        error: "Unknown message",
      });
    });
  }
});
