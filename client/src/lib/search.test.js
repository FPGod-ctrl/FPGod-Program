import { describe, it, expect } from 'vitest';
import { matchesSearch, contactSearchFields } from './search.js';

describe('matchesSearch', () => {
  it('matches everything when the query is blank', () => {
    expect(matchesSearch('', ['anything'])).toBe(true);
    expect(matchesSearch('   ', [])).toBe(true);
  });

  it('needs every word, in any order, ignoring case', () => {
    const fields = ['Jane Smith', 'TAL replacement'];
    expect(matchesSearch('smith tal', fields)).toBe(true);
    expect(matchesSearch('TAL JANE', fields)).toBe(true);
    expect(matchesSearch('smith aia', fields)).toBe(false);
  });

  it('skips empty fields and flattens nested lists', () => {
    expect(matchesSearch('x', [null, undefined, '', ['x']])).toBe(true);
  });
});

describe('contactSearchFields', () => {
  it('finds a phone number typed without spaces', () => {
    const c = { display_name: 'A B', phone: '0412 345 678' };
    expect(matchesSearch('0412345', contactSearchFields(c))).toBe(true);
  });

  it('finds a contact by their next task', () => {
    const c = { display_name: 'A B', next_task: { task: 'Chase medical' } };
    expect(matchesSearch('medical', contactSearchFields(c))).toBe(true);
  });
});
