import { AutoContentPipeline } from '../pipelines/AutoContentPipeline';
import { NFTStorySetService } from '../services/NFTStorySetService';

/**
 * CLI runner for `npm run generate-videos`
 * (called by the Scheduled Content Generation workflow, every 6 hours).
 *
 * Drives AutoContentPipeline.generateContent() / batchGenerate() — the same
 * pipeline the AI Video Generation workflow invokes inline.
 *
 * Inputs (first source that yields a value wins):
 *   Story set IDs:  command-line arguments, else STORY_SET_IDS (comma-
 *                   separated, uses batchGenerate), else STORY_SET_ID.
 *                   The special value "auto" (used by the AI Video workflow)
 *                   picks the first draft story set, as that workflow does.
 *   Provider:       --provider=<name> argument, else PROVIDER env, else
 *                   "sora" (the workflow default). One of: runway, sora,
 *                   synthesia, domoai, kling.
 *   Provider keys:  read from the environment only, mapped exactly as the
 *                   AI Video Generation workflow maps them:
 *                   runway <- RUNWAY_API_KEY, sora <- OPENAI_API_KEY,
 *                   synthesia <- SYNTHESIA_API_KEY, domo <- DOMOAI_API_KEY,
 *                   kling <- KLING_API_KEY.
 *
 * HONEST LIMIT — read before relying on this runner:
 * NFTStorySetService keeps story sets in an in-memory Map, and
 * AutoContentPipeline constructs its own private instance of that service.
 * A fresh CLI process therefore starts with an empty store: there is no way
 * for this runner to obtain a story set that was created by any other
 * process, and any configured ID fails with "Story set not found". This
 * runner surfaces that as a clear non-zero exit; it does not invent a story
 * set. Generation can only succeed once story sets persist outside process
 * memory (a founder decision — see the workflow diagnosis, Option C).
 */

type Provider = 'runway' | 'sora' | 'synthesia' | 'domoai' | 'kling';

const PROVIDERS: Provider[] = ['runway', 'sora', 'synthesia', 'domoai', 'kling'];

function fail(message: string): never {
  console.error(`generate-videos: ${message}`);
  process.exit(1);
}

function resolveProvider(args: string[]): Provider {
  const flagged = args.find((arg) => arg.startsWith('--provider='));
  const raw = (flagged ? flagged.slice('--provider='.length) : process.env.PROVIDER) || 'sora';
  if (!PROVIDERS.includes(raw as Provider)) {
    fail(`unknown provider "${raw}" — expected one of: ${PROVIDERS.join(', ')}`);
  }
  return raw as Provider;
}

function resolveStorySetIds(args: string[]): string[] {
  const positional = args.filter((arg) => !arg.startsWith('--'));
  if (positional.length > 0) {
    return positional;
  }
  if (process.env.STORY_SET_IDS) {
    return process.env.STORY_SET_IDS.split(',')
      .map((id) => id.trim())
      .filter((id) => id.length > 0);
  }
  if (process.env.STORY_SET_ID) {
    return [process.env.STORY_SET_ID];
  }
  return [];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const provider = resolveProvider(args);
  let storySetIds = resolveStorySetIds(args);

  if (storySetIds.length === 0) {
    fail(
      'no story set ID configured: pass IDs as arguments, or set STORY_SET_ID / STORY_SET_IDS (comma-separated)'
    );
  }

  const pipeline = new AutoContentPipeline({
    runway: { apiKey: process.env.RUNWAY_API_KEY as string },
    sora: { apiKey: process.env.OPENAI_API_KEY as string },
    synthesia: { apiKey: process.env.SYNTHESIA_API_KEY as string },
    domo: { apiKey: process.env.DOMOAI_API_KEY as string },
    kling: { apiKey: process.env.KLING_API_KEY as string },
    autoPublish: process.env.AUTO_PUBLISH === 'true',
  });

  // Mirror the AI Video Generation workflow: "auto" means the first draft.
  if (storySetIds.length === 1 && storySetIds[0] === 'auto') {
    const storyService = new NFTStorySetService();
    const drafts = await storyService.getStorySetsByStatus('draft');
    if (drafts.length === 0) {
      fail(
        'no draft story sets found — the story-set store is in-memory and starts empty in a fresh process, so no set can be picked automatically'
      );
    }
    storySetIds = [drafts[0].id];
  }

  try {
    if (storySetIds.length === 1) {
      const job = await pipeline.generateContent(storySetIds[0], provider);
      console.log(`Job created: ${job.id} (story set ${job.storySetId}, provider ${job.provider})`);
      console.log(`Status: ${job.status}`);
    } else {
      const jobs = await pipeline.batchGenerate(storySetIds, provider);
      console.log(`Queued ${jobs.length} video generation jobs`);
      for (const job of jobs) {
        console.log(`Job ${job.id}: story set ${job.storySetId}, status ${job.status}`);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith('Story set not found')) {
      fail(
        `${message} — story sets live only in NFTStorySetService's in-memory Map and do not persist across processes, so this ID cannot resolve in a fresh CLI run`
      );
    }
    fail(message);
  }
}

// Run if this file is executed directly
if (require.main === module) {
  main().catch((error) => {
    console.error('generate-videos: unexpected error:', error);
    process.exit(1);
  });
}

export { main as generateVideosMain };
