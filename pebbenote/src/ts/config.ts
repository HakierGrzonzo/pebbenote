import { DEFAULT_BASE } from "./env";

export { DEFAULT_BASE };
const STORAGE_KEY = "backendUrl";

// Empty when the default is used
export function getStoredUrl(): string {
  return localStorage.getItem(STORAGE_KEY) || "";
}

export function getBaseUrl(): string {
  return (getStoredUrl() || DEFAULT_BASE).replace(/\/+$/, "");
}

export function setBaseUrl(url: string) {
  if (url) {
    localStorage.setItem(STORAGE_KEY, url);
  } else {
    localStorage.removeItem(STORAGE_KEY);
  }
}

export function isValidUrl(url: string) {
  return /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)([:/]|$))\S*$/.test(
    url,
  );
}

export type ConfigNote = {
  note_id: string;
  title: string;
  is_default: boolean;
  // null when the link could not be made
  share_url: string | null;
  share_expires_at: string | null;
};

export type ConfigResult = {
  backendUrl: string;
  newNotes: string[];
  // existing notes to delete
  deletedIds: string[];
  // an existing note id, "new:<index>" for a pending note, or null for no change
  defaultId: string | null;
};
