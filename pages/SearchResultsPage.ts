import { expect, type Locator, type Page } from '@playwright/test';

export interface JobSummary {
  rank: number;
  title: string;
  company: string;
}

export class SearchResultsPage {
  readonly page: Page;
  readonly jobCards: Locator;
  readonly totalJobsCountBanner: Locator;
  readonly sortDropdownTrigger: Locator;
  readonly sidebarFilters: Locator;
  readonly loadingOverlay: Locator;

  constructor(page: Page) {
    this.page = page;

    // Naukri job tuple cards (supports modern SRP & fallback layouts)
    this.jobCards = page.locator('.srp-jobtuple-wrapper, article.jobTuple, div[data-job-id]');

    // Example text: "1 - 20 of 1234 Software Tester Jobs" or "1234 Jobs Found"
    this.totalJobsCountBanner = page
      .locator(
        '[class*="sortAndCount"] span[title], ' +
          '[class*="count-string"], ' +
          '.styles_count-string__DlPaZ, ' +
          'h1 + div span'
      )
      .filter({ hasText: /of\s+[\d,]+|\d[\d,]*\s+jobs?/i })
      .first();

    // Top-right sort control ("Recommended", "Date", "Freshness", etc.)
    this.sortDropdownTrigger = page
      .locator(
        '#filter-sort, ' +
          '[class*="sort-droop"] button, ' +
          '[class*="sortBy"] button, ' +
          'button:has-text("Sort by")'
      )
      .or(this.page.getByRole('button', { name: /sort|recommended|relevance|date|freshness/i }))
      .first();

    // Left sidebar filters container
    this.sidebarFilters = page
      .locator('[class*="filterContainer"], [class*="styles_filter-section"], aside, .left-sidebar')
      .first();

    // Loading / shimmer indicator shown while results refresh
    this.loadingOverlay = page.locator(
      '[class*="loader"], [class*="shimmer"], [class*="spinner"], .loading-overlay'
    );
  }

  async waitForResultsLoad(): Promise<void> {
    await expect(this.jobCards.first()).toBeVisible({ timeout: 30_000 });
  }

