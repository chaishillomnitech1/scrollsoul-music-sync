import { EnterpriseDashboard } from '../analytics/EnterpriseDashboard';

/**
 * CLI runner for `npm run generate-report`
 * (called by the Monitor Content Performance workflow, hourly).
 *
 * Calls EnterpriseDashboard.generateReport(configId, startDate, endDate)
 * and prints the generated report as JSON.
 *
 * Inputs (first source that yields a value wins):
 *   Config ID:  first command-line argument, else REPORT_CONFIG_ID env.
 *   Date range: REPORT_START_DATE / REPORT_END_DATE env (ISO dates), else
 *               the trailing 30 days ending today. The range actually used
 *               is printed before the report.
 *
 * HONEST LIMIT — read before relying on this runner:
 * EnterpriseDashboard keeps report configurations in an in-memory Map that
 * is populated only by createReportConfig() inside the same process. No
 * configuration can exist in a fresh CLI process, and this runner does not
 * fabricate one — so a run against a config ID that was never created in
 * this process exits non-zero with "Report configuration not found". That
 * is the true state of the code today: report generation from a scheduled
 * CLI run becomes possible only once report configurations persist outside
 * process memory (a founder decision — see the workflow diagnosis).
 * Note also that generateReport() builds enterprise usage/revenue reports;
 * it is not a content-performance report.
 */

function fail(message: string): never {
  console.error(`generate-report: ${message}`);
  process.exit(1);
}

function parseDate(raw: string, label: string): Date {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    fail(`${label} is not a valid date: "${raw}"`);
  }
  return date;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
  const configId = args[0] || process.env.REPORT_CONFIG_ID;
  if (!configId) {
    fail('no report config ID configured: pass it as the first argument or set REPORT_CONFIG_ID');
  }

  const endDate = process.env.REPORT_END_DATE
    ? parseDate(process.env.REPORT_END_DATE, 'REPORT_END_DATE')
    : new Date();
  const startDate = process.env.REPORT_START_DATE
    ? parseDate(process.env.REPORT_START_DATE, 'REPORT_START_DATE')
    : new Date(endDate.getTime() - 30 * 24 * 60 * 60 * 1000);

  console.log(
    `Generating report for config ${configId}, ${startDate.toISOString()} to ${endDate.toISOString()}`
  );

  const dashboard = new EnterpriseDashboard();
  try {
    const report = dashboard.generateReport(configId, startDate, endDate);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith('Report configuration not found')) {
      fail(
        `${message} — report configurations live only in EnterpriseDashboard's in-memory Map and do not persist across processes, so no config ID can resolve in a fresh CLI run`
      );
    }
    fail(message);
  }
}

// Run if this file is executed directly
if (require.main === module) {
  main().catch((error) => {
    console.error('generate-report: unexpected error:', error);
    process.exit(1);
  });
}

export { main as generateReportMain };
