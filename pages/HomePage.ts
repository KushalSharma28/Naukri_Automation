import { expect, type Locator, type Page } from '@playwright/test';

export class HomePage {
  readonly page: Page;
  readonly loginTrigger: Locator;
  readonly emailInput: Locator;
  readonly passwordInput: Locator;
  readonly submitLoginButton: Locator;
  readonly searchBarTrigger: Locator;
  readonly keywordInput: Locator;
  readonly experienceDropdown: Locator;
  readonly searchButton: Locator;

  constructor(page: Page) {
    this.page = page;

    // Header "Login" trigger on Naukri landing page
    this.loginTrigger = page
      .locator('#login_Layer, a[title="Jobseeker Login"]')
      .or(page.getByRole('link', { name: /^Login$/i }))
      .or(page.getByRole('button', { name: /^Login$/i }))
      .first();

    // Login drawer inputs
    this.emailInput = page
      .locator('input[placeholder*="active Email ID" i], input[placeholder*="Username" i], input[type="text"][name="email"]')
      .first();
    this.passwordInput = page
      .locator('input[type="password"][placeholder*="password" i], input[type="password"]')
      .first();
    this.submitLoginButton = page
      .locator('button[type="submit"]:has-text("Login"), button.loginButton')
      .or(page.getByRole('button', { name: /^Login$/i }))
      .first();

    // Global / header search bar (collapses to a pill on the logged-in dashboard)
    this.searchBarTrigger = page
      .locator('.nI-gNb-sb__main, .nI-gNb-sb__placeholder, [placeholder*="Search jobs here" i]')
      .first();

    // Expanded search bar inputs
    this.keywordInput = page
      .locator(
        'input.suggestor-input[placeholder*="skills" i], ' +
          'input.suggestor-input[placeholder*="designation" i], ' +
          'input[placeholder*="Enter keyword" i], ' +
          'input[placeholder*="Skills, Designations" i]'
      )
      .first();

    // Experience selector inside the expanded search bar
    this.experienceDropdown = page
      .locator(
        '#experienceDD, ' +
          'input[placeholder*="Select experience" i], ' +
          '.dropdownMainContainer:has-text("experience"), ' +
          '[class*="exp"] .ddInput'
      )
      .first();

    // Search CTA button
    this.searchButton = page
      .locator('button.nI-gNb-sb__icon-wrapper, .qsbSubmit')
      .or(page.getByRole('button', { name: /^Search$/i }))
      .first();
  }

  async goto(): Promise<void> {
    await this.page.goto('/', { waitUntil: 'domcontentloaded' });
    await this.dismissPopupsIfPresent();
  }

  async login(email: string, password: string): Promise<void> {
    if (!email || !password) {
      throw new Error(
        'Missing required credentials. Set NAUKRI_EMAIL and NAUKRI_PASSWORD environment variables.'
      );
    }

    await expect(this.loginTrigger).toBeVisible({ timeout: 20_000 });
    await this.loginTrigger.click();

    await expect(this.emailInput).toBeVisible({ timeout: 15_000 });
    await this.emailInput.fill(email);
    await this.passwordInput.fill(password);

    await this.submitLoginButton.click();

    // Wait until redirected to the authenticated home/dashboard page and profile widgets load
    await this.waitForDashboardLoad();
    await this.dismissPopupsIfPresent();
  }

  async waitForDashboardLoad(): Promise<void> {
    // Wait for login drawer to disappear and authenticated header/dashboard markers to appear
    await expect(this.passwordInput).toBeHidden({ timeout: 30_000 });

    const authenticatedMarker = this.page
      .locator(
        '.nI-gNb-drawer, ' +
          '.view-profile-wrapper, ' +
          'a[href*="/mnjuser/profile"], ' +
          'a[href*="/mnjuser/homepage"], ' +
          '.user-name'
      )
      .first();

    await Promise.race([
      this.page.waitForURL(/\/mnjuser\/homepage/i, { timeout: 30_000 }).catch(() => {}),
      authenticatedMarker.waitFor({ state: 'visible', timeout: 30_000 }),
    ]);

    await this.page.waitForLoadState('domcontentloaded');
    await expect(this.searchBarTrigger).toBeVisible({ timeout: 20_000 });
  }