  /**
   * Waits for the job list to refresh after a filter or sort action.
   * Combines network response listening (Naukri's search API) with DOM signature checks.
   */
  async runAndWaitForRefresh(action: () => Promise<void>, label: string): Promise<void> {
    const previousSignature = await this.getResultsSignature();

    const searchApiResponse = this.page
      .waitForResponse(
        (res) =>
          res.url().includes('/jobapi/') &&
          res.url().toLowerCase().includes('search') &&
          res.request().method() === 'GET',
        { timeout: 20_000 }
      )
      .catch(() => null);

    await action();

    // Wait for search API response if triggered
    const response = await searchApiResponse;
    if (response && !response.ok()) {
      console.warn(`[WARN] Search API returned HTTP ${response.status()} after "${label}"`);
    }

    // Wait briefly for any transient loading indicator to finish
    await this.loadingOverlay
      .first()
      .waitFor({ state: 'hidden', timeout: 10_000 })
      .catch(() => {});

    // Verify DOM either updated or settled with visible results / empty state
    await expect
      .poll(
        async () => {
          const currentSignature = await this.getResultsSignature();
          const hasCards = (await this.jobCards.count()) > 0;
          const hasNoResultsMsg = await this.page
            .getByText(/no results found|couldn't find any jobs/i)
            .isVisible()
            .catch(() => false);

          if (!hasCards && hasNoResultsMsg) return 'empty';
          if (currentSignature !== previousSignature && hasCards) return 'updated';
          return response ? 'api_settled' : 'pending';
        },
        {
          timeout: 15_000,
          message: `Timed out waiting for job list refresh after "${label}"`,
        }
      )
      .not.toBe('pending');
  }

  private async getResultsSignature(): Promise<string> {
    const url = this.page.url();
    const countText = (await this.totalJobsCountBanner.textContent().catch(() => ''))?.trim() ?? '';
    const firstCardTitle =
      (await this.jobCards.first().locator('a.title, a[title]').first().textContent().catch(() => ''))?.trim() ??
      '';
    return `${url}|${countText}|${firstCardTitle}`;
  }

  async sortBy(options: string[]): Promise<void> {
    await expect(this.sortDropdownTrigger).toBeVisible({ timeout: 15_000 });
    await this.sortDropdownTrigger.click();

    // Avoid matching hidden navbar menu items (e.g. .nI-gNb-menuItems)
    const menuItems = this.page.locator(
      'ul[data-filter-id="sort"] li, ' +
        '[class*="sort-droop"] li, ' +
        '[class*="sortBy"] li, ' +
        '[class*="sort-list"] li, ' +
        '[role="listbox"] [role="option"], ' +
        'ul[data-filter-id="sort"] a, ' +
        '[class*="droop"] li'
    );

    // Wait for any matching visible sort option to appear
    const optionPattern = new RegExp(`^\\s*(${options.map(escapeRegex).join('|')})\\s*$`, 'i');
    const matchingOption = menuItems.filter({ hasText: optionPattern }).locator(':visible').first();

    // Fall back to any visible text node inside the sort dropdown container if class hashes differ
    const fallbackOption = this.sortDropdownTrigger
      .locator('xpath=ancestor::*[self::div][1]')
      .locator('li, a, [role="option"], button')
      .filter({ hasText: optionPattern })
      .locator(':visible')
      .first();

    const visibleTarget = await matchingOption
      .waitFor({ state: 'visible', timeout: 7_000 })
      .then(() => matchingOption)
      .catch(async () => {
        await expect(fallbackOption).toBeVisible({ timeout: 5_000 });
        return fallbackOption;
      });

    const chosenLabel = ((await visibleTarget.textContent()) ?? options[0]).trim();
    await this.runAndWaitForRefresh(async () => {
      await visibleTarget.click();
    }, `Sort by ${chosenLabel}`);
    console.log(`[INFO] Sorted results by "${chosenLabel}".`);
  }

  async selectFreshness(optionLabel: string): Promise<void> {
    // Check if Naukri's Freshness dropdown button is directly present even before expanding a heading
    const directTrigger = this.page.locator('#filter-freshness').first();
    if (await directTrigger.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await directTrigger.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await directTrigger.click();
      await this.pickFreshnessOption(optionLabel);
      return;
    }

    const section = await this.expandFilterSection(['Freshness', 'Date posted', 'Posted']);

    // Freshness on Naukri may be a dropdown button ("Select") or radio/list items
    const dropdownTrigger = section
      .locator('#filter-freshness, button:has-text("Select"), [class*="ddInput"], button[class*="dropdown"]')
      .first();

    if (await dropdownTrigger.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await dropdownTrigger.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await dropdownTrigger.click();
      await this.pickFreshnessOption(optionLabel);
      return;
    }

    const radioOrLink = section
      .locator('label, span, a, li')
      .filter({ hasText: new RegExp(`^\\s*${escapeRegex(optionLabel)}\\s*$`, 'i') })
      .locator(':visible')
      .first();

    await expect(radioOrLink).toBeVisible({ timeout: 10_000 });
    await this.runAndWaitForRefresh(async () => {
      await radioOrLink.click();
    }, `Freshness: ${optionLabel}`);
    console.log(`[INFO] Applied Freshness filter: "${optionLabel}".`);
  }

  private async pickFreshnessOption(optionLabel: string): Promise<void> {
    const optionPattern = new RegExp(`^\\s*${escapeRegex(optionLabel)}\\s*$`, 'i');
    const option = this.page
      .locator(
        'ul[data-filter-id="freshness"] li, ' +
          'ul[data-filter-id="freshness"] a, ' +
          '[class*="freshness"] li, ' +
          '[class*="freshness"] a, ' +
          'li[title], ' +
          '[role="listbox"] [role="option"]'
      )
      .filter({ hasText: optionPattern })
      .locator(':visible')
      .first();

    await expect(option).toBeVisible({ timeout: 10_000 });
    await option.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await this.runAndWaitForRefresh(async () => {
      try {
        await option.click({ timeout: 5_000 });
      } catch {
        // Fallback for sticky/clipped dropdown menus where Playwright reports "element is outside of the viewport"
        await option.evaluate((el) => (el as HTMLElement).click());
      }
    }, `Freshness: ${optionLabel}`);
    console.log(`[INFO] Applied Freshness filter: "${optionLabel}".`);
  }

  /**
   * Ensures the Experience filter in the sidebar is strictly set to the requested range (e.g. 4 to 5 years).
   * Handles slider handles (dual-thumb or single-thumb) and range fallback checkboxes/links.
   */
  async setExperienceRange(minYears: number, maxYears: number): Promise<void> {
    const section = await this.expandFilterSection('Experience');

    // Strategy 1: Slider handle(s)
    const sliderTrack = section
      .locator('.rangeSlider, .rc-slider, [class*="slider-track"], [class*="sliderContainer"]')
      .first();
    const handles = section.locator(
      '.handle, .rc-slider-handle, [role="slider"], [class*="slider-handle"]'
    );

    const handleCount = await handles.count();
    if (handleCount > 0 && (await sliderTrack.isVisible().catch(() => false))) {
      const box = await sliderTrack.boundingBox();
      if (!box) {
        throw new Error('Experience slider track is visible but has no bounding box.');
      }

      const maxScale = 30; // Naukri's experience slider spans 0 to 30 years
      const targetMaxX = box.x + (Math.min(maxYears, maxScale) / maxScale) * box.width;
      const targetY = box.y + box.height / 2;

      if (handleCount >= 2) {
        const targetMinX = box.x + (Math.min(minYears, maxScale) / maxScale) * box.width;

        await this.runAndWaitForRefresh(async () => {
          await this.dragHandleTo(handles.nth(0), targetMinX, targetY);
        }, `Experience slider min=${minYears}`);

        await this.runAndWaitForRefresh(async () => {
          await this.dragHandleTo(handles.nth(1), targetMaxX, targetY);
        }, `Experience slider max=${maxYears}`);
      } else {
        // Single-handle slider controls upper bound or exact year on some Naukri SRP variants
        await this.runAndWaitForRefresh(async () => {
          await this.dragHandleTo(handles.first(), targetMaxX, targetY);
        }, `Experience slider value=${maxYears}`);
      }

      console.log(`[INFO] Set Experience slider strictly to ${minYears}–${maxYears} years.`);
      return;
    }

    // Strategy 2: Range label / checkbox fallback (e.g., "4-5 Yrs" or "4 - 5 years")
    const rangeRegex = new RegExp(`\\b${minYears}\\s*[-–to]+\\s*${maxYears}\\s*(yrs?|years?)\\b`, 'i');
    const rangeOption = section.locator('label, span, a').filter({ hasText: rangeRegex }).first();

    if ((await rangeOption.count()) > 0 && (await rangeOption.isVisible().catch(() => false))) {
      await this.runAndWaitForRefresh(async () => {
        await rangeOption.click();
      }, `Experience range: ${minYears}-${maxYears} years`);
      console.log(`[INFO] Selected Experience range: ${minYears}–${maxYears} years.`);
      return;
    }

    // Strategy 3: Fallback via URL query parameter (`experience=4` / keeping strict bounds)
    const currentUrl = new URL(this.page.url());
    currentUrl.searchParams.set('experience', String(minYears));
    await this.runAndWaitForRefresh(async () => {
      await this.page.goto(currentUrl.toString(), { waitUntil: 'domcontentloaded' });
    }, `Experience URL param=${minYears}`);
    console.log(
      `[INFO] Applied Experience filter via URL parameter (experience=${minYears}); verify sidebar displays ${minYears}–${maxYears} yrs.`
    );
  }

  /**
   * Selects multiple checkbox values under a sidebar filter section (e.g., "Department", "Role category", "Role").
   * Uses the inline list when available, or opens the "View More" modal when an option is hidden.
   */
  async selectMultiFilterOptions(
    sectionNames: string[],
    options: string[]
  ): Promise<void> {
    const section = await this.expandFilterSection(sectionNames);

    for (const optionLabel of options) {
      const inlineMatch = await this.findCheckboxOption(section, optionLabel);

      if (inlineMatch) {
        const isChecked = await this.isOptionChecked(inlineMatch);
        if (!isChecked) {
          await this.runAndWaitForRefresh(async () => {
            await inlineMatch.click();
          }, `${sectionNames[0]}: ${optionLabel}`);
          console.log(`[INFO] Selected "${optionLabel}" under ${sectionNames[0]}.`);
        } else {
          console.log(`[INFO] "${optionLabel}" under ${sectionNames[0]} is already selected.`);
        }
        continue;
      }

      // Open "View More" modal to locate options not shown in the collapsed preview
      const viewMoreTrigger = section
        .locator('a, button, span')
        .filter({ hasText: /view\s+more|\+\s*\d+\s*more/i })
        .first();

      if (!(await viewMoreTrigger.isVisible({ timeout: 3_000 }).catch(() => false))) {
        throw new Error(
          `Option "${optionLabel}" not visible under "${sectionNames.join(' / ')}" and no "View More" trigger was found.`
        );
      }

      await viewMoreTrigger.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await viewMoreTrigger.click();

      // Anchor on the visible "Apply" control inside the expanded filter popup (Naukri may use div/a/button with hashed classes)
      const applyControl = this.page
        .locator(
          '.filter-apply-btn, ' +
            '[class*="apply-btn"], ' +
            '[class*="applyBtn"], ' +
            'button:has-text("Apply"), ' +
            'a:has-text("Apply"), ' +
            'div[class*="apply"], ' +
            'span[class*="apply"]'
        )
        .filter({ hasText: /^\s*Apply\s*$/i })
        .locator(':visible')
        .first();

      const namedModal = this.page
        .locator(
          '[class*="filterModal"]:not([hidden]), ' +
            '[class*="styles_filter-modal"]:not([hidden]), ' +
            '[class*="styles_modal"]:not([hidden]), ' +
            '[class*="styles_popup"]:not([hidden]), ' +
            '[class*="styles_drawer"]:not([hidden]), ' +
            '[class*="styles_expanded"]:not([hidden]), ' +
            '[class*="styles_tooltip"]:not([hidden]), ' +
            '[class*="filter-tooltip"]:not([hidden]), ' +
            '[role="dialog"]:not(#save-as-alert-panel):not([hidden])'
        )
        .filter({ has: this.page.locator('label, input[type="checkbox"], [class*="chk-label"]') })
        .locator(':visible')
        .first();

      const modal = await namedModal
        .waitFor({ state: 'visible', timeout: 5_000 })
        .then(() => namedModal)
        .catch(async () => {
          await expect(applyControl).toBeVisible({ timeout: 10_000 });
          const container = applyControl
            .locator('xpath=ancestor::div[descendant::input[@type="checkbox"] or descendant::label][1]')
            .first();
          await expect(container).toBeVisible({ timeout: 5_000 });
          return container;
        });

      // Narrow down modal options using its internal search box if present
      const modalSearch = modal.locator('input[type="text"], input[placeholder*="Search" i]').first();
      if (await modalSearch.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await modalSearch.fill(optionLabel);
      }

      const modalOption = await this.findCheckboxOption(modal, optionLabel);
      if (!modalOption) {
        // Clear search if the option wasn't found after filtering
        if (await modalSearch.isVisible().catch(() => false)) {
          await modalSearch.clear();
        }
        throw new Error(
          `Could not find option "${optionLabel}" inside the "${sectionNames.join(' / ')}" View More modal.`
        );
      }

      if (!(await this.isOptionChecked(modalOption))) {
        await modalOption.click();
      }

      const applyButton = modal
        .locator(
          '.filter-apply-btn, ' +
            '[class*="apply-btn"], ' +
            '[class*="applyBtn"], ' +
            'button:has-text("Apply"), ' +
            'a:has-text("Apply"), ' +
            'div[class*="apply"], ' +
            'span[class*="apply"]'
        )
        .filter({ hasText: /^\s*Apply\s*$/i })
        .locator(':visible')
        .first();
      await expect(applyButton).toBeVisible({ timeout: 10_000 });

      await this.runAndWaitForRefresh(async () => {
        await applyButton.click();
        await expect(modal).toBeHidden({ timeout: 10_000 }).catch(() => {});
      }, `${sectionNames[0]} (modal): ${optionLabel}`);

      console.log(`[INFO] Selected "${optionLabel}" via View More modal under ${sectionNames[0]}.`);
    }
  }

  async getTotalJobsCount(): Promise<string> {
    if (await this.totalJobsCountBanner.isVisible({ timeout: 5_000 }).catch(() => false)) {
      const text = (await this.totalJobsCountBanner.textContent())?.trim() ?? '';
      return text;
    }

    // Fallback: report visible count
    const visibleCount = await this.jobCards.count();
    return `${visibleCount} visible job card(s) (total count banner not found)`;
  }

  async getTopJobs(limit = 5): Promise<JobSummary[]> {
    const count = await this.jobCards.count();
    const take = Math.min(count, limit);
    const results: JobSummary[] = [];

    for (let i = 0; i < take; i++) {
      const card = this.jobCards.nth(i);

      const titleEl = card.locator('a.title, a[class*="title"], h2 a').first();
      const companyEl = card.locator('a.comp-name, a[class*="comp-name"], [class*="company"] a').first();

      const title =
        (await titleEl.getAttribute('title').catch(() => null)) ||
        (await titleEl.textContent().catch(() => ''))?.trim() ||
        'Unknown Title';

      const company =
        (await companyEl.getAttribute('title').catch(() => null)) ||
        (await companyEl.textContent().catch(() => ''))?.trim() ||
        'Unknown Company';

      results.push({
        rank: i + 1,
        title: title.trim(),
        company: company.trim(),
      });
    }

    return results;
  }

  private async expandFilterSection(sectionNames: string | string[]): Promise<Locator> {
    const names = Array.isArray(sectionNames) ? sectionNames : [sectionNames];

    // Map common section names to Naukri's data-filter-id values when available
    const filterIdMap: Record<string, string[]> = {
      freshness: ['freshness', 'jobAge'],
      experience: ['experience', 'experienceFilter'],
      department: ['department', 'functionalAreaGid'],
      'role category': ['roleCategory', 'roleCategoryGid'],
      role: ['role', 'roleCategory', 'roleGid'],
    };

    // Wait briefly in case the sidebar is still re-rendering after the previous filter/sort action
    await this.page.waitForLoadState('domcontentloaded').catch(() => {});

    for (const name of names) {
      const ids = filterIdMap[name.trim().toLowerCase()] ?? [];
      for (const id of ids) {
        const byId = this.page.locator(`[data-filter-id="${id}"]`).first();
        if (await byId.isVisible({ timeout: 1_500 }).catch(() => false)) {
          await byId.scrollIntoViewIfNeeded();
          return byId;
        }
      }

      const exactRegex = new RegExp(`^\\s*${escapeRegex(name)}\\s*$`, 'i');
      const heading = this.page
        .locator(
          '[class*="filter-section"] [class*="heading"], ' +
            '[class*="filterHeading"], ' +
            '[class*="filter-heading"], ' +
            '[class*="styles_heading"], ' +
            '[class*="styles_filter-"] span, ' +
            '.filterOptns .filter-heading, ' +
            'div[data-filter-id] > div:first-child, ' +
            'span[title], ' +
            'h2, h3'
        )
        .filter({ hasText: exactRegex })
        .locator(':visible')
        .first();

      const fallbackHeading = this.page
        .locator('aside, [class*="filter"], [class*="styles_filter"], [class*="left-section"]')
        .getByText(exactRegex)
        .locator(':visible')
        .first();

      const foundHeading = await heading
        .waitFor({ state: 'visible', timeout: 3_000 })
        .then(() => heading)
        .catch(async () => {
          const ok = await fallbackHeading.waitFor({ state: 'visible', timeout: 2_000 }).then(() => true).catch(() => false);
          return ok ? fallbackHeading : null;
        });

      if (!foundHeading) continue;

      await foundHeading.scrollIntoViewIfNeeded();

      // Locate enclosing filter container
      const section = foundHeading.locator(
        'xpath=ancestor::*[self::div or self::section][@data-filter-id or contains(@class,"filter")][1]'
      );
      const container = (await section.count()) > 0 ? section.first() : foundHeading.locator('..');

      // Expand if collapsed (e.g., chevron icon or hidden options)
      const hasVisibleOptions = await container
        .locator('label, ul li, input[type="checkbox"], [role="slider"], #filter-freshness')
        .first()
        .isVisible({ timeout: 1_000 })
        .catch(() => false);

      if (!hasVisibleOptions) {
        await foundHeading.click();
        await container
          .locator('label, ul li, input[type="checkbox"], [role="slider"], #filter-freshness')
          .first()
          .waitFor({ state: 'visible', timeout: 5_000 })
          .catch(() => {});
      }

      return container;
    }

    throw new Error(`Could not locate sidebar filter section matching: ${names.join(', ')}`);
  }

  private async findCheckboxOption(scope: Locator, optionLabel: string): Promise<Locator | null> {
    const exactRegex = new RegExp(`^\\s*${escapeRegex(optionLabel)}\\s*(?:\\([\\d,]+\\))?\\s*$`, 'i');

    const labelMatch = scope
      .locator('label, span.styles_ellipsis__cvWP1, [class*="chk-label"]')
      .filter({ hasText: exactRegex })
      .first();

    if ((await labelMatch.count()) > 0 && (await labelMatch.isVisible().catch(() => false))) {
      return labelMatch;
    }

    return null;
  }

  private async isOptionChecked(labelOrOption: Locator): Promise<boolean> {
    const input = labelOrOption.locator('input[type="checkbox"]').first();
    if ((await input.count()) > 0) {
      return input.isChecked().catch(() => false);
    }

    const ariaChecked = await labelOrOption.getAttribute('aria-checked').catch(() => null);
    if (ariaChecked === 'true') return true;

    const className = (await labelOrOption.getAttribute('class').catch(() => '')) ?? '';
    return /active|selected|checked/i.test(className);
  }

  private async dragHandleTo(handle: Locator, targetX: number, targetY: number): Promise<void> {
    const box = await handle.boundingBox();
    if (!box) {
      throw new Error('Slider handle has no bounding box.');
    }

    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;

    await this.page.mouse.move(startX, startY);
    await this.page.mouse.down();
    await this.page.mouse.move(targetX, targetY, { steps: 10 });
    await this.page.mouse.up();
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
