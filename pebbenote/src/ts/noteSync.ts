import {
  ActionAcceptedModel,
  ActionEditModel,
  ApiError,
  NoteConflictModel,
  NoteModel,
  NoteUpdateModel,
  NoteViewModel,
} from "./api";
import { deleteLines, rebaseDeletes } from "./lines";

// The parts of the generated services NoteSync uses, so tests can fake them
export interface NotesApi {
  listNotes(): Promise<NoteModel[]>;
  getNoteById(
    noteId: string,
    ifModifiedSince?: string | null,
  ): Promise<NoteViewModel>;
  editNoteById(noteId: string, edit: NoteUpdateModel): Promise<NoteModel>;
  setDefaultNote(noteId: string): Promise<NoteModel>;
}

export interface ActionsApi {
  applyAction(action: ActionEditModel): Promise<ActionAcceptedModel>;
}

export type WatchMessage = Record<string, string | number>;

export interface NoteSyncDeps {
  // A client with a fresh token, made for each request
  api(): { notes: NotesApi; actions: ActionsApi };
  // Sends an AppMessage to the watch
  send(message: WatchMessage): void;
  // The watch message keys for the lines of a note
  encode(content: string): WatchMessage;
  // Tells the watch about a failed request, signing out on a 401. report:
  // the user asked for it (dictation, delete, switch), so the watch shows the
  // error. Loads in the background fail quietly, the watch shows it is offline.
  onFailure(e: unknown, report: boolean): void;
}

// How often a delete is redone on a note that was changed in the meantime
const DELETE_ATTEMPTS = 3;

type Shown = { noteId: string | null; version: number; content: string };

// Keeps the watch showing the default note: loads it, sends dictations and
// applies line deletes to it, switches to other notes and follows changes made
// elsewhere, like the AI applying a dictation
export class NoteSync {
  // The note the watch shows. Responses can arrive out of order, an older
  // version of the note must not replace a newer one.
  shown: Shown = { noteId: null, version: 0, content: "" };
  // Dictations are sent one after another, so the backend queues them in the
  // order they were spoken
  private dictations: Promise<void> = Promise.resolve();
  // Counts the loads of the default note, only the latest one is shown
  private loads = 0;
  // Notes the watch's own deletes are being saved to. Their event can come
  // before the answer, that change must not vibrate.
  private editing = new Set<string>();

  constructor(private readonly deps: NoteSyncDeps) {}

  async refresh() {
    try {
      const note = await this.loadDefault();
      if (note !== null) this.sendNote(note, true);
    } catch (e) {
      console.error("Failed to fetch note", String(e));
      this.deps.onFailure(e, false);
    }
  }

  // The text of a note changed to version somewhere else, like the web app
  // or the AI. Versions the watch has, like after its own edits, are skipped.
  noteChanged(noteId: string, version: number) {
    if (noteId === this.shown.noteId && version > this.shown.version) {
      return this.update();
    }
  }

  // Changes may have been missed
  resync() {
    return this.update();
  }

  // Shows the default note if it is newer than what the watch has
  private async update() {
    let note;
    try {
      note = await this.loadDefault();
    } catch (e) {
      console.error("Failed to fetch the changed note", String(e));
      this.deps.onFailure(e, false);
      return;
    }
    // A newer version of the note the watch shows makes it vibrate
    if (note !== null) {
      this.sendNote(note, false, !this.editing.has(note.note_id));
    }
  }

  // The default note, or null when a later load started meanwhile: a switch
  // may have answered with another note already
  private async loadDefault(): Promise<NoteViewModel | null> {
    const load = ++this.loads;
    const note = await this.deps.api().notes.getNoteById("default");
    return load === this.loads ? note : null;
  }

  // Makes the note step places after the shown one the default and shows it,
  // wrapping around the list
  async switchNote(step: number) {
    try {
      const notes = this.deps.api().notes;
      const list = await notes.listNotes();
      let index = list.findIndex((n) => n.note_id === this.shown.noteId);
      if (index < 0) index = list.findIndex((n) => n.is_default);
      const count = list.length;
      const target = list[(((index + step) % count) + count) % count];
      if (count > 1 && target) await notes.setDefaultNote(target.note_id);
      // Also with a single note: the watch waits for one
      const note = await this.loadDefault();
      if (note !== null) this.sendNote(note, true);
    } catch (e) {
      console.error("Failed to switch notes", String(e));
      // The watch goes back to the note it showed, then shows the error
      this.deps.send({ SwitchFailed: 1 });
      this.deps.onFailure(e, true);
    }
  }

  queueDictation(dictation: string) {
    // The note it was spoken on, the watch may switch notes before it is sent
    const noteId = this.shown.noteId ?? "default";
    this.dictations = this.dictations.then(() =>
      this.applyDictation(noteId, dictation),
    );
    return this.dictations;
  }

  // Each index is relative to the note after the earlier deletes, like the
  // watch applied them to the note it showed
  async deleteLines(indexes: number[]) {
    // The note the lines were deleted from, "default" may point at another one
    const base = this.shown;
    const noteId = base.noteId;
    if (noteId === null) return;
    const notes = this.deps.api().notes;
    const { content, deleted } = deleteLines(base.content, indexes);
    let edit = { content, base_version: base.version };
    this.editing.add(noteId);
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          const updated = await notes.editNoteById(noteId, edit);
          // The watch drops notes while deletes are queued, this one has to
          // go even if a change elsewhere sent its version already
          this.sendIfShown(updated, true);
          return;
        } catch (e) {
          const conflict = e instanceof ApiError && e.status === 409;
          if (!conflict || attempt >= DELETE_ATTEMPTS) throw e;
          // The note has changed since the watch got it: delete the same
          // lines, found by their text, from the new one
          const current = (e.body as NoteConflictModel).current;
          edit = {
            content: rebaseDeletes(current.content, deleted),
            base_version: current.version,
          };
        }
      }
    } catch (e) {
      console.error("Failed to delete line", String(e));
      this.deps.onFailure(e, true);
    } finally {
      this.editing.delete(noteId);
    }
  }

  // Sends the note unless the watch already has this version or a newer one.
  // With force the same version is sent again. With changed the watch
  // vibrates when the note it shows got a new version, changed elsewhere.
  private sendNote(note: NoteModel, force = false, changed = false) {
    const same = note.note_id === this.shown.noteId;
    if (same) {
      if (note.version < this.shown.version) return;
      if (note.version === this.shown.version && !force) return;
    }
    this.shown = {
      noteId: note.note_id,
      version: note.version,
      content: note.content,
    };
    const message = this.deps.encode(note.content);
    if (changed && same) message.Changed = 1;
    this.deps.send(message);
  }

  // Like sendNote, but drops a note the watch switched away from meanwhile
  private sendIfShown(note: NoteModel, force = false) {
    if (!this.isSwitchedFrom(note.note_id)) this.sendNote(note, force);
  }

  private isSwitchedFrom(noteId: string) {
    return this.shown.noteId !== null && this.shown.noteId !== noteId;
  }

  // The note changes once the AI has applied it, the events tell about it
  private async applyDictation(noteId: string, dictation: string) {
    try {
      await this.deps
        .api()
        .actions.applyAction({ note_id: noteId, action: dictation });
    } catch (err) {
      console.error("Failed to apply action", String(err));
      this.deps.onFailure(err, true);
      return;
    }
    // The watch confirms it and goes back to the note
    this.deps.send({ Sent: 1 });
  }
}
