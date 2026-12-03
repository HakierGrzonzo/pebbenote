import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import type { ConfigResult } from "./config";
import {
  handleConfigMessage,
  type ConfigMessagesDeps,
  type ConfigState,
} from "./configMessages";

const RESULT: ConfigResult = { backendUrl: "https://notes.example.com" };

let calls: string[];

function makeDeps(
  overrides: Partial<ConfigMessagesDeps> = {},
): ConfigMessagesDeps {
  return {
    defaultUrl: "https://default.example.com",
    getStoredUrl: () => "",
    getBaseUrl: () => "https://default.example.com",
    setBaseUrl: (url) => calls.push(`url ${url}`),
    isSignedIn: () => true,
    signOut: () => calls.push("signOut"),
    handleAuthError: () => false,
    beginSignIn: async () => "ABCD-EFGH",
    checkSession: async () => {
      calls.push("check");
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

  test("signed in: the web app", async () => {
    assert.deepEqual(await load(makeDeps()), {
      backendUrl: "",
      defaultUrl: "https://default.example.com",
      signedIn: true,
      signInCode: null,
      webUrl: "https://default.example.com/",
      blocked: [],
    });
    assert.deepEqual(calls, ["check"]);
  });

  test("signed out: approving the code in the web app", async () => {
    const state = await load(makeDeps({ isSignedIn: () => false }));
    assert.equal(state.signedIn, false);
    assert.equal(state.signInCode, "ABCD-EFGH");
    assert.equal(
      state.webUrl,
      "https://default.example.com/watch?user_code=ABCD-EFGH",
    );
    assert.deepEqual(calls, []);
  });

  test("the web app is on the stored backend", async () => {
    const state = await load(
      makeDeps({ getBaseUrl: () => "https://notes.example.com" }),
    );
    assert.equal(state.webUrl, "https://notes.example.com/");
  });

  test("a sign in that can't start: no link", async () => {
    const state = await load(
      makeDeps({ isSignedIn: () => false, beginSignIn: async () => null }),
    );
    assert.equal(state.signInCode, null);
    assert.equal(state.webUrl, null);
  });

  const checkSession = () => Promise.reject(new Error("failed"));

  test("an ended session: approving a new code", async () => {
    let signedIn = true;
    const state = await load(
      makeDeps({
        checkSession,
        isSignedIn: () => signedIn,
        handleAuthError: () => {
          signedIn = false;
          return true;
        },
      }),
    );
    assert.equal(state.signedIn, false);
    assert.equal(state.signInCode, "ABCD-EFGH");
  });

  test("a blocked backend: no link, but the permission", async () => {
    const order: string[] = [];
    const state = await load(
      makeDeps({
        checkSession: () => {
          order.push("request");
          return checkSession();
        },
        blocked: async () => {
          order.push("check");
          return ["Internet/notes.example.com"];
        },
      }),
    );
    assert.equal(state.webUrl, null);
    assert.equal(state.signInCode, null);
    assert.equal(state.signedIn, true);
    assert.deepEqual(state.blocked, ["Internet/notes.example.com"]);
    // The request is what makes the phone ask
    assert.deepEqual(order, ["request", "check"]);
  });
});

describe("save", () => {
  const save = (result: ConfigResult, deps = makeDeps()) =>
    handleConfigMessage({ type: "save", result }, deps);

  test("sets the url and updates the watch", async () => {
    assert.deepEqual(await save(RESULT), { ok: true });
    assert.deepEqual(calls, ["url https://notes.example.com", "refresh"]);
  });

  test("an empty url goes back to the default", async () => {
    await save({ backendUrl: "" });
    assert.equal(calls[0], "url ");
  });

  test("an invalid url changes nothing", async () => {
    const reply = await save({ backendUrl: "http://example.com" });
    assert.ok("error" in reply);
    assert.deepEqual(calls, []);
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
