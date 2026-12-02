import * as fs from 'fs';
import { AIStrategyEngine, Trend } from '../ai/StrategyEngine';

/**
 * CLI runner for `npm run update-strategy`
 * (called by the Monitor Content Performance workflow, hourly).
 *
 * Feeds performance context into AIStrategyEngine (src/ai/StrategyEngine)
 * and prints the engine's updated strategy as one JSON object:
 * competitor insights for the niche, trending-NFT predictions for the
 * collection, viral concepts for the supplied trends, per-video
 * improvement suggestions, and optimal lengths per platform.
 *
 * Inputs — a JSON file whose path is given with --data=<path>, else the
 * STRATEGY_DATA_FILE env. Recognized fields (all optional except that a
 * niche must resolve from somewhere):
 *   niche:      string — or the first positional argument, or the
 *               STRATEGY_NICHE env (first source that yields one wins)
 *   collection: string — NFT collection for trending predictions
 *   trends:     array of { topic, volume, momentum } for concept generation
 *   videoIds:   array of video ID strings for improvement suggestions
 *   platforms:  array of platform names for optimal-length analysis
 * Sections whose inputs are absent are omitted from the output rather
 * than fed invented values. With no data file at all, the niche alone
 * (from argument or env) still produces the competitor-insights section.
 *
 * The engine is self-contained (no credentials, no network), so this
 * runner runs to completion anywhere the repo compiles.
 */

interface StrategyData {
  niche?: string;
  collection?: string;
  trends?: Trend[];
  videoIds?: string[];
  platforms?: string[];
}

function fail(message: string): never {
  console.error(`update-strategy: ${message}`);
  process.exit(1);
}

function resolveDataFile(args: string[]): string | undefined {
  const flagged = args.find((arg) => arg.startsWith('--data='));
  if (flagged) {
    return flagged.slice('--data='.length);
  }
  return process.env.STRATEGY_DATA_FILE;
}

function readDataFile(file: string): StrategyData {
  if (!fs.existsSync(file)) {
    fail(`strategy data file not found: ${file}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) {
      fail(`strategy data file ${file} is not valid JSON: ${error.message}`);
    }
    throw error;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    fail(`strategy data file ${file} must hold a JSON object`);
  }
  return parsed as StrategyData;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const positional = args.filter((arg) => !arg.startsWith('--'));

  const dataFile = resolveDataFile(args);
  const data: StrategyData = dataFile ? readDataFile(dataFile) : {};

  const niche = positional[0] || process.env.STRATEGY_NICHE || data.niche;
  if (!niche) {
    fail(
      'no niche configured: pass it as the first argument, set STRATEGY_NICHE, or provide "niche" in the strategy data file'
    );
  }

  const engine = new AIStrategyEngine();
  const output: Record<string, unknown> = {
    niche,
    competitorInsights: await engine.analyzeCompetitors(niche),
  };

  if (data.collection) {
    output.trendingPredictions = await engine.predictTrendingNFTs(data.collection);
  }

  if (Array.isArray(data.trends) && data.trends.length > 0) {
    output.viralConcepts = await engine.generateViralConcepts(data.trends);
  }

  const videoIds = stringList(data.videoIds);
  if (videoIds.length > 0) {
    const improvements: Record<string, unknown> = {};
    for (const videoId of videoIds) {
      improvements[videoId] = await engine.suggestContentImprovements(videoId);
    }
    output.contentImprovements = improvements;
  }

  const platforms = stringList(data.platforms);
  if (platforms.length > 0) {
    const optimalLengths: Record<string, unknown> = {};
    for (const platform of platforms) {
      optimalLengths[platform] = await engine.analyzeOptimalLength(platform);
    }
    output.optimalLengths = optimalLengths;
  }

  console.log(JSON.stringify(output, null, 2));
}

// Run if this file is executed directly
if (require.main === module) {
  main().catch((error) => {
    console.error('update-strategy: unexpected error:', error);
    process.exit(1);
  });
}

export { main as updateStrategyMain };
