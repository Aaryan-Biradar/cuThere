import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScrapeInput, scrapeRunMayBeIncomplete, rotateScrapeKeys } from './scraper.js';

test('rotates after a capped run and retains unique posts from both runs', async () => {
    const partial = Object.assign([{ id: 'a' }, { id: 'b' }], { incomplete: true });
    const complete = Object.assign([{ id: 'b' }, { id: 'c' }], { incomplete: false });
    const seen = [];
    const result = await rotateScrapeKeys(2, 0, null, async i => { seen.push(i); return i ? complete : partial; });
    assert.deepEqual(seen, [0, 1]);
    assert.deepEqual(result.map(item => item.id), ['a', 'b', 'c']);
    assert.equal(result.incomplete, false);
});

test('retains partial results if remaining keys are exhausted', async () => {
    const partial = Object.assign([{ id: 'a' }], { incomplete: true });
    const result = await rotateScrapeKeys(2, 0, null, async i => {
        if (!i) return partial;
        throw Object.assign(new Error('limit'), { statusCode: 402 });
    });
    assert.equal(result.incomplete, true);
    assert.equal(result[0].id, 'a');
});

test('does not repeat an incomplete resumed run with another key', async () => {
    let calls = 0;
    const result = await rotateScrapeKeys(2, 0, 'run-id', async () => {
        calls++;
        return Object.assign([{ id: 'a' }], { incomplete: true });
    });
    assert.equal(calls, 1);
    assert.equal(result.incomplete, true);
});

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
