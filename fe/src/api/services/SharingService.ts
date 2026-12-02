/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SharedNoteModel } from '../models/SharedNoteModel'
import type { CancelablePromise } from '../core/CancelablePromise'
import type { BaseHttpRequest } from '../core/BaseHttpRequest'
export class SharingService {
  constructor(public readonly httpRequest: BaseHttpRequest) {}
  /**
   * Get Shared Note
   * The note a share link points to, as it is now
   * @param token
   * @returns SharedNoteModel Successful Response
   * @throws ApiError
   */
  public getSharedNote(token: string): CancelablePromise<SharedNoteModel> {
    return this.httpRequest.request({
      method: 'GET',
      url: '/api/shared/{token}',
      path: {
        token: token,
      },
      errors: {
        404: `Link not valid`,
        422: `Validation Error`,
      },
    })
  }
}
