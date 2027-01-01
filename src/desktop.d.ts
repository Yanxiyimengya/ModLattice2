import type { Desktop } from '../electron/api';

declare global {
  interface Window { desktop: Desktop }
}
