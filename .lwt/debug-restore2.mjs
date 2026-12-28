import { join } from 'node:path';
import { bundledPluginsDir, loadPlugins } from '../tests/harness.mjs';

const plugins = bundledPluginsDir();
const fs = {
  async readText() { return { content: 'fn main() {}', mtime: 1 }; },
  async exists() { return false; },
  async writeFile() { return { mtime: 1 }; },
};
const services = { 'core.fs': fs, 'fs.tools': { watch: async () => ({ dispose() {} }) } };

const bundle = await loadPlugins([join(plugins, 'editor')], { services });
try {
  const s = await loadPlugins([join(plugins, 'syntax')], { capabilities: bundle.capabilities });
  try {
    await new Promise((r) => setTimeout(r, 100));
    console.log('editor log', bundle.byId('editor').log.entries.map((e) => e.message).slice(-8));
    console.log('caps', (await bundle.capabilities.list()).map((c) => c.capabilityId));
  } finally {
    await s.deactivate();
  }
} finally {
  await bundle.deactivate();
}
