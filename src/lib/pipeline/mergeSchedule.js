import { isReal } from './placeholders.js';

// A newer post wins conflicting concrete schedule details; an unknown field
// never replaces a concrete value from the other post.
export function mergeSchedule(existing, incoming, incomingIsNewer) {
  const older = incomingIsNewer ? existing : incoming;
  const newer = incomingIsNewer ? incoming : existing;
  return Object.fromEntries(['date', 'time'].map(key => [key, isReal(newer[key]) ? newer[key] : older[key]]));
}
