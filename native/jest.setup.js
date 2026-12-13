/* eslint-env jest */
// Native modules the app touches at start-up, replaced for the App smoke test.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-onesignal', () => ({
  OneSignal: {
    initialize: jest.fn(), login: jest.fn(), logout: jest.fn(),
    Debug: { setLogLevel: jest.fn() },
    Notifications: { requestPermission: jest.fn(async () => false), getPermissionAsync: jest.fn(async () => false), addEventListener: jest.fn(), removeEventListener: jest.fn() },
    User: { addTag: jest.fn(), addTags: jest.fn(), pushSubscription: { getIdAsync: jest.fn(async () => null), addEventListener: jest.fn() } },
  },
  LogLevel: {},
}));
jest.mock('react-native-ble-plx', () => ({ BleManager: jest.fn(() => ({ onStateChange: jest.fn(() => ({ remove: jest.fn() })), state: jest.fn(async () => 'PoweredOff'), destroy: jest.fn() })), State: {} }));
jest.mock('react-native-health-connect', () => ({
  initialize: jest.fn(async () => false), getSdkStatus: jest.fn(async () => 0), SdkAvailabilityStatus: {},
  requestPermission: jest.fn(async () => []), readRecords: jest.fn(async () => ({ records: [] })), insertRecords: jest.fn(async () => []),
  getGrantedPermissions: jest.fn(async () => []), openHealthConnectSettings: jest.fn(),
}));
jest.mock('react-native-image-picker', () => ({ launchImageLibrary: jest.fn(async () => ({})), launchCamera: jest.fn(async () => ({})) }));
jest.mock('react-native-fs', () => ({ DocumentDirectoryPath: '/tmp', writeFile: jest.fn(), readFile: jest.fn(async () => '') }));
jest.mock('react-native-share', () => ({ open: jest.fn() }));
jest.mock('react-native-localize', () => ({
  getLocales: () => [{ languageCode: 'en', languageTag: 'en-US', countryCode: 'EG', isRTL: false }],
  getTimeZone: () => 'Africa/Cairo', getCountry: () => 'EG', uses24HourClock: () => false,
}));
// No server in tests: a signed-out client that never makes a request.
jest.mock('./src/lib/supabase', () => {
  const none = async () => ({ data: null, error: null });
  const chain = () => new Proxy({}, { get: (_t, k) => (k === 'then' ? (r) => r({ data: [], error: null }) : () => chain()) });
  return {
    supabase: {
      auth: {
        getSession: async () => ({ data: { session: null }, error: null }),
        getUser: async () => ({ data: { user: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
        startAutoRefresh: () => {}, stopAutoRefresh: () => {},
      },
      from: () => chain(), rpc: none, channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: () => {},
      functions: { invoke: none },
    },
    enabledProviders: async () => ({ google: false, apple: false }),
  };
});
jest.mock('react-native-camera-kit', () => ({ Camera: () => null, CameraType: {} }));
