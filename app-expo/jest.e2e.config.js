/**
 * The app against a running Core (e2e/). Not part of `npm test`: it needs the server, which
 * shazlo-server/e2e/app.py starts and then runs this.
 */
const base = require('./jest.config');

module.exports = {
  ...base,
  testMatch: ['<rootDir>/e2e/**/*.e2e.tsx'],
  setupFiles: [...base.setupFiles, '<rootDir>/e2e/setup.ts'],
  testTimeout: 60_000,
  maxWorkers: 1,
  collectCoverageFrom: undefined,
};
