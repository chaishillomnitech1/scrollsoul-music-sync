import * as fs from 'fs';
import { YouTubePublisher } from '../publishers/YouTubePublisher';
import { TikTokPublisher } from '../publishers/TikTokPublisher';

/**
 * CLI runner for `npm run publish-all`
 * (called by the Scheduled Content Generation workflow, every 6 hours).
 *
 * Publishes each item of a publish manifest through the platform
 * publishers that exist in this repo (YouTubePublisher, TikTokPublisher)
 * and prints one JSON line per published item: { platform, videoId, url }.
 *
 * The manifest (first source that yields a value wins):
 *   --manifest=<path> argument, else PUBLISH_MANIFEST_FILE env.
 * It must hold a JSON array of items:
 *   { platform: "youtube", videoFile, title, description, tags?,
 *     privacyStatus?: "public" | "private" | "unlisted", playlistId?,
 *     notifySubscribers? }
 *   { platform: "tiktok", videoUrl, title, description,
 *     privacyLevel?: "PUBLIC" | "FRIENDS" | "SELF" }
 * Nothing is invented: no manifest, no publish.
 *
 * Credentials come from the environment only, under the names the
 * workflow already provides: YOUTUBE_API_KEY (plus optional
 * YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET / YOUTUBE_ACCESS_TOKEN) and
 * TIKTOK_API_KEY (plus optional TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET).
 * They are never hardcoded or logged.
 *
 * HONEST LIMITS — read before relying on this runner:
 * - Publishers exist in this repo for YouTube and TikTok only. The
 *   workflow also names Instagram and Twitter, but no publisher or
 *   client for either exists under src/ — a manifest item naming one
 *   fails with a clear per-item error instead of being faked.
 * - YouTubeClient.uploadVideo performs the videos.insert metadata call,
 *   but the resumable media-byte transport does not exist in that client
 *   yet (see its own doc comment), so a published YouTube result means
 *   the insert call succeeded — the honest state of the code today.
 */

interface ManifestItem {
  platform?: unknown;
  videoFile?: unknown;
  videoUrl?: unknown;
  title?: unknown;
  description?: unknown;
  tags?: unknown;
  privacyStatus?: unknown;
  privacyLevel?: unknown;
  playlistId?: unknown;
  notifySubscribers?: unknown;
}

function fail(message: string): never {
  console.error(`publish-all: ${message}`);
  process.exit(1);
}

function resolveManifestFile(args: string[]): string | undefined {
  const flagged = args.find((arg) => arg.startsWith('--manifest='));
  if (flagged) {
    return flagged.slice('--manifest='.length);
  }
  return process.env.PUBLISH_MANIFEST_FILE;
}

function readManifest(file: string): ManifestItem[] {
  if (!fs.existsSync(file)) {
    fail(`publish manifest not found: ${file}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) {
      fail(`publish manifest ${file} is not valid JSON: ${error.message}`);
    }
    throw error;
  }
  if (!Array.isArray(parsed)) {
    fail(`publish manifest ${file} must hold a JSON array of publish items`);
  }
  return parsed as ManifestItem[];
}

function requireString(item: ManifestItem, field: keyof ManifestItem, index: number): string {
  const value = item[field];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`item ${index}: "${field}" must be a non-empty string`);
  }
  return value;
}

function stringTags(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((tag): tag is string => typeof tag === 'string');
}

let youtubePublisher: YouTubePublisher | undefined;
function getYouTubePublisher(): YouTubePublisher {
  if (!youtubePublisher) {
    const apiKey = process.env.YOUTUBE_API_KEY;
    if (!apiKey) {
      throw new Error('YOUTUBE_API_KEY is not set — YouTube items cannot be published');
    }
    youtubePublisher = new YouTubePublisher(
      apiKey,
      process.env.YOUTUBE_CLIENT_ID,
      process.env.YOUTUBE_CLIENT_SECRET,
      process.env.YOUTUBE_ACCESS_TOKEN
    );
  }
  return youtubePublisher;
}

let tiktokPublisher: TikTokPublisher | undefined;
function getTikTokPublisher(): TikTokPublisher {
  if (!tiktokPublisher) {
    const accessToken = process.env.TIKTOK_API_KEY;
    if (!accessToken) {
      throw new Error('TIKTOK_API_KEY is not set — TikTok items cannot be published');
    }
    tiktokPublisher = new TikTokPublisher(
      accessToken,
      process.env.TIKTOK_CLIENT_KEY ?? '',
      process.env.TIKTOK_CLIENT_SECRET ?? ''
    );
  }
  return tiktokPublisher;
}

async function publishItem(item: ManifestItem, index: number): Promise<void> {
  const platform = item.platform;
  if (platform !== 'youtube' && platform !== 'tiktok') {
    throw new Error(
      `item ${index}: unsupported platform ${JSON.stringify(platform)} — publishers exist in this repo for youtube and tiktok only`
    );
  }

  const title = requireString(item, 'title', index);
  const description = requireString(item, 'description', index);

  if (platform === 'youtube') {
    const videoFile = requireString(item, 'videoFile', index);
    const privacyStatus =
      item.privacyStatus === 'private' || item.privacyStatus === 'unlisted'
        ? item.privacyStatus
        : 'public';
    const result = await getYouTubePublisher().publish({
      videoFile,
      title,
      description,
      tags: stringTags(item.tags),
      privacyStatus,
      playlistId:
        typeof item.playlistId === 'string' ? item.playlistId : undefined,
      notifySubscribers:
        typeof item.notifySubscribers === 'boolean'
          ? item.notifySubscribers
          : undefined,
    });
    console.log(JSON.stringify({ platform, videoId: result.videoId, url: result.url }));
    return;
  }

  const videoUrl = requireString(item, 'videoUrl', index);
  const privacyLevel =
    item.privacyLevel === 'FRIENDS' || item.privacyLevel === 'SELF'
      ? item.privacyLevel
      : 'PUBLIC';
  const result = await getTikTokPublisher().publish({
    videoUrl,
    title,
    description,
    privacyLevel,
  });
  console.log(JSON.stringify({ platform, videoId: result.videoId, url: result.url }));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const manifestFile = resolveManifestFile(args);
  if (!manifestFile) {
    fail(
      'no publish manifest configured: pass --manifest=<path-to-json> or set PUBLISH_MANIFEST_FILE'
    );
  }

  const items = readManifest(manifestFile);
  if (items.length === 0) {
    fail(`publish manifest ${manifestFile} is an empty array — nothing to publish`);
  }

  let failures = 0;
  for (let index = 0; index < items.length; index++) {
    try {
      await publishItem(items[index], index);
    } catch (error) {
      failures++;
      console.error(
        `publish-all: failed for item ${index}: ${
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
    console.error('publish-all: unexpected error:', error);
    process.exit(1);
  });
}

export { main as publishAllMain };
