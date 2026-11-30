/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GROQ_API_KEY?: string;
  readonly VITE_SARVAM_API_KEY?: string;
  readonly VITE_SARVAM_MODEL?: string;
  readonly VITE_GEMINI_API_KEY?: string;
  readonly VITE_GEMINI_MODEL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
