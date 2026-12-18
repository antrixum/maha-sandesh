/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** URL of the API when the site is hosted apart from it. Empty = same origin. */
  readonly VITE_API_BASE?: string;
}
