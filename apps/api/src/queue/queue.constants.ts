export const QUEUE_NAMES = {
  SEARCH_INDEX: 'search-index',
  RECO_REFRESH: 'reco-refresh',
  ANALYTICS_EVENTS: 'analytics-events',
} as const;

export const SEARCH_JOB_NAMES = {
  PROCESS_OUTBOX: 'process-outbox',
  FULL_REINDEX: 'full-reindex',
  RECOVER_OUTBOX: 'recover-outbox',
} as const;

export const RECO_JOB_NAMES = {
  REFRESH_CACHE: 'refresh-cache',
} as const;

export const DEFAULT_BULLMQ_JOB_OPTIONS = {
  attempts: 5,
  backoff: {
    type: 'exponential' as const,
    delay: 1000,
  },
  removeOnComplete: 100,
  removeOnFail: 200,
};
