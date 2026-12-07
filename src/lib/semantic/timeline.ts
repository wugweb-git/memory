export interface TimelineEvent {
  at: string;
  type: string;
  label: string;
  detail?: string;
  packet_id?: string;
}

/** Oldest first. Works for any event shape that carries an ISO `at` time. */
export function buildSemanticTimeline<T extends { at: string }>(events: T[]): T[] {
  return [...events].sort((a, b) => +new Date(a.at) - +new Date(b.at));
}
