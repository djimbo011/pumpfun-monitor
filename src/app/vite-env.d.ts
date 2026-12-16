/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "relay" or "replay": the source a first visit starts with. */
  readonly VITE_DEFAULT_SOURCE?: string;
  /** "off" for static hosting, where no relay serves ./rpc next to the page. */
  readonly VITE_RELAY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
