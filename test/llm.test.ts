import { describe, expect, it } from 'vitest';
import { redactSecrets } from '../src/llm.js';

describe('secret redaction', () => {
  it('redacts bearer and provider-shaped tokens', () => {
    const out = redactSecrets(
      'Authorization: Bearer abcdefghijklmnop key=gsk_1234567890abcdef other=sk-ant-1234567890abcdef gemini=AIza1234567890abcdefghij',
    );
    expect(out).not.toContain('abcdefghijklmnop');
    expect(out).not.toContain('gsk_1234567890abcdef');
    expect(out).not.toContain('sk-ant-1234567890abcdef');
    expect(out).not.toContain('AIza1234567890abcdefghij');
    expect(out).toContain('Bearer ***');
  });
});
