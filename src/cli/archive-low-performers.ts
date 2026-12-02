import * as fs from 'fs';
import { YouTubeClient } from '../integrations/YouTubeClient';

/**
 * CLI runner for `npm run archive-low-performers`
 * (called by the Monitor Content Performance workflow, hourly).
 *
 * Scans the configured videos against a view threshold and prints one
 * JSON line per video: { videoId, title, viewCount, action }, where
 * action is "archive-candidate" (at or below the threshold) or
 * "kept-above-threshold". The candidates are the set that should be set
 * to unlisted.
 *
 * Where the video IDs come from (first source that yields any wins) —
 * identical to fetch-analytics, so the runners always agree on the set:
 *   1. Command-line arguments
 *   2. YOUTUBE_VIDEO_IDS env (comma-separated)
 *   3. YOUTUBE_VIDEO_IDS_FILE env (JSON array, or object with "videoIds")
 *
 * Threshold: --max-views=<n> argument, else ARCHIVE_MAX_VIEWS env.
 * No default is invented: with no threshold configured the runner exits
 * non-zero rather than guessing what "low-performing" means.
 *
 * The API key is read from YOUTUBE_API_KEY (the variable the workflow
 * already provides); it is never hardcoded or logged.
 *
 * HONEST LIMIT — read before relying on this runner:
 * No method anywhere in this repo changes a video's privacy status:
 * YouTubeClient can read metadata/statistics and insert new videos, and
 * its only update path (syncTrackToVideo) writes snippet metadata for a
 * track, never a status. So this runner performs the verifiable half of
 * the step — it identifies the exact archive candidates from live
 * statistics and metadata — and emits them as JSON; setting them
 * unlisted becomes possible only once the client gains a status-update
 * method (a founder decision — see the workflow diagnosis). The limit
 * notice is printed to stderr on every run so it is never silent.
 */

function fail(message: string): never {
  console.error(`archive-low-performers: ${message}`);
  process.exit(1);
}

function videoIdsFromFile(filePath: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    fail(
      `could not read video ID file ${filePath}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  const list: unknown = Array.isArray(parsed)
    ? parsed
    : (parsed as { videoIds?: unknown }).videoIds;

  if (!Array.isArray(list)) {
    fail(
      `video ID file ${filePath} must hold a JSON array of video ID strings (or an object with a "videoIds" array)`
    );
  }

  return list
    .filter((id): id is string => typeof id === 'string')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
}

function resolveVideoIds(args: string[]): string[] {
  const positional = args.filter((arg) => !arg.startsWith('--'));
  if (positional.length > 0) {
    return positional;
  }

  const envIds = process.env.YOUTUBE_VIDEO_IDS;
  if (envIds) {
    return envIds
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id.length > 0);
  }

  const file = process.env.YOUTUBE_VIDEO_IDS_FILE;
  if (file) {
    if (!fs.existsSync(file)) {
      fail(`YOUTUBE_VIDEO_IDS_FILE points at a missing file: ${file}`);
    }
    return videoIdsFromFile(file);
  }

  return [];
}

function resolveMaxViews(args: string[]): number {
  const flagged = args.find((arg) => arg.startsWith('--max-views='));
  const raw = flagged
    ? flagged.slice('--max-views='.length)
    : process.env.ARCHIVE_MAX_VIEWS;
  if (raw === undefined || raw === '') {
    fail(
      'no view threshold configured: pass --max-views=<n> or set ARCHIVE_MAX_VIEWS — no default is assumed'
    );
  }
  const value = parseInt(raw, 10);
  if (Number.isNaN(value) || value < 0) {
    fail(`view threshold must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

async function main(): Promise<void> {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    fail('YOUTUBE_API_KEY is not set — video statistics cannot be read without it');
  }

  const args = process.argv.slice(2);
  const videoIds = resolveVideoIds(args);
  if (videoIds.length === 0) {
    fail(
      'no video IDs configured: pass IDs as arguments, set YOUTUBE_VIDEO_IDS (comma-separated), or set YOUTUBE_VIDEO_IDS_FILE to a JSON file of IDs'
    );
  }

  const maxViews = resolveMaxViews(args);
  const client = new YouTubeClient(apiKey);
  let failures = 0;
  let candidates = 0;

  console.error(
    'archive-low-performers: no client method in this repo can change a video\'s privacy status — emitting the candidate list only; nothing is set unlisted'
  );

  for (const videoId of videoIds) {
    try {
      const metadata = await client.getVideoMetadata(videoId);
      const action =
        metadata.viewCount <= maxViews ? 'archive-candidate' : 'kept-above-threshold';
      if (action === 'archive-candidate') {
        candidates++;
      }
      console.log(
        JSON.stringify({
          videoId,
          title: metadata.title,
          viewCount: metadata.viewCount,
          action,
        })
      );
    } catch (error) {
      failures++;
      console.error(
        `archive-low-performers: failed for video ${videoId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  console.error(
    `archive-low-performers: ${candidates} archive candidate(s) at or below ${maxViews} views, ${failures} failure(s)`
  );

  if (failures > 0) {
    process.exit(1);
  }
}

// Run if this file is executed directly
if (require.main === module) {
  main().catch((error) => {
    console.error('archive-low-performers: unexpected error:', error);
    process.exit(1);
  });
}

export { main as archiveLowPerformersMain };
