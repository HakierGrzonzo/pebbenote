import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  PermissionState,
  PermissionWatcher,
  blockedPermissions,
  networkPermission,
  queryPermission,
} from "./permissions";

describe("networkPermission", () => {
  const cases: [string, string | null][] = [
    ["https://notes.example.com", "Internet/notes.example.com"],
    ["https://Notes.Example.com:8443/a?b#c", "Internet/notes.example.com"],
    ["https://example.com./", "Internet/example.com"],
    ["https://example.com?next=http://localhost", "Internet/example.com"],
    ["https://user@example.com/", "Internet/example.com"],
    ["https://localhost.example.com", "Internet/localhost.example.com"],
    ["https://8.8.8.8", "Internet/8.8.8.8"],
    ["https://172.32.0.1", "Internet/172.32.0.1"],
    ["https://10.example.com", "Internet/10.example.com"],
    ["http://localhost:8000", "LocalNetwork"],
    ["http://127.0.0.1:8000/", "LocalNetwork"],
    ["https://10.0.0.2", "LocalNetwork"],
    ["https://172.16.0.1", "LocalNetwork"],
    ["https://192.168.1.10:8000", "LocalNetwork"],
    ["https://100.64.0.1", "LocalNetwork"],
    ["https://server.local", "LocalNetwork"],
    ["https://server.home.arpa", "LocalNetwork"],
    ["https://server.internal", "LocalNetwork"],
    ["https://[::1]:8000", "LocalNetwork"],
    ["https://[fd00::1]/", "LocalNetwork"],
    ["https://[fe80::1]/", "LocalNetwork"],
    ["https://[::ffff:10.0.0.1]/", "LocalNetwork"],
    ["https://[::ffff:a00:1]/", "LocalNetwork"],
    ["https://[::ffff:8.8.8.8]/", "Internet/::ffff:8.8.8.8"],
    ["https://[2001:db8::1]/", "Internet/2001:db8::1"],
    ["https://169.254.1.1", "LocalNetwork"],
    ["https://0.0.0.0:8000", "LocalNetwork"],
    ["ftp://example.com", null],
    ["not a url", null],
  ];
  for (const [url, expected] of cases) {
    test(url, () => assert.equal(networkPermission(url), expected));
  }
});

describe("blockedPermissions", () => {
  const urls = ["https://a.example.com/x", "https://b.example.com"];

  function query(states: Record<string, PermissionState>) {
    return async (permission: string) => states[permission];
  }

  test("lists the ones waiting for an answer and the denied ones", async () => {
    assert.deepEqual(
      await blockedPermissions(
        urls,
        query({
          "Internet/a.example.com": "prompt",
          "Internet/b.example.com": "denied",
        }),
      ),
      ["Internet/a.example.com", "Internet/b.example.com"],
    );
  });

  test("leaves out the granted ones", async () => {
    assert.deepEqual(
      await blockedPermissions(
        urls,
        query({
          "Internet/a.example.com": "granted",
          "Internet/b.example.com": "denied",
        }),
      ),
      ["Internet/b.example.com"],
    );
  });

  test("asks once for urls that need the same one", async () => {
    const asked: string[] = [];
    await blockedPermissions(
      ["http://localhost:8000", "http://localhost:8080/realms/x"],
      async (permission) => {
        asked.push(permission);
        return "granted";
      },
    );
    assert.deepEqual(asked, ["LocalNetwork"]);
  });

  test("a failed check blocks nothing", async (t) => {
    t.mock.method(console, "error", () => {});
    const failing = () => Promise.reject(new Error("no bridge"));
    assert.deepEqual(await blockedPermissions(urls, failing), []);
  });

  test("a phone app without permissions blocks nothing", async () => {
    const global = globalThis as { Pebble?: unknown };
    global.Pebble = {};
    try {
      assert.equal(await queryPermission("LocalNetwork"), "granted");
      assert.deepEqual(await blockedPermissions(urls), []);
    } finally {
      delete global.Pebble;
    }
  });
});

describe("PermissionWatcher", () => {
  test("reports once allowed, and can wait again", async () => {
    const answers = [["LocalNetwork"], [], []];
    let allowed = 0;
    const watcher = new PermissionWatcher({
      blocked: async () => answers.shift()!,
      onAllowed: () => allowed++,
      sleep: async () => {},
    });
    await Promise.all([watcher.watch(), watcher.watch()]);
    assert.equal(allowed, 1);
    assert.equal(answers.length, 1);
    await watcher.watch();
    assert.equal(allowed, 2);
  });

  test("gives up after five minutes", async () => {
    let waited = 0;
    const watcher = new PermissionWatcher({
      blocked: async () => ["LocalNetwork"],
      onAllowed: () => assert.fail("not allowed"),
      sleep: async (ms) => {
        waited += ms;
      },
    });
    await watcher.watch();
    assert.equal(waited, 5 * 60 * 1000);
  });
});
