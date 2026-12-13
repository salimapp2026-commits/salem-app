// The App smoke test (__tests__/App.test.tsx): renders the whole app with the native
// modules mocked (jest.setup.js) and NO server — lib/supabase is mocked, so a test run
// never reaches Supabase. The app's real logic tests run in vitest at the repo root.
module.exports = {
  preset: 'react-native',
  setupFiles: ['./jest.setup.js'],
  moduleNameMapper: { '\\.(ttf|otf)$': '<rootDir>/jest.fileStub.js' },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-native-vector-icons|@react-navigation|react-native-.*|@tanstack|zustand)/)',
  ],
};
