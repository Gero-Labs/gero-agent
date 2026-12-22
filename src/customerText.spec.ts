/**
 * What a customer is told must match the wallet as it is.
 *
 * The README is the public page of this package on npm and on GitHub, `manifest.json` is what
 * Claude Desktop shows, and the hints in the source are what an assistant passes on to the person.
 * In Gero, pairing happens on the Agentic Wallet page (the "MCP access" switch and the "Pair app"
 * button). Settings only links there. Text that sends people to a button the wallet does not have
 * leaves them with a code they cannot get.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const at = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const sources = readdirSync(new URL('.', import.meta.url))
  .filter(name => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
  .map(name => `src/${name}`);
const customerTexts = ['README.md', 'manifest.json', ...sources];

describe('what a customer is told', () => {
  it.each(customerTexts)('%s sends nobody to a button Gero does not have', (path) => {
    const text = at(path);
    expect(text).not.toMatch(/Pair an assistant/);
    expect(text).not.toMatch(/Settings → Advanced → AI assistant access →/);
  });

  it.each(['README.md', 'manifest.json', 'src/cli.ts', 'src/mcp.ts'])('%s names where pairing happens', (path) => {
    const text = at(path);
    expect(text).toContain('Agentic Wallet');
    expect(text).toContain('Pair app');
  });

  it('keeps internal notes off the public page', () => {
    const readme = at('README.md');
    for (const internal of ['isAgentAccessEnabled', 'Gero-Labs/gerowallet#', 'MIN_BRIDGE_VERSION', 'phase 1', 'Nexus']) {
      expect(readme).not.toContain(internal);
    }
    // How to build and release is for contributors, in its own file.
    expect(readme).not.toMatch(/^#+ Release$/m);
    expect(at('CONTRIBUTING.md')).toMatch(/^#+ Release$/m);
  });

  it('says how to get help and how to report a vulnerability', () => {
    expect(at('README.md')).toContain('SECURITY.md');
    expect(at('README.md')).toContain('support@gerowallet.io');
    expect(at('SECURITY.md')).toContain('https://github.com/Gero-Labs/gero-agent/security/advisories/new');
  });

  it('publishes as a public package that points at this repository', () => {
    const pkg = JSON.parse(at('package.json')) as Record<string, any>;
    expect(pkg.publishConfig).toEqual({ access: 'public' });
    expect(pkg.repository?.url).toBe('git+https://github.com/Gero-Labs/gero-agent.git');
    expect(pkg.bugs?.url).toBe('https://github.com/Gero-Labs/gero-agent/issues');
    expect(pkg.homepage).toBe('https://github.com/Gero-Labs/gero-agent#readme');
    // One version in the three places a release reads it from.
    expect(JSON.parse(at('manifest.json')).version).toBe(pkg.version);
    expect(at('src/version.ts')).toContain(`'${pkg.version}'`);
  });
});
