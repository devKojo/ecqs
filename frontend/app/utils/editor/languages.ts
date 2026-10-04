import type { Extension } from "@codemirror/state";
import { StreamLanguage } from "@codemirror/language";

// Language support is loaded on demand (each grammar is its own chunk), so the
// editor only ships the grammar for the language actually being edited. Keys
// are the same ids detect-language.ts and the backend use.
type Loader = () => Promise<Extension>;

const LOADERS: Record<string, Loader> = {
  javascript: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
  typescript: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true, typescript: true }),
  python: async () => (await import("@codemirror/lang-python")).python(),
  java: async () => (await import("@codemirror/lang-java")).java(),
  go: async () => (await import("@codemirror/lang-go")).go(),
  rust: async () => (await import("@codemirror/lang-rust")).rust(),
  php: async () => (await import("@codemirror/lang-php")).php(),
  css: async () => (await import("@codemirror/lang-css")).css(),
  json: async () => (await import("@codemirror/lang-json")).json(),
  xml: async () => (await import("@codemirror/lang-html")).html(),
  html: async () => (await import("@codemirror/lang-html")).html(),
  cpp: async () => (await import("@codemirror/lang-cpp")).cpp(),
  c: async () => (await import("@codemirror/lang-cpp")).cpp(),
  csharp: async () => StreamLanguage.define((await import("@codemirror/legacy-modes/mode/clike")).csharp),
  ruby: async () => StreamLanguage.define((await import("@codemirror/legacy-modes/mode/ruby")).ruby),
  shell: async () => StreamLanguage.define((await import("@codemirror/legacy-modes/mode/shell")).shell),
};

const cache = new Map<string, Extension>();

// Resolves to no extension (plain text) for an unknown language or a failed load.
export async function loadLanguage(language: string | null): Promise<Extension> {
  if (!language) return [];
  const cached = cache.get(language);
  if (cached) return cached;
  const loader = LOADERS[language];
  if (!loader) return [];
  try {
    const extension = await loader();
    cache.set(language, extension);
    return extension;
  } catch {
    return [];
  }
}
