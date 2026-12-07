/**
 * Connector registry: the single list of every real source.
 *
 * Three tiers:
 *  1. Free auto-sync (rss/api, no OAuth): GitHub, YouTube, blog RSS, Notion.
 *  2. Manual capture surfaces already working (upload, voice, link),
 *     shown for completeness; the scheduler never runs them.
 *  3. OAuth/API-gated (Google, LinkedIn, X, iCloud), honest
 *     "needs credentials" state, NO fake sync.
 */

import { IDENTITY_CONFIG } from '@/config/identity';
import { syncFeed } from './feed';
import { notionConnector } from './notion';
import { googleDriveConnector } from './google';
import { googleCalendarEventsConnector, googleTasksConnector, gmailConnector } from '@/lib/connectors/google-extra';
import { spotifyConnector } from '@/lib/connectors/spotify';
import { linkedinConnector, twitterConnector } from '@/lib/connectors/exports';
import { appleHealthConnector } from '@/lib/connectors/apple-health';
import { icloudCalendarConnector } from '@/lib/connectors/icloud';
import { voiceConnector } from '@/lib/connectors/voice';
import { getConfigValue, getCustomFeeds } from './config';
import type { Connector, SyncResult } from './types';

/** github.com/<user> → <user>; env override wins. */
function githubUser(): string | null {
  const saved = getConfigValue('github');
  if (saved) return saved;
  if (process.env.GITHUB_USER) return process.env.GITHUB_USER;
  try {
    const seg = new URL(IDENTITY_CONFIG.GITHUB_URL).pathname.split('/').filter(Boolean)[0];
    return seg || null;
  } catch {
    return null;
  }
}

/** Build a feed-backed connector whose URL is resolved lazily at sync time. */
function feedConnector(cfg: {
  id: string;
  label: string;
  category: Connector['category'];
  cadenceMins: number;
  setupHint: string;
  requires: Connector['requires'];
  resolveUrl: () => string | null;
}): Connector {
  return {
    id: cfg.id,
    label: cfg.label,
    category: cfg.category,
    kind: 'rss',
    requires: cfg.requires,
    cadenceMins: cfg.cadenceMins,
    setupHint: cfg.setupHint,
    configured: () => Boolean(cfg.resolveUrl()),
    async sync(opts): Promise<SyncResult> {
      const feedUrl = cfg.resolveUrl();
      if (!feedUrl) return { ingested: 0, skipped: 0, error: 'NOT_CONFIGURED' };
      return syncFeed({ connectorId: cfg.id, source: cfg.id, feedUrl }, opts);
    },
  };
}

/** A source that only captures via a UI surface, never auto-synced. */
function manualConnector(cfg: {
  id: string;
  label: string;
  category: Connector['category'];
  setupHint: string;
}): Connector {
  return {
    id: cfg.id,
    label: cfg.label,
    category: cfg.category,
    kind: 'manual',
    requires: 'none',
    cadenceMins: 0,
    setupHint: cfg.setupHint,
    configured: () => true,
    async sync(): Promise<SyncResult> {
      return { ingested: 0, skipped: 0, error: 'MANUAL: capture from the Buffer surface' };
    },
  };
}

export const CONNECTORS: Connector[] = [
  // ── Tier 1: free auto-sync ──────────────────────────────────────────────
  feedConnector({
    id: 'github',
    label: 'GitHub',
    category: 'code',
    cadenceMins: 120,
    requires: 'none',
    setupHint: 'Enter your GitHub username to read your public activity.',
    resolveUrl: () => {
      const user = githubUser();
      return user && /^[A-Za-z0-9-]+$/.test(user) ? `https://github.com/${user}.atom` : null;
    },
  }),
  feedConnector({
    id: 'youtube',
    label: 'YouTube',
    category: 'video',
    cadenceMins: 360,
    requires: 'env',
    setupHint: 'Add your YouTube channel to sync new uploads.',
    resolveUrl: () => {
      const channel = getConfigValue('youtube') || process.env.YOUTUBE_CHANNEL_ID;
      return channel ? `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channel)}` : null;
    },
  }),
  feedConnector({
    id: 'blog',
    label: 'Blog / Medium / Substack',
    category: 'writing',
    cadenceMins: 240,
    requires: 'env',
    setupHint: 'Add the feed address of your blog, Medium or Substack.',
    resolveUrl: () => getConfigValue('blog') || process.env.BLOG_RSS_URL || null,
  }),
  notionConnector,

  // ── Tier 2: manual capture surfaces (already working) ───────────────────
  manualConnector({ id: 'upload', label: 'File upload', category: 'files', setupHint: 'Upload PDF, text, HTML or Markdown from the Buffer page.' }),
  voiceConnector,
  manualConnector({ id: 'link', label: 'Article URL', category: 'writing', setupHint: 'Paste a link on the Buffer page to fetch and extract an article.' }),

  // ── Tier 3: OAuth-gated, real flow (Google, Spotify, LinkedIn, X, iCloud) ──
  googleDriveConnector,
  googleCalendarEventsConnector,
  googleTasksConnector,
  gmailConnector,
  spotifyConnector,
  linkedinConnector,
  twitterConnector,
  appleHealthConnector,
  icloudCalendarConnector,
];

/** Feeds the owner added in the app, each a connector of its own. */
export function customFeedConnectors(): Connector[] {
  return getCustomFeeds().map((f) => ({
    ...feedConnector({
      id: f.id,
      label: f.label,
      category: 'writing',
      cadenceMins: 240,
      requires: 'none',
      setupHint: f.url,
      resolveUrl: () => f.url,
    }),
    custom: true,
  }));
}

export function getConnector(id: string): Connector | undefined {
  return CONNECTORS.find((c) => c.id === id);
}
