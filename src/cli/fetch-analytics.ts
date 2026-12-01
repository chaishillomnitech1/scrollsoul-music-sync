import * as fs from 'fs';
import { YouTubeClient } from '../integrations/YouTubeClient';

/**
 * CLI runner for `npm run fetch-analytics`
 * (called by the Monitor Content Performance workflow, hourly).
 *
 * Fetches YouTube statistics for a configured set of video IDs via
 * YouTubeClient.getVideoAnalytics() and prints one JSON line per video.
 *
 * Where the video IDs come from (first source that yields any wins):
 *   1. Command-line arguments:  npm run fetch-analytics -- <videoId> [moreIds...]
 *   2. YOUTUBE_VIDEO_IDS env:   comma-separated list of video IDs
 *   3. YOUTUBE_VIDEO_IDS_FILE:  path to a JSON file holding an array of
 *      video ID strings, or an object with a "videoIds" array.
 *
 * The repo has no persistent catalog of YouTube video IDs (TrackService and
 * YouTubeVideoIntegrationService both keep their records in in-memory Maps),
 * so there is no in-repo list this runner could honestly read. If no source
 * yields an ID, the runner exits non-zero with a clear message instead of
 * guessing. The API key is read from YOUTUBE_API_KEY (the variable the
 * workflow already provides); it is never hardcoded or logged.
 */

function fail(message: string): never {
  console.error(`fetch-analytics: ${message}`);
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

function resolveVideoIds(): string[] {
  const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
  if (args.length > 0) {
    return args;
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

async function main(): Promise<void> {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    fail('YOUTUBE_API_KEY is not set — the YouTube Data API cannot be called without it');
  }

  const videoIds = resolveVideoIds();
  if (videoIds.length === 0) {
    fail(
      'no video IDs configured: pass IDs as arguments, set YOUTUBE_VIDEO_IDS (comma-separated), or set YOUTUBE_VIDEO_IDS_FILE to a JSON file of IDs'
    );
  }

  const client = new YouTubeClient(apiKey);
  let failures = 0;

  for (const videoId of videoIds) {
    try {
      const statistics = await client.getVideoAnalytics(videoId);
      console.log(JSON.stringify({ videoId, statistics }));
    } catch (error) {
      failures++;
      console.error(
        `fetch-analytics: failed for video ${videoId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  if (failures > 0) {
    process.exit(1);
  }
}

// Run if this file is executed directly
if (require.main === module) {
  main().catch((error) => {
    console.error('fetch-analytics: unexpected error:', error);
    process.exit(1);
  });
}

export { main as fetchAnalyticsMain };
