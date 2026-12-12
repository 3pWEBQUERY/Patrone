import { describe, expect, it } from 'vitest';
import { GET } from './route';

describe('GET /health', () => {
  it('answers 200 without asking the API and is never cached', async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('ok');
  });
});
