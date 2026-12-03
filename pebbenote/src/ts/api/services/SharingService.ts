/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { NoteModel } from "../models/NoteModel";
import type { NoteSharingModel } from "../models/NoteSharingModel";
import type { ShareCreateModel } from "../models/ShareCreateModel";
import type { SharedNoteModel } from "../models/SharedNoteModel";
import type { ShareLinkModel } from "../models/ShareLinkModel";
import type { CancelablePromise } from "../core/CancelablePromise";
import type { BaseHttpRequest } from "../core/BaseHttpRequest";
export class SharingService {
  constructor(public readonly httpRequest: BaseHttpRequest) {}
  /**
   * Share Note
   * The link to the note with the access asked for, read when left out: the
   * same one until it is revoked. A link to "default" stays on the note that
   * is the default now.
   * @param noteId
   * @param requestBody
   * @returns ShareLinkModel Successful Response
   * @throws ApiError
   */
  public shareNote(
    noteId: string,
    requestBody?: ShareCreateModel | null,
  ): CancelablePromise<ShareLinkModel> {
    return this.httpRequest.request({
      method: "POST",
      url: "/api/note/{note_id}/share",
      path: {
        note_id: noteId,
      },
      body: requestBody,
      mediaType: "application/json",
      errors: {
        422: `Validation Error`,
      },
    });
  }
  /**
   * Get Note Sharing
   * @param noteId
   * @returns NoteSharingModel Successful Response
   * @throws ApiError
   */
  public getNoteSharing(noteId: string): CancelablePromise<NoteSharingModel> {
    return this.httpRequest.request({
      method: "GET",
      url: "/api/note/{note_id}/share",
      path: {
        note_id: noteId,
      },
      errors: {
        422: `Validation Error`,
      },
    });
  }
  /**
   * Make Note Private
   * Revokes every link to the note and removes every member
   * @param noteId
   * @returns void
   * @throws ApiError
   */
  public makeNotePrivate(noteId: string): CancelablePromise<void> {
    return this.httpRequest.request({
      method: "DELETE",
      url: "/api/note/{note_id}/share",
      path: {
        note_id: noteId,
      },
      errors: {
        422: `Validation Error`,
      },
    });
  }
  /**
   * Revoke Share Link
   * The link stops working, who joined through it stays a member
   * @param noteId
   * @param noteShareId
   * @returns void
   * @throws ApiError
   */
  public revokeShareLink(
    noteId: string,
    noteShareId: string,
  ): CancelablePromise<void> {
    return this.httpRequest.request({
      method: "DELETE",
      url: "/api/note/{note_id}/share/{note_share_id}",
      path: {
        note_id: noteId,
        note_share_id: noteShareId,
      },
      errors: {
        422: `Validation Error`,
      },
    });
  }
  /**
   * Remove Note Member
   * @param noteId
   * @param noteMemberId
   * @returns void
   * @throws ApiError
   */
  public removeNoteMember(
    noteId: string,
    noteMemberId: string,
  ): CancelablePromise<void> {
    return this.httpRequest.request({
      method: "DELETE",
      url: "/api/note/{note_id}/member/{note_member_id}",
      path: {
        note_id: noteId,
        note_member_id: noteMemberId,
      },
      errors: {
        422: `Validation Error`,
      },
    });
  }
  /**
   * Get Shared Note
   * The note a share link points to, as it is now
   * @param token
   * @returns SharedNoteModel Successful Response
   * @throws ApiError
   */
  public getSharedNote(token: string): CancelablePromise<SharedNoteModel> {
    return this.httpRequest.request({
      method: "GET",
      url: "/api/shared/{token}",
      path: {
        token: token,
      },
      errors: {
        404: `Link not valid`,
        422: `Validation Error`,
      },
    });
  }
  /**
   * Join Shared Note
   * Adds the note of a write link to the user's notes, to edit like their
   * own. Joining again, or a note of the user's own, changes nothing.
   * @param token
   * @returns NoteModel Successful Response
   * @throws ApiError
   */
  public joinSharedNote(token: string): CancelablePromise<NoteModel> {
    return this.httpRequest.request({
      method: "POST",
      url: "/api/shared/{token}/join",
      path: {
        token: token,
      },
      errors: {
        404: `Link not valid`,
        422: `Validation Error`,
      },
    });
  }
}
