import * as fs from 'fs';
import { EnhancementPipeline } from '../pipelines/EnhancementPipeline';

/**
 * CLI runner for `npm run enhance-videos`
 * (called by the Scheduled Content Generation workflow, every 6 hours).
 *
 * Runs EnhancementPipeline.enhance() on one input video and prints the
 * EnhancementResult (video URL, thumbnail URL, metadata, quality metrics,
 * processing time) as JSON.
 *
 * Inputs:
 *   Input video:  first command-line argument, else INPUT_VIDEO env.
 *                 The file must exist — the runner checks before running.
 *   Options (env, all optional):
 *     ENHANCE_UPSCALE=true        upscale flag
 *     ENHANCE_COLOR_GRADE=true    color grading flag
 *     ENHANCE_SUBTITLES=true      subtitle generation flag
 *     ENHANCE_THUMBNAILS=<n>      number of thumbnail variants
 */

function fail(message: string): never {
  console.error(`enhance-videos: ${message}`);
  process.exit(1);
}

function envFlag(name: string): boolean | undefined {
  const raw = process.env[name];
  if (raw === undefined) {
    return undefined;
  }
  return raw.toLowerCase() === 'true';
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
  const inputVideo = args[0] || process.env.INPUT_VIDEO;

  if (!inputVideo) {
    fail('no input video: pass a video file path as the first argument or set INPUT_VIDEO');
  }
  if (!fs.existsSync(inputVideo)) {
    fail(`input video not found: ${inputVideo}`);
  }

  const thumbnailsRaw = process.env.ENHANCE_THUMBNAILS;
  const thumbnails = thumbnailsRaw ? parseInt(thumbnailsRaw, 10) : undefined;
  if (thumbnailsRaw && (thumbnails === undefined || Number.isNaN(thumbnails))) {
    fail(`ENHANCE_THUMBNAILS must be a number, got "${thumbnailsRaw}"`);
  }

  const pipeline = new EnhancementPipeline();
  const result = await pipeline.enhance(inputVideo, {
    upscale: envFlag('ENHANCE_UPSCALE'),
    colorGrade: envFlag('ENHANCE_COLOR_GRADE'),
    addSubtitles: envFlag('ENHANCE_SUBTITLES'),
    generateThumbnails: thumbnails,
  });

  console.log(JSON.stringify(result, null, 2));
}

// Run if this file is executed directly
if (require.main === module) {
  main().catch((error) => {
    console.error('enhance-videos: unexpected error:', error);
    process.exit(1);
  });
}

export { main as enhanceVideosMain };
