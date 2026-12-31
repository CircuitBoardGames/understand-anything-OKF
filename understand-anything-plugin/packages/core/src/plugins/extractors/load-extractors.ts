import type { LanguageExtractor } from "./types.js";

const loaders: Record<string, () => Promise<LanguageExtractor>> = {
  typescript: async () => new (await import("./typescript-extractor.js")).TypeScriptExtractor(),
  python: async () => new (await import("./python-extractor.js")).PythonExtractor(),
  go: async () => new (await import("./go-extractor.js")).GoExtractor(),
  rust: async () => new (await import("./rust-extractor.js")).RustExtractor(),
  java: async () => new (await import("./java-extractor.js")).JavaExtractor(),
  ruby: async () => new (await import("./ruby-extractor.js")).RubyExtractor(),
  php: async () => new (await import("./php-extractor.js")).PhpExtractor(),
  cpp: async () => new (await import("./cpp-extractor.js")).CppExtractor(),
  csharp: async () => new (await import("./csharp-extractor.js")).CSharpExtractor(),
  dart: async () => new (await import("./dart-extractor.js")).DartExtractor(),
  kotlin: async () => new (await import("./kotlin-extractor.js")).KotlinExtractor(),
  swift: async () => new (await import("./swift-extractor.js")).SwiftExtractor(),
  scala: async () => new (await import("./scala-extractor.js")).ScalaExtractor(),
  shell: async () => new (await import("./shell-extractor.js")).ShellExtractor(),
};

export async function loadExtractors(languages: string[]): Promise<LanguageExtractor[]> {
  const aliases: Record<string, string> = { javascript: "typescript", vue: "typescript", c: "cpp" };
  const requested = new Set(languages.map(language => aliases[language] ?? language));
  return Promise.all([...requested].filter(language => Object.hasOwn(loaders, language)).map(language => loaders[language]()));
}
