import 'reflect-metadata';
import { describe, it, expect } from '@jest/globals';
import { createMock } from '@volontariapp/testing';
import type { CustomConfig } from '../../config/custom-config.js';
import { postProcessorsJobOutboxSuccessOptionsProvider } from '../../post-processors/options/job-outbox-success-options.js';
import { postProcessorsJobOutboxFailureOptionsProvider } from '../../post-processors/options/job-outbox-failure-options.js';

// The outbox pusher XADDs every event_queue row to 'stream:<target_service>'.
describe('job outbox status stream options', () => {
  const customConfig = createMock<CustomConfig>();

  it('reads the success stream the outbox pusher writes to', () => {
    const { streamName } =
      postProcessorsJobOutboxSuccessOptionsProvider.useFactory(customConfig);
    expect(streamName).toBe('stream:storage:job:outbox:success');
  });

  it('reads the failure stream the outbox pusher writes to', () => {
    const { streamName } =
      postProcessorsJobOutboxFailureOptionsProvider.useFactory(customConfig);
    expect(streamName).toBe('stream:storage:job:outbox:failure');
  });
});
