/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';
import { queryClient } from '../src/lib/queryClient';

// The whole app renders signed out with the native modules and the server mocked
// (jest.setup.js); start-up work settles, then it unmounts cleanly.
test('renders correctly', async () => {
  let tree: ReactTestRenderer.ReactTestRenderer | undefined;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  await ReactTestRenderer.act(async () => {
    await new Promise<void>((r) => setTimeout(() => r(), 100));
  });
  expect(tree!.toJSON()).toBeTruthy();
  await ReactTestRenderer.act(async () => {
    tree!.unmount();
  });
  queryClient.clear(); // its clean-up timers would keep jest running
});
