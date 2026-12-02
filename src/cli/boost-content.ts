import * as fs from 'fs';
import { YouTubeClient } from '../integrations/YouTubeClient';

/**
 * CLI runner for `npm run boost-content`
 * (called by the Monitor Content Performance workflow, hourly, only when
 * its analyze step reports underperforming_count > 0).
 *
 * Identifies the videos to boost with paid promotion and prints one JSON
 * line per video: { videoId, viewCount, action }, where action is
 * "queued-for-boost" or "skipped-above-threshold".
 *
 * Where the video IDs come from (first source that yields any wins) —
 * identical to fetch-analytics, so the two runners always agree on the set:
 *   1. Command-line arguments:  npm run boost-content -- <videoId> [moreIds...]
 *   2. YOUTUBE_VIDEO_IDS env:   comma-separated list of video IDs
 *   3. YOUTUBE_VIDEO_IDS_FILE:  path to a JSON file holding an array of
 *      video ID strings, or an object with a "videoIds" array.
 *
 * Optional filter: BOOST_MAX_VIEWS env (integer). When set, only videos
 * whose viewCount is at or below it are queued; when unset, every
 * configured video is queued (the workflow only calls this runner when
 * its analyze step already found underperformers).
 *
 * The API key is read from YOUTUBE_API_KEY (the variable the workflow
 * already provides); it is never hardcoded or logged.
 *
 * HONEST LIMIT — read before relying on this runner:
 * There is no Google Ads client anywhere in this repo (no ads module
 * exists under src/), so no promotion campaign can be created from here.
 * This runner performs the verifiable half of the step — it resolves the
 * same video set as fetch-analytics and re-reads each video's live
 * statistics — and emits the boost queue as JSON. Creating the actual
 * campaigns becomes possible only once an ads client exists (a founder
 * decision — see the workflow diagnosis). The queue-only notice is
 * printed to stderr on every run so the limit is never silent.
 */

function fail(message: string): never {
  console.error(`boost-content: ${message}`);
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

function resolveMaxViews(): number | undefined {
  const raw = process.env.BOOST_MAX_VIEWS;
  if (raw === undefined) {
    return undefined;
  }
  const value = parseInt(raw, 10);
  if (Number.isNaN(value) || value < 0) {
    fail(`BOOST_MAX_VIEWS must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

async function main(): Promise<void> {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    fail('YOUTUBE_API_KEY is not set — video statistics cannot be read without it');
  }

  const videoIds = resolveVideoIds();
  if (videoIds.length === 0) {
    fail(
      'no video IDs configured: pass IDs as arguments, set YOUTUBE_VIDEO_IDS (comma-separated), or set YOUTUBE_VIDEO_IDS_FILE to a JSON file of IDs'
    );
  }

  const maxViews = resolveMaxViews();
  const client = new YouTubeClient(apiKey);
  let failures = 0;
  let queued = 0;

  console.error(
    'boost-content: no Google Ads client exists in this repo — emitting the boost queue only; no campaigns are created'
  );

  for (const videoId of videoIds) {
    try {
      const statistics = await client.getVideoAnalytics(videoId);
      const viewCount = parseInt(String(statistics.viewCount ?? '0'), 10);
      if (Number.isNaN(viewCount)) {
        throw new Error(`statistics for video ${videoId} carried no numeric viewCount`);
      }
      const action =
        maxViews === undefined || viewCount <= maxViews
          ? 'queued-for-boost'
          : 'skipped-above-threshold';
      if (action === 'queued-for-boost') {
        queued++;
      }
      console.log(JSON.stringify({ videoId, viewCount, action }));
    } catch (error) {
      failures++;
      console.error(
        `boost-content: failed for video ${videoId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  console.error(`boost-content: ${queued} video(s) queued for boost, ${failures} failure(s)`);

  if (failures > 0) {
    process.exit(1);
  }
}

// Run if this file is executed directly
if (require.main === module) {
  main().catch((error) => {
    console.error('boost-content: unexpected error:', error);
    process.exit(1);
  });
}

export { main as boostContentMain };
