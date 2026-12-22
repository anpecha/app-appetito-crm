import { describe, expect, it } from 'vitest';

import { safeNextPath } from './safe-next';

describe('safeNextPath', () => {
  it('aceita caminho interno', () => {
    expect(safeNextPath('/reset-password')).toBe('/reset-password');
    expect(safeNextPath('/dashboard')).toBe('/dashboard');
    expect(safeNextPath('/settings?tab=integrations')).toBe(
      '/settings?tab=integrations'
    );
  });

  it('usa o fallback quando ausente ou vazio', () => {
    expect(safeNextPath(null)).toBe('/dashboard');
    expect(safeNextPath(undefined)).toBe('/dashboard');
    expect(safeNextPath('')).toBe('/dashboard');
    expect(safeNextPath(null, '/login')).toBe('/login');
  });

  it('rejeita open redirect', () => {
    expect(safeNextPath('https://evil.example/phish')).toBe('/dashboard');
    expect(safeNextPath('//evil.example/phish')).toBe('/dashboard');
    expect(safeNextPath('/\\evil.example/phish')).toBe('/dashboard');
    expect(safeNextPath('javascript:alert(1)')).toBe('/dashboard');
    expect(safeNextPath('dashboard')).toBe('/dashboard');
  });
});
