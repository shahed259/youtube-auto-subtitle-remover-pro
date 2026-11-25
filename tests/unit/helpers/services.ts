import { MockRemover } from '@/adapters/mock/mock-remover';
import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { createServices, type ServiceDeps } from '@/background/services';
import { AppError } from '@/core/domain/errors';
import { AppDatabase } from '@/data/db';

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
    readStudioConnection: () => Promise.resolve({ state: 'no-studio-tab' }),
    getSimulatedRemover: (simState) => new MockRemover(simState),
    keepAwake: () => () => undefined,
    ...overrides,
  });
  return { db, services };
}
