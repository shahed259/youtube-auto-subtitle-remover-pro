/**
 * Authorization and Safety Engine. Every gate must pass before a removal could ever be considered;
 * anything unknown counts as a failure.
 */

/**
 * Whether this build contains any removal code. It does not: no adapter exposes a write method.
 * Changing this needs the Phase 5 entry criteria in docs/IMPLEMENTATION_PLAN.md.
 */
export const LIVE_REMOVAL_IMPLEMENTED: boolean = false;

export interface SafetyInputs {
  emergencyStop: boolean;
  channelVerified: boolean;
  /** Written permission from YouTube, or channel-owner OAuth for the official API. */
  platformAuthorizationVerified: boolean;
  /** captions.delete (or equivalent) observed to work on an ASR track for this channel. */
  capabilityVerified: boolean;
}

export interface SafetyGate {
  id: 'implementation' | 'emergency-stop' | 'mode' | 'channel' | 'authorization' | 'capability';
  label: string;
  passed: boolean;
  reason: string;
}

export interface SafetyVerdict {
  removalAllowed: boolean;
  gates: SafetyGate[];
}

export function evaluateSafety(input: SafetyInputs): SafetyVerdict {
  const gates: SafetyGate[] = [
    {
      id: 'implementation',
      label: 'Removal engine',
      passed: LIVE_REMOVAL_IMPLEMENTED,
      reason: 'No code here can change YouTube. Only an offline simulation exists.',
    },
    {
      id: 'authorization',
      label: 'Platform authorization',
      passed: input.platformAuthorizationVerified,
      reason: input.platformAuthorizationVerified
        ? 'Verified.'
        : 'Needs channel-owner API consent or written permission from YouTube.',
    },
    {
      id: 'capability',
      label: 'Capability proven',
      passed: input.capabilityVerified,
      reason: input.capabilityVerified
        ? 'Verified.'
        : 'Official docs do not confirm that automatic tracks can be deleted via the API.',
    },
    {
      id: 'channel',
      label: 'Channel identity',
      passed: input.channelVerified,
      reason: input.channelVerified
        ? 'Verified.'
        : 'No channel has been verified. A URL alone is not proof.',
    },
    {
      id: 'mode',
      label: 'Operating mode',
      // Audit is the only representable mode and never permits removal.
      passed: false,
      reason: 'Locked to read-only audit mode.',
    },
    {
      id: 'emergency-stop',
      label: 'Emergency stop',
      passed: !input.emergencyStop,
      reason: input.emergencyStop ? 'Engaged. All operations are halted.' : 'Not engaged.',
    },
  ];
  return { removalAllowed: gates.every((g) => g.passed), gates };
}

/**
 * Whether a simulation may act. Independent of `evaluateSafety`, which guards real removal and stays
 * false: a simulation is allowed only because it cannot reach anything real.
 */
export function simulationAllowed(input: {
  kind: string;
  source: string;
  emergencyStop: boolean;
}): boolean {
  return input.kind === 'removal-simulation' && input.source === 'mock' && !input.emergencyStop;
}
