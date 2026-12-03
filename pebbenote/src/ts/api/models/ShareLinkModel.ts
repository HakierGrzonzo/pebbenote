/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShareAccess } from "./ShareAccess";
export type ShareLinkModel = {
  note_share_id: string;
  access: ShareAccess;
  path: string;
  created_at: string;
  /**
   * @deprecated
   */
  expires_at?: string | null;
};
