import { expect, test } from '@playwright/test';
import { HomePage } from '../pages/HomePage';
import { SearchResultsPage } from '../pages/SearchResultsPage';

const SEARCH_KEYWORD = 'software testing';
const INITIAL_EXPERIENCE = '4 years';
const EXP_MIN_YEARS = 4;
const EXP_MAX_YEARS = 5;

const SORT_OPTIONS = ['Freshness', 'Date'];
const FRESHNESS_FILTER = 'Last 1 day';

const DEPARTMENT_FILTERS = [
  'Engineering - Software & QA',
];

// Matches glbl_qcrc=1027 ("Quality Assurance and Testing") under Role category
const ROLE_CATEGORY_FILTERS = [
  'Quality Assurance and Testing',
];

// Hold on the filtered results screen for 10 minutes before finishing / logging out
const POST_FILTER_WAIT_MS = 1 * 60 * 1000;

// Expected query params from reference URL:
// https://www.naukri.com/software-testing-jobs?k=software%20testing&nignbevent_src=jobsearchDeskGNB&experience=4&functionAreaIdGid=5&glbl_qcrc=1027&jobAge=1
const EXPECTED_QUERY_PARAMS: Record<string, string> = {
  experience: '4',
  functionAreaIdGid: '5',
  glbl_qcrc: '1027',
  jobAge: '1',
};

test.describe('Naukri.com End-to-End Job Search & Filtering', () => {
  test('should search for software testing, apply target filters, hold 10 min, and logout if logged in', async ({
    page,
  }) => {
    // Allow enough total time for the flow plus the 10-minute on-screen wait
    test.setTimeout(POST_FILTER_WAIT_MS + 5 * 60 * 1000);

    const email = process.env.NAUKRI_EMAIL?.trim();
    const password = process.env.NAUKRI_PASSWORD?.trim();
    let isLoggedIn = false;

    const homePage = new HomePage(page);
    const resultsPage = new SearchResultsPage(page);

    await test.step('1. Navigation / Optional Authentication', async () => {
      await homePage.goto();
      if (email && password) {
        await homePage.login(email, password);
        isLoggedIn = true;
        console.log('[PASS] Logged in and dashboard fully loaded.');
      } else {
        console.log('[INFO] NAUKRI_EMAIL / NAUKRI_PASSWORD not set — continuing without login.');
      }
    });

    await test.step('2. Initial Job Search: Search "software testing" with 4 years experience', async () => {
      await homePage.performJobSearch(SEARCH_KEYWORD, INITIAL_EXPERIENCE);
      await resultsPage.waitForResultsLoad();
      console.log(`[PASS] Initial search results loaded: ${page.url()}`);
    });

    await test.step('3a. Apply Sorting: Select Freshness (or Date)', async () => {
      await resultsPage.sortBy(SORT_OPTIONS);
    });

    await test.step('3b. Apply Freshness Filter: Last 1 day', async () => {
      await resultsPage.selectFreshness(FRESHNESS_FILTER);
    });

    await test.step('3c. Apply Experience Filter: Strictly 4–5 years', async () => {
      await resultsPage.setExperienceRange(EXP_MIN_YEARS, EXP_MAX_YEARS);
    });

    await test.step('3d. Apply Department Filters (multi-select)', async () => {
      await resultsPage.selectMultiFilterOptions(
        ['Department'],
        DEPARTMENT_FILTERS
      );
    });

    await test.step('3e. Apply Role Category Filter: Quality Assurance and Testing', async () => {
      await resultsPage.selectMultiFilterOptions(
        ['Role category', 'Role Category', 'Role'],
        ROLE_CATEGORY_FILTERS
      );
    });

    await test.step('4. Verification: Verify filter URL params, total matching jobs, and top 5 titles + companies', async () => {
      const currentUrl = new URL(page.url());
      console.log(`[INFO] Final filtered URL: ${currentUrl.toString()}`);

      for (const [param, expectedValue] of Object.entries(EXPECTED_QUERY_PARAMS)) {
        const actualValue = currentUrl.searchParams.get(param);
        expect
          .soft(actualValue, `Expected query param "${param}" to be "${expectedValue}"`)
          .toBe(expectedValue);
      }

      const totalCountText = await resultsPage.getTotalJobsCount();
      const topJobs = await resultsPage.getTopJobs(5);

      console.log('\n========================================');
      console.log(`Total Matching Jobs: ${totalCountText}`);
      console.log('Top 5 Results:');
      if (topJobs.length === 0) {
        console.log('  No matching job cards found.');
      } else {
        for (const job of topJobs) {
          console.log(`  ${job.rank}. ${job.title} — ${job.company}`);
        }
      }
      console.log('========================================\n');

      // Attach summary to Playwright HTML report
      await test.info().attach('matching-jobs-summary', {
        body: JSON.stringify({ totalCountText, topJobs, url: page.url() }, null, 2),
        contentType: 'application/json',
      });

      expect(topJobs.length, 'Expected at least 1 matching job card after filtering').toBeGreaterThan(0);
    });

    await test.step('5. Hold on screen for 10 minutes, then logout if logged in', async () => {
      const waitMinutes = POST_FILTER_WAIT_MS / 60_000;
      console.log(`[INFO] Waiting on filtered results screen for ${waitMinutes} minutes...`);
      await page.waitForTimeout(POST_FILTER_WAIT_MS);
      console.log(`[INFO] Completed ${waitMinutes}-minute wait.`);

      if (isLoggedIn) {
        await homePage.logoutIfLoggedIn();
      } else {
        console.log('[INFO] Session is not logged in — skipping logout.');
      }
    });
  });
});
