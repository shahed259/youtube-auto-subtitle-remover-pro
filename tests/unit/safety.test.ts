import { describe, expect, it } from 'vitest';
import { evaluateSafety, LIVE_REMOVAL_IMPLEMENTED } from '@/core/safety/gates';

const BOOL = [true, false];

describe('evaluateSafety', () => {
  it('never allows removal, for every combination of inputs', () => {
    for (const emergencyStop of BOOL)
      for (const channelVerified of BOOL)
        for (const platformAuthorizationVerified of BOOL)
          for (const capabilityVerified of BOOL) {
            const verdict = evaluateSafety({
              emergencyStop,
              channelVerified,
              platformAuthorizationVerified,
              capabilityVerified,
            });
            expect(verdict.removalAllowed).toBe(false);
          }
  });

  it('contains no removal implementation', () => {
    expect(LIVE_REMOVAL_IMPLEMENTED).toBe(false);
  });

  it('reports each input on its own gate', () => {
    const verdict = evaluateSafety({
      emergencyStop: true,
      channelVerified: true,
      platformAuthorizationVerified: false,
      capabilityVerified: false,
    });
    const passed = Object.fromEntries(verdict.gates.map((g) => [g.id, g.passed]));
    expect(passed).toEqual({
      implementation: false,
      authorization: false,
      capability: false,
      channel: true,
      mode: false,
      'emergency-stop': false,
    });
  });
});
