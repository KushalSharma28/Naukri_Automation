# Naukri.com Playwright Automation

End-to-end UI automation suite built with **Playwright** and **TypeScript** using the Page Object Model (POM) to log into Naukri.com, search for `"Software Tester"` jobs, apply sorting and multi-select filters, and verify the top 5 matching results.

## Project Structure

```text
├── pages/
│   ├── HomePage.ts              # Login & initial job search page object
│   └── SearchResultsPage.ts     # Sort, filters, View More modal, refresh wait & extraction
├── tests/
│   └── naukri-job-search.spec.ts # Full end-to-end flow (Steps 1–4)
├── playwright.config.ts         # Playwright configuration (dotenv, Chrome, retries, traces)
├── tsconfig.json                # Strict TypeScript configuration
├── .env.example                 # Template for credentials
└── package.json
```

## Setup

1. Install dependencies:
   ```powershell
   npm install
   npx playwright install chromium
   ```

2. Configure credentials via environment variables (or copy `.env.example` to `.env`):
   ```powershell
   $env:NAUKRI_EMAIL="your_email@example.com"
   $env:NAUKRI_PASSWORD="your_password_here"
   ```

## Run

```powershell
# Type-check without running the browser
npm run typecheck

# Run the E2E test (headed by default in playwright.config.ts)
npm test

# Run with Playwright Inspector / debug mode
npm run test:debug

# View the HTML report (includes attached matching-jobs-summary JSON)
npm run report
```

## Notes

- **Refresh Synchronization**: After every sort and filter action, `SearchResultsPage.runAndWaitForRefresh()` waits for Naukri's `/jobapi/` search response (when triggered), loader dismissal, and a DOM signature change.
- **Anti-Bot / CAPTCHA**: Naukri.com may occasionally present a CAPTCHA or OTP challenge on login. Because the test runs headed by default, you can complete any verification challenge manually if prompted in the browser window.
- **Selector Resilience**: Naukri uses dynamic CSS module hashes in React. The page objects combine semantic roles, `title`/placeholder attributes, stable IDs, and multi-strategy fallbacks (inline checkboxes vs. `"View More"` modal).
