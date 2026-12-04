/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActionAcceptedModel } from "../models/ActionAcceptedModel";
import type { ActionEditModel } from "../models/ActionEditModel";
import type { CancelablePromise } from "../core/CancelablePromise";
import type { BaseHttpRequest } from "../core/BaseHttpRequest";
export class ActionsService {
  constructor(public readonly httpRequest: BaseHttpRequest) {}
  /**
   * Apply Action
   * @param requestBody
   * @returns ActionAcceptedModel Queued, the note changes once it is applied
   * @throws ApiError
   */
  public applyAction(
    requestBody: ActionEditModel,
  ): CancelablePromise<ActionAcceptedModel> {
    return this.httpRequest.request({
      method: "POST",
      url: "/api/action/",
      body: requestBody,
      mediaType: "application/json",
      errors: {
        422: `Validation Error`,
      },
    });
  }
}
