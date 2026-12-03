import assert from "node:assert/strict";
import { test } from "node:test";

import { NoteAccess, ShareAccess, type NoteModel } from "./api";
import { addShareUrls } from "./shareLinks";

function note(note_id: string, access = NoteAccess.OWNER): NoteModel {
  return {
    note_id,
    content: "secret text",
    title: `Note ${note_id}`,
    is_default: note_id === "a",
    updated_at: "2026-11-30T12:00:00Z",
    version: 1,
    access,
  };
}

const api = {
  shareNote: async (noteId: string) => ({
    note_share_id: `share-${noteId}`,
    access: ShareAccess.READ,
    path: `/shared/token-${noteId}`,
    created_at: "2026-11-30T12:00:00Z",
  }),
};

test("adds the link to what the page shows", async () => {
  assert.deepEqual(await addShareUrls([note("a")], api, "https://be.example"), [
    {
      note_id: "a",
      title: "Note a",
      is_default: true,
      share_url: "https://be.example/shared/token-a",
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
    notes.map((n) => [n.note_id, n.share_url]),
    [
      ["a", "http://localhost:8000/shared/token-a"],
      ["b", null],
      ["c", "http://localhost:8000/shared/token-c"],
    ],
  );
});

test("notes shared with the user get no link", async () => {
  const asked: string[] = [];
  const recording = {
    shareNote: async (noteId: string) => {
      asked.push(noteId);
      return api.shareNote(noteId);
    },
  };

  const notes = await addShareUrls(
    [note("a"), note("b", NoteAccess.WRITE)],
    recording,
    "https://be.example",
  );

  assert.deepEqual(asked, ["a"]);
  assert.equal(notes[1].share_url, null);
});

test("no notes, no links", async () => {
  assert.deepEqual(await addShareUrls([], api, "https://be.example"), []);
});
