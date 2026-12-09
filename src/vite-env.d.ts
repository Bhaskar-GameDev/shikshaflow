/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SARVAM_MODEL?: string;
  readonly VITE_GEMINI_MODEL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
