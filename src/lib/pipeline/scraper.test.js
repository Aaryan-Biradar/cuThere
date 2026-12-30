import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScrapeInput, scrapeRunMayBeIncomplete } from './scraper.js';

test('flags a run that reached its charge limit even when Apify reports success', () => {
    assert.equal(scrapeRunMayBeIncomplete({ options: { maxTotalChargeUsd: 0.500304 }, usageTotalUsd: 0.4998 }), true);
    assert.equal(scrapeRunMayBeIncomplete({ options: { maxTotalChargeUsd: 3.76 }, usageTotalUsd: 3.10 }), false);
    assert.equal(scrapeRunMayBeIncomplete({}, 'Reached max data limit, aborting the run'), true);
    assert.equal(scrapeRunMayBeIncomplete({}), false);
});

test('scrape covers a longer history and deduplicates profile URLs', () => {
    const input = buildScrapeInput(['https://instagram.com/club/', 'https://instagram.com/CLUB/feed/'], {});
    assert.equal(input.resultsLimit, 200);
    assert.equal(input.onlyPostsNewerThan, '180 days');
    assert.deepEqual(input.username, ['https://instagram.com/club']);
});

test('scrape honors configured bounds and rejects invalid limits', () => {
    const input = buildScrapeInput([], { SCRAPE_POST_LIMIT: '50', SCRAPE_LOOKBACK_DAYS: '30' });
    assert.equal(input.resultsLimit, 50);
    assert.equal(input.onlyPostsNewerThan, '30 days');
    assert.throws(() => buildScrapeInput([], { SCRAPE_POST_LIMIT: '501' }));
    assert.throws(() => buildScrapeInput([], { SCRAPE_LOOKBACK_DAYS: '-1' }));
});
