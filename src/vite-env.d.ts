/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_OCR_PROVIDER?: 'local' | 'remote';
  readonly VITE_OCR_ENDPOINT?: string;
  readonly VITE_MODEL_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
