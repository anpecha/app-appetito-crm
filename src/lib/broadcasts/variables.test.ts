import { describe, expect, it, vi } from 'vitest'
import {
  parseAudienceCsv,
  pruneVariables,
  resolveVariables,
  variablesComplete,
} from './variables'
import { chargeBroadcastQuotaOnce } from './server'

describe('pruneVariables (BUG-024)', () => {
  it('drops variables from a previously selected template', () => {
    const variables = {
      '1': { type: 'static' as const, value: 'a' },
      '2': { type: 'static' as const, value: 'b' },
    }
    expect(pruneVariables(variables, 'Olá {{1}}')).toEqual({
      '1': { type: 'static', value: 'a' },
    })
  })

  it('resolveVariables only sends current template parameters', () => {
    const variables = {
      '1': { type: 'field' as const, value: 'name' },
      '2': { type: 'static' as const, value: 'stale' },
    }
    expect(
      resolveVariables(variables, { name: 'Ana' }, undefined, 'Oi {{1}}'),
    ).toEqual(['Ana'])
  })

  it('variablesComplete requires non-empty mapping for each placeholder', () => {
    expect(variablesComplete({ '1': { type: 'static', value: '' } }, 'Oi {{1}}')).toBe(false)
    expect(variablesComplete({ '1': { type: 'static', value: 'x' } }, 'Oi {{1}} {{2}}')).toBe(false)
    expect(variablesComplete({ '1': { type: 'field', value: 'name' } }, 'Oi {{1}}')).toBe(true)
  })
})

describe('parseAudienceCsv (BUG-022)', () => {
  it('parses semicolon CSV with pt header and dedupes', () => {
    const csv = 'nome;telefone\nAna;+55 98 98434-9284\nBeto;5598977776666\nAna2;+55 98 98434-9284\n'
    const rows = parseAudienceCsv(csv)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ phone: '+55 98 98434-9284', name: 'Ana' })
  })

  it('parses comma CSV without header, phone first', () => {
    expect(parseAudienceCsv('+5511999998888,Ana\n+5511988887777,Beto')).toEqual([
      { phone: '+5511999998888', name: 'Ana' },
      { phone: '+5511988887777', name: 'Beto' },
    ])
  })

  it('skips rows without plausible phone and handles BOM/quotes', () => {
    const rows = parseAudienceCsv('\uFEFFphone,name\n,"Sem fone"\n+5511999998888,"Ana, Maria"')
    expect(rows).toEqual([{ phone: '+5511999998888', name: 'Ana, Maria' }])
  })
})

describe('chargeBroadcastQuotaOnce (BUG-017)', () => {
  function fakeAdmin(quotaOk: boolean) {
    const rpc = vi.fn(async (fn: string) =>
      fn === 'check_quota'
        ? { data: quotaOk, error: null }
        : { data: null, error: null },
    )
    const update = vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) }))
    return { rpc, from: vi.fn(() => ({ update })) }
  }

  it('charges exactly once and marks the config', async () => {
    const admin = fakeAdmin(true)
    const config = { audience: { type: 'all' as const }, variables: {} }
    const next = await chargeBroadcastQuotaOnce(
      admin as never,
      'user-1',
      'bc-1',
      config,
    )
    expect(next.quota_charged).toBe(true)
    expect(admin.rpc).toHaveBeenCalledTimes(2)
    // Second call (resume) must not charge again.
    await chargeBroadcastQuotaOnce(admin as never, 'user-1', 'bc-1', next)
    expect(admin.rpc).toHaveBeenCalledTimes(2)
  })

  it('throws quota_exceeded without incrementing', async () => {
    const admin = fakeAdmin(false)
    await expect(
      chargeBroadcastQuotaOnce(admin as never, 'user-1', 'bc-1', {
        audience: { type: 'all' },
        variables: {},
      }),
    ).rejects.toMatchObject({ code: 'quota_exceeded' })
    expect(admin.rpc).toHaveBeenCalledTimes(1)
  })
})
