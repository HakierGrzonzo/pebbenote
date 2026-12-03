/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { NoteAccess } from "./NoteAccess";
export type NoteModel = {
  note_id: string;
  content: string;
  title: string;
  is_default: boolean;
  updated_at: string;
  version: number;
  access: NoteAccess;
};
