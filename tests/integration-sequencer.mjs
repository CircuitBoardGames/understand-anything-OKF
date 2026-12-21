import { basename } from 'node:path';
import { BaseSequencer } from 'vitest/node';

const integrationOrder = [
  'test_incremental_checkpoints.test.mjs',
  'test_full_analysis.test.mjs',
  'test_extract_import_map.test.mjs',
  'test_incremental_symbol_publication.test.mjs',
  'test_prepare_incremental.test.mjs',
  'test_ruby_incremental_resolution.test.mjs',
  'test_incremental_recovery.test.mjs',
  'test_incremental_symbol_retry.test.mjs',
  'test_incremental_inbound_edges.test.mjs',
  'test_finalize_incremental.test.mjs',
  'test_large_repo_benchmark.test.mjs',
  'test_incremental_overload_publication.test.mjs',
  'test_import_workspace.test.mjs',
  'test_import_languages.test.mjs',
  'test_import_csharp_ruby.test.mjs',
  'test_import_contracts.test.mjs',
];
const priorities = new Map(integrationOrder.map((filename, index) => [filename, index]));

export class IntegrationSequencer extends BaseSequencer {
  async sort(files) {
    const ordered = await super.sort(files);
    const priority = file => priorities.get(basename(file.moduleId)) ?? integrationOrder.length;
    return ordered.sort((first, second) => priority(first) - priority(second));
  }
}
