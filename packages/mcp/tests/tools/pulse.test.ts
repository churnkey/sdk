import { describe, expect, it, vi } from 'vitest'
import { BASELINE_SCOPES, SUPPORTED_SCOPES } from '../../src/auth/oauth'
import type { ChurnkeyClient } from '../../src/client'
import { allTools } from '../../src/tools'

const client = { get: vi.fn(), post: vi.fn() }
const tools = Object.fromEntries(allTools(client as unknown as ChurnkeyClient).map((tool) => [tool.name, tool]))
const pulseId = 'c5a02406-38ac-4ed3-a0fc-198019df84dd'
const config = {
  name: 'First visit',
  questionConfig: {
    kind: 'single_choice',
    prompt: 'How did you find us?',
    options: [{ label: 'Search' }, { kind: 'other', label: 'Other' }],
  },
}

describe('Pulse tools', () => {
  it('keeps customer data opt-in and sends the submitted filters including zero', async () => {
    expect(SUPPORTED_SCOPES).toContain('pulse.read_pii')
    expect(BASELINE_SCOPES).not.toContain('pulse.read_pii')
    expect(BASELINE_SCOPES).toEqual(expect.arrayContaining(['pulse.read', 'pulse.write']))
    for (const [name, url, args] of [
      ['list_pulses', '/data/pulses', {}],
      ['get_pulse', `/data/pulses/${pulseId}`, { pulseId }],
      ['get_pulse_insights', '/data/pulses/insights', {}],
      [
        'list_pulse_responses',
        '/data/pulses/responses',
        { pulseId, score: 0, theme: 'missing_feature', hasText: true, cursor: 'after', limit: 10 },
      ],
    ] as const) {
      const tool = tools[name]
      expect(tool.annotations?.readOnlyHint).toBe(true)
      await tool.handler(tool.inputSchema.parse(args))
      expect(client.get.mock.lastCall?.[0]).toBe(url)
    }
    expect(client.get.mock.lastCall?.[1].query).toEqual({
      pulseId,
      score: 0,
      theme: 'missing_feature',
      hasText: true,
      cursor: 'after',
      limit: 10,
    })
  })
  it('requires action-specific confirmation and keeps IDs out of write bodies', async () => {
    for (const [name, path, body] of [
      ['create_pulse', '', { config }],
      ['update_pulse', '/draft', { config: { samplingRate: 0 } }],
      ['publish_pulse', '/publish', {}],
      ['set_pulse_enabled', '/enabled', { enabled: false }],
      ['delete_pulse', '/delete', {}],
    ] as const) {
      const tool = tools[name]
      const args = path ? { ...body, pulseId } : body
      expect(tool.annotations?.destructiveHint).toBe(true)
      expect(tool.inputSchema.safeParse({ ...args, confirm: 'yes' }).success).toBe(false)
      await tool.handler(tool.inputSchema.parse({ ...args, confirm: name }))
      expect(client.post).toHaveBeenLastCalledWith(path ? `/data/pulses/${pulseId}${path}` : '/data/pulses', {
        body: { ...body, confirm: name },
      })
    }
  })
  it('requires usable timing and audience rules for both draft tools', () => {
    for (const name of ['create_pulse', 'update_pulse']) {
      const accepts = (changes: object) =>
        tools[name].inputSchema.safeParse({
          confirm: name,
          ...(name === 'update_pulse' ? { pulseId } : {}),
          config: { ...config, ...changes },
        }).success
      const audience = (operand: string, value: unknown[], attribute = 'PRICE') => ({
        targeting: { filters: [{ attribute, operand, value }] },
      })
      expect(accepts(audience('NOT_BETWEEN', [5]))).toBe(false)
      expect(accepts(audience('BETWEEN', [10, 1]))).toBe(false)
      expect(accepts(audience('GTE', ['bad']))).toBe(false)
      expect(accepts(audience('INCLUDES', [5]))).toBe(false)
      expect(accepts(audience('BETWEEN', [0, 10]))).toBe(true)
      for (const operand of ['GT', 'LT']) {
        expect(accepts(audience(operand, [0]))).toBe(true)
        expect(accepts(audience(operand, ['2026-12-01'], 'SUBSCRIPTION_START_DATE'))).toBe(true)
        expect(accepts(audience(operand, ['bad'], 'SUBSCRIPTION_START_DATE'))).toBe(false)
      }
      expect(accepts({ momentSpec: { type: 'scroll_depth' } })).toBe(false)
      expect(accepts({ momentSpec: { type: 'dwell_then_lull', minActiveMinutes: 2 } })).toBe(false)
      expect(accepts({ momentSpec: { type: 'scroll_depth', percent: 50 } })).toBe(true)
    }
  })
  it('rejects lifecycle fields, malformed questions and empty patches', () => {
    const input = tools.update_pulse.inputSchema
    for (const changes of [{ enabled: true }, { questionConfig: { kind: 'rating', prompt: 'Score?' } }, {}]) {
      expect(input.safeParse({ pulseId, confirm: 'update_pulse', config: changes }).success).toBe(false)
    }
  })
})