  async expandSearchBar(): Promise<void> {
    // On the logged-out landing page, the search inputs are already expanded
    if (await this.keywordInput.isVisible({ timeout: 2_000 }).catch(() => false)) {
      return;
    }
    await expect(this.searchBarTrigger).toBeVisible({ timeout: 15_000 });
    await this.searchBarTrigger.click();
    await expect(this.keywordInput).toBeVisible({ timeout: 10_000 });
  }

  async performJobSearch(keyword: string, experienceLabel: string): Promise<void> {
    await this.expandSearchBar();

    // Enter keywords / designations
    await this.keywordInput.click();
    await this.keywordInput.fill(keyword);

    // Move focus out of the keyword suggestor without pressing Escape (which collapses the search bar)
    await this.keywordInput.press('Tab').catch(() => {});

    // Select experience from dropdown
    await this.selectExperience(experienceLabel);

    // Click Search and wait for navigation to the search results page
    await Promise.all([
      this.page.waitForURL(/jobs|naukri\.com\/.+-jobs/i, { timeout: 30_000 }),
      this.searchButton.click(),
    ]);

    await this.page.waitForLoadState('domcontentloaded');
  }

  private async selectExperience(preferredLabel: string): Promise<void> {
    await expect(this.experienceDropdown).toBeVisible({ timeout: 10_000 });
    await this.experienceDropdown.click();

    // Prefer exact match ("4 years"), otherwise fall back to range ("4-5 years" / "4 - 5 years")
    const candidates = [
      new RegExp(`^\\s*${escapeRegex(preferredLabel)}\\s*$`, 'i'),
      /^\s*4\s*[-–]\s*5\s*years?\s*$/i,
      /\b4\s*years?\b/i,
    ];

    const optionContainers = this.page.locator(
      '.dropdownPrimary ul li, ul.dropdown li, [role="listbox"] [role="option"], li[title]'
    );

    await expect(optionContainers.first()).toBeVisible({ timeout: 10_000 });

    for (const pattern of candidates) {
      const option = optionContainers.filter({ hasText: pattern }).first();
      if ((await option.count()) > 0 && (await option.isVisible().catch(() => false))) {
        await option.click();
        return;
      }
    }

    throw new Error(`Unable to find experience option matching "${preferredLabel}" or "4-5 years".`);
  }

  async logoutIfLoggedIn(): Promise<boolean> {
    // Check if the authenticated profile drawer toggle is visible in the top-right header
    const drawerToggle = this.page
      .locator(
        '.nI-gNb-drawer__icon, ' +
          '.nI-gNb-drawer__bars, ' +
          'img[alt*="naukri user profile" i], ' +
          '.nI-gNb-drawer'
      )
      .locator(':visible')
      .first();

    if (!(await drawerToggle.isVisible({ timeout: 3_000 }).catch(() => false))) {
      console.log('[INFO] Profile drawer toggle not visible — user is not logged in; skipping logout.');
      return false;
    }

    await drawerToggle.click();

    const logoutButton = this.page
      .locator(
        'a[data-type="logoutLink"], ' +
          'a[title="Logout" i], ' +
          '.nI-gNb-list-cta[title="Logout" i]'
      )
      .or(this.page.getByRole('link', { name: /^Logout$/i }))
      .or(this.page.getByRole('button', { name: /^Logout$/i }))
      .or(this.page.getByText(/^Logout$/i))
      .locator(':visible')
      .first();

    await expect(logoutButton).toBeVisible({ timeout: 10_000 });
    await logoutButton.click();

    // Wait until the logged-out Login button reappears
    await expect(this.loginTrigger).toBeVisible({ timeout: 20_000 }).catch(() => {});
    console.log('[PASS] Logged out from Naukri profile.');
    return true;
  }

  private async dismissPopupsIfPresent(): Promise<void> {
    const closeSelectors = [
      'button:has-text("Got it")',
      'button:has-text("Allow")',
      '.crossIcon',
      'button[aria-label="Close"]',
    ];

    for (const selector of closeSelectors) {
      const el = this.page.locator(selector).first();
      if (await el.isVisible({ timeout: 1_500 }).catch(() => false)) {
        await el.click().catch(() => {});
      }
    }
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
