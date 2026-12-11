import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  DATA_EXPORT_JOB_OPTIONS,
  DATA_EXPORT_QUEUE,
  QUEUE_PREFIX,
  dataExportJob,
  dataExportJobId,
} from '@aera/email/jobs';

/**
 * Hands a person's export of their own data to the worker (F-7, F-50). The
 * job carries the export's id only; the worker reads the rest. A job that is
 * lost (Redis down while asking) is found by the worker's hourly sweep, so
 * asking never fails for it.
 */
export interface DataExportJobs {
  queue(exportId: string): Promise<void>;
  close(): Promise<void>;
}

export function createQueueDataExportJobs(
  connection: Redis,
  // Tests use a prefix of their own.
  options: { prefix: string } = { prefix: QUEUE_PREFIX },
): DataExportJobs {
  const queue = new Queue(DATA_EXPORT_QUEUE, {
    connection,
    prefix: options.prefix,
    defaultJobOptions: DATA_EXPORT_JOB_OPTIONS,
  });
  return {
    async queue(exportId) {
      const data = dataExportJob.parse({ kind: 'build', exportId });
      // One job per export: asking again while it waits adds none.
      await queue.add('build', data, { jobId: dataExportJobId(exportId) });
    },
    close: () => queue.close(),
  };
}
