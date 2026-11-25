import { MockRemover } from '@/adapters/mock/mock-remover';
import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { createServices, type ServiceDeps } from '@/background/services';
import { AppError } from '@/core/domain/errors';
import type { StudioConnection } from '@/core/studio/connection';
import { AppDatabase } from '@/data/db';

/** A background of this build that sees no Studio tab. */
export const NO_STUDIO: StudioConnection = {
  protocol: 2,
  build: 'testbuild',
  siteAccess: true,
  registered: true,
  tab: 'none',
  address: null,
  script: 'not-checked',
};

let counter = 0;

export function testDb(): AppDatabase {
  counter += 1;
  return new AppDatabase(`test-${counter}`);
}

export function testServices(overrides: Partial<ServiceDeps> = {}, db = testDb()) {
  const services = createServices(db, {
    version: '9.9.9',
    createDemoAdapter: (size) => new MockStudioAdapter(size),
    getReadAdapter: (_source, simState) => new MockStudioAdapter(10_000, { simState }),
    readStudioContext: () => Promise.reject(new AppError('STUDIO_UNAVAILABLE', 'No Studio tab.')),
    readStudioConnection: () => Promise.resolve(NO_STUDIO),
    getSimulatedRemover: (simState) => new MockRemover(simState),
    keepAwake: () => () => undefined,
    ...overrides,
  });
  return { db, services };
}
