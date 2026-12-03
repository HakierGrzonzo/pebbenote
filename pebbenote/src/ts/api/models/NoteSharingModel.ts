/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { NoteMemberModel } from "./NoteMemberModel";
import type { ShareLinkModel } from "./ShareLinkModel";
/**
 * Who the note is shared with: its live links and members
 */
export type NoteSharingModel = {
  links: Array<ShareLinkModel>;
  members: Array<NoteMemberModel>;
};
