import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { APP_VERSION } from '../native/src/lib/appVersion';

it('About Salem shows the version the APK is built with', () => {
  const gradle = readFileSync('native/android/app/build.gradle', 'utf8');
  expect(gradle.match(/versionName "([^"]+)"/)?.[1]).toBe(APP_VERSION);
});
