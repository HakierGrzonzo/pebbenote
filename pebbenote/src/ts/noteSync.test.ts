import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  ActionEditModel,
  ActionStatus,
  ApiError,
  NoteAccess,
  NoteModel,
  NoteUpdateModel,
  NoteViewModel,
} from "./api";
import type { ApiRequestOptions } from "./api/core/ApiRequestOptions";
import { ActionsApi, NoteSync, NotesApi, WatchMessage } from "./noteSync";

function apiError(status: number, body: unknown = null) {
  const request: ApiRequestOptions = { method: "GET", url: "" };
  return new ApiError(
    request,
    { url: "", ok: false, status, statusText: "", body },
    `HTTP ${status}`,
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function toModel(note: NoteViewModel): NoteModel {
  const { note_id, content, title, is_default, updated_at, version, access } =
    note;
  return { note_id, content, title, is_default, updated_at, version, access };
}

// An in-memory backend and watch. The encoded note is just its content, under
// Content, so tests read what the watch shows from the sent messages.
class Fake {
  notes: NoteViewModel[] = [];
  sent: WatchMessage[] = [];
  // Whether each failure was reported to the user
  failures: boolean[] = [];
  edits: string[] = [];
  appliedTo: string[] = [];

  addNote(note_id: string, content: string, version = 1) {
    this.notes.push({
      note_id,
      content,
      title: content.split("\n")[0],
      version,
      access: NoteAccess.OWNER,
      is_default: this.notes.length === 0,
      updated_at: new Date().toISOString(),
      actions: [],
      last_modified: `${note_id} v${version}`,
    });
  }

  note(id: string) {
    const note = this.notes.find((n) =>
      id === "default" ? n.is_default : n.note_id === id,
    );
    if (!note) throw apiError(404);
    return note;
  }

  // Changes a note like the backend would
  change(id: string, changes: Partial<NoteViewModel>) {
    const note = this.note(id);
    Object.assign(note, changes);
    note.last_modified = `${id} v${note.version} ${Math.random()}`;
  }

  notesApi: NotesApi = {
    listNotes: async () => this.notes.map(toModel),
    getNoteById: async (id, ifModifiedSince) => {
      const note = this.note(id);
      if (ifModifiedSince === note.last_modified) throw apiError(304);
      return structuredClone(note);
    },
    editNoteById: async (id: string, edit: NoteUpdateModel) =>
      this.editNote(id, edit),
    setDefaultNote: async (id) => {
      for (const n of this.notes) n.is_default = n.note_id === id;
      return toModel(this.note(id));
    },
  };

  async editNote(id: string, edit: NoteUpdateModel) {
    this.edits.push(id);
    const note = this.note(id);
    if (edit.base_version != null && edit.base_version !== note.version) {
      throw apiError(409, { detail: "conflict", current: toModel(note) });
    }
    this.change(id, { content: edit.content, version: note.version + 1 });
    return toModel(note);
  }

  actionsApi: ActionsApi = {
    applyAction: async (payload: ActionEditModel) => this.applyAction(payload),
  };

  // Queues a dictation, the AI applies it later
  async applyAction({ note_id, action }: ActionEditModel) {
    this.appliedTo.push(note_id);
    const now = new Date().toISOString();
    return {
      action: {
        note_action_id: `${note_id}-action`,
        note_id,
        action,
        status: ActionStatus.PENDING,
        created_at: now,
        updated_at: now,
      },
    };
  }

  sync = new NoteSync({
    api: () => ({ notes: this.notesApi, actions: this.actionsApi }),
    send: (message) => this.sent.push(message),
    encode: (content) => ({ Content: content }),
    onFailure: (_e, report) => this.failures.push(report),
  });

  // What the watch shows: the last note sent
  get shown() {
    return this.sent.findLast((m) => "Content" in m)?.Content;
  }

  get last() {
    return this.sent[this.sent.length - 1];
  }
}

let fake: Fake;

beforeEach(async () => {
  fake = new Fake();
  fake.addNote("a", "A");
  fake.addNote("b", "B");
  fake.addNote("c", "C");
});

describe("switchNote", () => {
  it("steps through the list and wraps both ways", async () => {
    await fake.sync.refresh();
    assert.equal(fake.shown, "A");

    const seen = [];
    for (const step of [1, 1, 1, -1, -1]) {
      await fake.sync.switchNote(step);
      seen.push(fake.shown);
    }

    assert.deepEqual(seen, ["B", "C", "A", "C", "B"]);
    assert.equal(fake.note("default").note_id, "b");
  });

  it("resends the note when there is no other", async () => {
    fake.notes = fake.notes.slice(0, 1);
    await fake.sync.refresh();

    await fake.sync.switchNote(1);

    assert.equal(fake.sent.length, 2);
    assert.equal(fake.shown, "A");
  });

  it("reports a failed list", async () => {
    await fake.sync.refresh();
    fake.notesApi.listNotes = async () => {
      throw apiError(500);
    };

    await fake.sync.switchNote(1);

    assert.deepEqual(fake.failures, [true]);
    assert.equal(fake.sent.length, 2);
    assert.deepEqual(fake.last, { SwitchFailed: 1 });
  });

  it("reports a failed load of the new note", async () => {
    await fake.sync.refresh();
    fake.notesApi.getNoteById = async () => {
      throw apiError(500);
    };

    await fake.sync.switchNote(1);

    assert.deepEqual(fake.failures, [true]);
    assert.deepEqual(fake.last, { SwitchFailed: 1 });
  });
});

describe("loads in the background", () => {
  beforeEach(() => {
    fake.notesApi.getNoteById = async () => {
      throw apiError(500);
    };
  });

  it("fail quietly on refresh", async () => {
    await fake.sync.refresh();

    assert.deepEqual(fake.failures, [false]);
    assert.equal(fake.sent.length, 0);
  });

  it("fail quietly on resync", async () => {
    await fake.sync.resync();

    assert.deepEqual(fake.failures, [false]);
  });

  it("fail quietly on a change made elsewhere", async () => {
    fake.sync.shown = { noteId: "a", version: 1, content: "A" };

    await fake.sync.noteChanged("a", 2);

    assert.deepEqual(fake.failures, [false]);
  });
});

describe("after a switch", () => {
  it("drops the result of a delete on the old note", async () => {
    await fake.sync.refresh();
    const edit = deferred<void>();
    const editNote = fake.notesApi.editNoteById;
    fake.notesApi.editNoteById = async (id, body) => {
      await edit.promise;
      return editNote(id, body);
    };

    const deleting = fake.sync.deleteLines([0]);
    await fake.sync.switchNote(1);
    edit.resolve();
    await deleting;

    assert.equal(fake.note("a").content, "");
    assert.equal(fake.shown, "B");
  });

  it("applies a queued dictation to the note it was spoken on", async () => {
    await fake.sync.refresh();
    const first = deferred<void>();
    fake.actionsApi.applyAction = async (payload) => {
      await first.promise;
      return fake.applyAction(payload);
    };

    fake.sync.queueDictation("one");
    const dictations = fake.sync.queueDictation("two");
    await fake.sync.switchNote(1);
    first.resolve();
    await dictations;

    assert.deepEqual(fake.appliedTo, ["a", "a"]);
    assert.equal(fake.shown, "B");
  });
});

describe("queueDictation", () => {
  it("confirms a sent dictation, the note changes later", async () => {
    await fake.sync.refresh();
    let fetched = 0;
    const getNoteById = fake.notesApi.getNoteById;
    fake.notesApi.getNoteById = (id, since) => {
      fetched++;
      return getNoteById(id, since);
    };

    await fake.sync.queueDictation("add milk");

    assert.deepEqual(fake.appliedTo, ["a"]);
    assert.deepEqual(fake.last, { Sent: 1 });
    assert.equal(fetched, 0);
  });

  it("reports a failed request", async () => {
    await fake.sync.refresh();
    fake.actionsApi.applyAction = async () => {
      throw apiError(500);
    };

    await fake.sync.queueDictation("add milk");

    assert.deepEqual(fake.failures, [true]);
    assert.equal(fake.sent.length, 1);
  });
});

describe("deleteLines", () => {
  it("redoes the delete on a note changed meanwhile", async () => {
    fake.change("a", { content: "a\nb\nc" });
    await fake.sync.refresh();
    fake.change("a", { content: "new\na\nb\nc", version: 2 });

    await fake.sync.deleteLines([1]);

    assert.equal(fake.note("a").content, "new\na\nc");
    assert.equal(fake.shown, "new\na\nc");
    assert.deepEqual(fake.edits, ["a", "a"]);
  });

  it("gives up after three conflicts", async () => {
    await fake.sync.refresh();
    fake.notesApi.editNoteById = async (id) => {
      fake.edits.push(id);
      throw apiError(409, { current: toModel(fake.note(id)) });
    };

    await fake.sync.deleteLines([0]);

    assert.equal(fake.edits.length, 3);
    assert.deepEqual(fake.failures, [true]);
  });
});

describe("changes made elsewhere", () => {
  it("shows a newer version of the shown note", async () => {
    await fake.sync.refresh();
    fake.change("a", { content: "A edited", version: 2 });

    await fake.sync.noteChanged("a", 2);

    // The watch vibrates
    assert.deepEqual(fake.last, { Content: "A edited", Changed: 1 });
  });

  it("vibrates for a newer version a resync finds", async () => {
    await fake.sync.refresh();
    fake.change("a", { content: "A edited", version: 2 });

    await fake.sync.resync();

    assert.deepEqual(fake.last, { Content: "A edited", Changed: 1 });
  });

  it("does not vibrate for another note a resync finds", async () => {
    await fake.sync.refresh();
    await fake.notesApi.setDefaultNote("c");

    await fake.sync.resync();

    assert.deepEqual(fake.last, { Content: "C" });
  });

  it("does not vibrate for its own delete announced before the answer", async () => {
    await fake.sync.refresh();
    const editNote = fake.notesApi.editNoteById;
    fake.notesApi.editNoteById = async (id, body) => {
      const updated = await editNote(id, body);
      // The event of the edit arrives and is loaded first
      await fake.sync.noteChanged(id, updated.version);
      return updated;
    };

    await fake.sync.deleteLines([0]);

    assert.equal(fake.sent.length, 3);
    assert.ok(fake.sent.every((m) => !("Changed" in m)));
  });

  it("does not vibrate for the watch's own loads, switches and deletes", async () => {
    await fake.sync.refresh();
    await fake.sync.deleteLines([0]);
    await fake.sync.switchNote(1);
    await fake.sync.refresh();

    assert.equal(fake.sent.length, 4);
    assert.ok(fake.sent.every((m) => !("Changed" in m)));
  });

  it("does not refetch a version the watch has", async () => {
    await fake.sync.refresh();
    await fake.sync.deleteLines([0]);
    const sent = fake.sent.length;
    let fetched = 0;
    const getNoteById = fake.notesApi.getNoteById;
    fake.notesApi.getNoteById = (id, since) => {
      fetched++;
      return getNoteById(id, since);
    };

    await fake.sync.noteChanged("a", 2);

    assert.equal(fetched, 0);
    assert.equal(fake.sent.length, sent);
  });

  it("ignores other notes", async () => {
    await fake.sync.refresh();
    fake.change("b", { content: "B edited", version: 2 });

    await fake.sync.noteChanged("b", 2);

    assert.equal(fake.sent.length, 1);
  });

  it("shows what a resync finds", async () => {
    await fake.sync.refresh();
    await fake.notesApi.setDefaultNote("c");

    await fake.sync.resync();

    assert.equal(fake.shown, "C");
  });

  it("drops a load overtaken by a switch", async () => {
    await fake.sync.refresh();
    fake.change("a", { content: "A edited", version: 2 });
    const load = deferred<void>();
    const getNoteById = fake.notesApi.getNoteById;
    fake.notesApi.getNoteById = async (id, since) => {
      const note = await getNoteById(id, since);
      await load.promise;
      return note;
    };

    const changed = fake.sync.noteChanged("a", 2);
    fake.notesApi.getNoteById = getNoteById;
    await fake.sync.switchNote(1);
    load.resolve();
    await changed;

    assert.equal(fake.shown, "B");
  });
});
