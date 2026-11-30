import assert from "node:assert/strict";
import { test } from "node:test";

import type { NoteModel } from "./api";
import { addShareUrls } from "./shareLinks";

const EXPIRES_AT = "2026-12-07T12:00:00Z";

function note(note_id: string): NoteModel {
  return {
    note_id,
    content: "secret text",
    title: `Note ${note_id}`,
    is_default: note_id === "a",
    updated_at: "2026-11-30T12:00:00Z",
    version: 1,
  };
}

const api = {
  shareNote: async (noteId: string) => ({
    path: `/shared/token-${noteId}`,
    expires_at: EXPIRES_AT,
  }),
};

test("adds the link and its expiry to what the page shows", async () => {
  assert.deepEqual(await addShareUrls([note("a")], api, "https://be.example"), [
    {
      note_id: "a",
      title: "Note a",
      is_default: true,
      share_url: "https://be.example/shared/token-a",
      share_expires_at: EXPIRES_AT,
    },
  ]);
});

test("a failed link leaves the other notes theirs", async () => {
  const failing = {
    shareNote: async (noteId: string) => {
      if (noteId === "b") throw new Error("Not Found");
      return api.shareNote(noteId);
    },
  };

  const notes = await addShareUrls(
    [note("a"), note("b"), note("c")],
    failing,
    "http://localhost:8000",
  );

  assert.deepEqual(
    notes.map((n) => [n.note_id, n.share_url, n.share_expires_at]),
    [
      ["a", "http://localhost:8000/shared/token-a", EXPIRES_AT],
      ["b", null, null],
      ["c", "http://localhost:8000/shared/token-c", EXPIRES_AT],
    ],
  );
});

test("no notes, no links", async () => {
  assert.deepEqual(await addShareUrls([], api, "https://be.example"), []);
});
