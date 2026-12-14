import type { Config } from "jest";

const config: Config = {
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  testMatch: ["**/*.test.ts"],
  globalSetup: "<rootDir>/src/test/globalSetup.ts",
  setupFilesAfterEnv: ["<rootDir>/src/test/setup.ts"],
  // All backend production code (Lab 12), including files no Jest test
  // imports (server.ts and seed.ts run only in E2E and the container).
  // "text" prints the table without writing a coverage/ directory.
  collectCoverageFrom: [
    "src/**/*.ts",
    "!src/**/*.d.ts",
    "!src/test/**",
    "!**/__tests__/**",
  ],
  coverageReporters: ["text"],
  // Lab 12 requires more than 80%. Checked only with --coverage
  // (npm run test:coverage, part of npm test).
  coverageThreshold: {
    global: { statements: 81, branches: 81, functions: 81, lines: 81 },
  },
  // Backend imports end in .js (nodenext); point Jest at the .ts sources.
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  transform: {
    "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.test.json" }],
  },
};

export default config;
