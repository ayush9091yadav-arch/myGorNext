import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const SYNC_QUEUE_NAME = 'sync';

/** The BullMQ queue for SAP sync jobs. No jobs are defined yet. */
export function createSyncQueue(connection: Redis): Queue {
  return new Queue(SYNC_QUEUE_NAME, { connection });
}
