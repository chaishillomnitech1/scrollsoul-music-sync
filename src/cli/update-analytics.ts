import * as fs from 'fs';
import { AnalyticsService } from '../services/AnalyticsService';

/**
 * CLI runner for `npm run update-analytics`
 * (called by the Scheduled Content Generation workflow, every 6 hours).
 *
 * Calls AnalyticsService.updateAnalytics(id, data) and prints the updated
 * campaign-analytics record as JSON.
 *
 * Inputs (first source that yields a value wins):
 *   Record ID:  first positional command-line argument, else ANALYTICS_ID env.
 *   Update data: a JSON file — path given with --data=<path>, else
 *                ANALYTICS_DATA_FILE env. The file must hold a JSON object
 *                with fields of a campaign-analytics record (for example
 *                totalReach, totalImpressions, engagementRate, totalRevenue,
 *                metrics). Nothing is invented: no file, no update.
 *
 * HONEST LIMIT — read before relying on this runner:
 * AnalyticsService keeps its records in an in-memory Map with no persistence
 * or loading of any kind. A record created by an earlier process (for
 * example the platform server) cannot be seen by a fresh CLI process, so
 * updateAnalytics() throws "Analytics not found" for any ID here. This
 * runner surfaces that as a clear non-zero exit rather than creating a
 * stand-in record to update. Updating analytics from a scheduled CLI run
 * becomes possible only once the service persists its records (a founder
 * decision — see the workflow diagnosis).
 */

function fail(message: string): never {
  console.error(`update-analytics: ${message}`);
  process.exit(1);
}

function resolveDataFile(args: string[]): string | undefined {
  const flagged = args.find((arg) => arg.startsWith('--data='));
  if (flagged) {
    return flagged.slice('--data='.length);
  }
  return process.env.ANALYTICS_DATA_FILE;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const positional = args.filter((arg) => !arg.startsWith('--'));
  const id = positional[0] || process.env.ANALYTICS_ID;
  if (!id) {
    fail('no analytics record ID configured: pass it as the first argument or set ANALYTICS_ID');
  }

  const dataFile = resolveDataFile(args);
  if (!dataFile) {
    fail(
      'no update data configured: pass --data=<path-to-json> or set ANALYTICS_DATA_FILE to a JSON file with the fields to update'
    );
  }
  if (!fs.existsSync(dataFile)) {
    fail(`update data file not found: ${dataFile}`);
  }

  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      fail(`update data file ${dataFile} must hold a JSON object of fields to update`);
    }
    data = parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof SyntaxError) {
      fail(`update data file ${dataFile} is not valid JSON: ${error.message}`);
    }
    throw error;
  }

  const service = new AnalyticsService();
  try {
    const updated = service.updateAnalytics(id, data);
    console.log(JSON.stringify(updated, null, 2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith('Analytics not found')) {
      fail(
        `${message} — analytics records live only in AnalyticsService's in-memory Map and do not persist across processes, so no record created elsewhere can be updated from a fresh CLI run`
      );
    }
    fail(message);
  }
}

// Run if this file is executed directly
if (require.main === module) {
  main().catch((error) => {
    console.error('update-analytics: unexpected error:', error);
    process.exit(1);
  });
}

export { main as updateAnalyticsMain };
