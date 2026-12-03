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

// What the config page saves, the notes are managed in the web app
export type ConfigResult = {
  backendUrl: string;
};
