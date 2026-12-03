import { NoteAccess, type NoteModel, type ShareLinkModel } from "./api";
import type { ConfigNote } from "./config";

// The part of the generated sharing service the config page needs
export interface ShareLinksApi {
  shareNote(noteId: string): Promise<ShareLinkModel>;
}

// Gives every note of the user's own its read link, for the config page: it
// has no access token to get them itself. The backend makes the link once and
// gives the same one until the owner makes the note private. Notes shared
// with the user are not theirs to share, and a note whose link can't be had,
// like on an older backend, goes without.
export function addShareUrls(
  notes: NoteModel[],
  api: ShareLinksApi,
  baseUrl: string,
): Promise<ConfigNote[]> {
  return Promise.all(
    notes.map(async ({ note_id, title, is_default, access }) => {
      const note = { note_id, title, is_default };
      // Older backends don't say, there all notes are the user's own
      if (access !== undefined && access !== NoteAccess.OWNER) {
        return { ...note, share_url: null };
      }
      try {
        const link = await api.shareNote(note_id);
        return { ...note, share_url: baseUrl + link.path };
      } catch (e) {
        console.error("Failed to share note", String(e));
        return { ...note, share_url: null };
      }
    }),
  );
}
