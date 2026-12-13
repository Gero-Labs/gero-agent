import { describe, expect, it } from 'vitest';
import { browserRoots, GERO_EXTENSION_ID, hostManifest, isExtensionId } from './install.js';
import { HOST_NAME } from './paths.js';

describe('install', () => {
  it('allows only the listed extensions', () => {
    const manifest = hostManifest('/x/gero-agent-host', [GERO_EXTENSION_ID]);
    expect(manifest).toEqual({
      name: HOST_NAME,
      description: expect.any(String),
      path: '/x/gero-agent-host',
      type: 'stdio',
      allowed_origins: [`chrome-extension://${GERO_EXTENSION_ID}/`],
    });
  });

  it('checks extension ids', () => {
    expect(isExtensionId(GERO_EXTENSION_ID)).toBe(true);
    expect(isExtensionId('chrome-extension://x')).toBe(false);
    expect(isExtensionId('A'.repeat(32))).toBe(false);
  });

  it('knows Chrome on macOS and Linux', () => {
    expect(browserRoots('darwin', '/h')).toContain('/h/Library/Application Support/Google/Chrome');
    expect(browserRoots('linux', '/h')).toContain('/h/.config/google-chrome');
  });
});
