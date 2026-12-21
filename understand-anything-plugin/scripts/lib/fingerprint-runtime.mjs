import { LanguageRegistry } from '../../packages/core/dist/languages/language-registry.js';
import { PluginRegistry } from '../../packages/core/dist/plugins/registry.js';

export async function createFingerprintRegistry(filePaths) {
  const languages = LanguageRegistry.createDefault();
  const configs = new Map();
  for (const filePath of filePaths) {
    const config = languages.getForFile(filePath);
    if (config?.treeSitter) configs.set(config.id, config);
  }
  const registry = new PluginRegistry(languages);
  if (configs.size > 0) {
    const { TreeSitterPlugin } = await import('../../packages/core/dist/plugins/tree-sitter-plugin.js');
    const parser = new TreeSitterPlugin([...configs.values()]);
    await parser.init();
    registry.register(parser);
  }
  return { registry, structuralFingerprintLanguages: new Set(configs.keys()) };
}
