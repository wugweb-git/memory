import { MemoryPacket } from './types';
import { packetText } from './normalization';

export function shouldFilter(packet: MemoryPacket): { filtered: boolean; reason?: string } {
  // Everything below measures the readable text, never the JSON wrapper around it.
  const text = packetText(packet.content).toLowerCase();

  // 1. Filter out low-signal GitHub commits (e.g., typo fixes)
  if (packet.source === 'github') {
    const lowSignalKeywords = ['typo', 'fix typo', 'formatting', 'cleanup', 'update readme'];
    if (lowSignalKeywords.some(keyword => text.includes(keyword))) {
      return { filtered: true, reason: 'LOW_SIGNAL_COMMIT_FILTERED' };
    }
  }

  // 2. Filter out empty or near-empty items (`{"description":""}` reads as empty)
  if (text.length < 10) {
    return { filtered: true, reason: 'EMPTY_OR_LOW_CONTENT_FILTERED' };
  }

  // 3. Filter out duplicate activity logs (e.g., repetitive RSS items without new info)
  // This is handled by the hash-based deduplication in the main service, 
  // but we can add specific logic here if needed.

  return { filtered: false };
}
