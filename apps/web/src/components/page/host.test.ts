import { describe, expect, it } from 'vitest';
import { addressOfHost, pagePath } from './host';

const local = { domain: 'aera.localhost', webOrigin: 'http://aera.localhost:3000' };
const live = { domain: 'aera.ch', webOrigin: 'https://www.aera.ch' };

describe('addressOfHost', () => {
  it('finds the address of a page host, with or without port', () => {
    expect(addressOfHost('mira-vale.aera.localhost:3000', local)).toBe('mira-vale');
    expect(addressOfHost('mira-vale.aera.localhost', local)).toBe('mira-vale');
    expect(addressOfHost('MIRA.Aera.ch', live)).toBe('mira');
    expect(addressOfHost('mira.aera.ch.', live)).toBe('mira');
  });

  it('leaves the platform alone', () => {
    expect(addressOfHost('aera.localhost:3000', local)).toBeNull();
    expect(addressOfHost('aera.ch', live)).toBeNull();
    expect(addressOfHost('www.aera.ch', live)).toBeNull();
  });

  it('takes no other hosts and no deeper names', () => {
    expect(addressOfHost('127.0.0.1:3000', local)).toBeNull();
    expect(addressOfHost('localhost:3000', local)).toBeNull();
    expect(addressOfHost('mira.example.com', live)).toBeNull();
    expect(addressOfHost('a.b.aera.ch', live)).toBeNull();
    expect(addressOfHost('xaera.ch', live)).toBeNull();
    expect(addressOfHost('-mira.aera.ch', live)).toBeNull();
    expect(addressOfHost('mira_vale.aera.ch', live)).toBeNull();
    expect(addressOfHost('', live)).toBeNull();
  });
});

describe('pagePath', () => {
  it('puts the page and what lies below it under the page route', () => {
    expect(pagePath('mira', '/')).toBe('/seite/mira');
    expect(pagePath('mira', '/beitrag/1')).toBe('/seite/mira/beitrag/1');
  });
});
