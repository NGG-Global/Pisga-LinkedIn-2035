import { config } from '../config';
import type { ActivityService } from './ActivityService';
import { MockActivityService } from './mock/MockActivityService';
import { HttpActivityService } from './real/HttpActivityService';

let instance: ActivityService | null = null;

/** One adapter per page load, chosen by configuration. */
export function getActivityService(): ActivityService {
  instance ??=
    config.mode === 'real'
      ? new HttpActivityService({
          apiUrl: config.apiUrl,
          supabaseUrl: config.supabaseUrl,
          supabaseKey: config.supabaseKey,
        })
      : new MockActivityService();
  return instance;
}

export { ActivityError } from './ActivityService';
export type { ActivityService } from './ActivityService';
