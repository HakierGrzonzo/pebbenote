import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { networkPermission } from "./permissions";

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
    ["https://[2001:db8::1]/", "Internet/2001:db8::1"],
    ["ftp://example.com", null],
    ["not a url", null],
  ];
  for (const [url, expected] of cases) {
    test(url, () => assert.equal(networkPermission(url), expected));
  }
});
