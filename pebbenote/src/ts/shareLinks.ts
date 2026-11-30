import type { NoteModel, ShareLinkModel } from "./api";
import type { ConfigNote } from "./config";

// The part of the generated notes service sharing needs
export interface ShareLinksApi {
  shareNote(noteId: string): Promise<ShareLinkModel>;
}

// Makes a link for every note, for the config page: it has no access token to
// make them itself. Links are not stored anywhere, so unused ones just expire.
// A note whose link can't be made, like on an older backend, goes without.
export function addShareUrls(
  notes: NoteModel[],
  api: ShareLinksApi,
  baseUrl: string,
): Promise<ConfigNote[]> {
  return Promise.all(
    notes.map(async ({ note_id, title, is_default }) => {
      const note = { note_id, title, is_default };
      try {
        const link = await api.shareNote(note_id);
        return {
          ...note,
          share_url: baseUrl + link.path,
          share_expires_at: link.expires_at,
        };
      } catch (e) {
        console.error("Failed to share note", String(e));
        return { ...note, share_url: null, share_expires_at: null };
      }
    }),
  );
}
