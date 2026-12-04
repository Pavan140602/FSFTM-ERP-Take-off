import { describe, expect, it } from 'vitest';
import { fingerprintBytes } from './file-fingerprint';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('fingerprintBytes', () => {
  it('is the same for the same file', () => {
    expect(fingerprintBytes(bytes('%PDF-1.4 drawing one'))).toBe(fingerprintBytes(bytes('%PDF-1.4 drawing one')));
  });
  it('differs for different drawings, even with one byte changed or the same length', () => {
    const a = fingerprintBytes(bytes('%PDF-1.4 drawing one'));
    expect(fingerprintBytes(bytes('%PDF-1.4 drawing two'))).not.toBe(a);
    expect(fingerprintBytes(bytes('%PDF-1.4 drawing onf'))).not.toBe(a);
    expect(fingerprintBytes(bytes('%PDF-1.4 drawing one '))).not.toBe(a);
  });
  it('handles an empty file', () => {
    expect(fingerprintBytes(new Uint8Array(0))).toMatch(/^[0-9a-z]+$/);
  });
});
