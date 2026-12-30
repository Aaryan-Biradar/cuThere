import { ApifyClient } from 'apify-client';
import 'dotenv/config';
import { readFileSync } from 'node:fs';

const apifyKeys = Object.keys(process.env)
    .filter((key) => /^APIFY_API_TOKEN_\d+$/.test(key))
    .sort((a, b) => Number(a.match(/\d+$/)[0]) - Number(b.match(/\d+$/)[0]))
    .map((key) => process.env[key])
    .filter(Boolean);

const { accounts } = JSON.parse(readFileSync(new URL('../../../config/accounts.json', import.meta.url), 'utf8'));

export function buildScrapeInput(accountUrls, env = process.env) {
    const resultsLimit = Number(env.SCRAPE_POST_LIMIT || 200);
    if (!Number.isInteger(resultsLimit) || resultsLimit < 1 || resultsLimit > 500) throw new Error('Invalid scrape limit');
    const lookbackDays = Number(env.SCRAPE_LOOKBACK_DAYS || 180);
    if (!Number.isFinite(lookbackDays) || lookbackDays <= 0) throw new Error('Invalid scrape lookback');
    const input = {
        dataDetailLevel: 'basicData',
        resultsLimit,
        skipPinnedPosts: false,
        username: [...new Set(accountUrls.map((url) => url.replace(/\/feed\/?$|\/$/i, '').toLowerCase()))],
        onlyPostsNewerThan: env.SCRAPE_POSTS_NEWER_THAN || `${lookbackDays} days`,
    };
    return input;
}

export async function scrapeLatestPost() {
    const input = buildScrapeInput(accounts);
    if (apifyKeys.length === 0) throw new Error('No Apify keys configured');
    const actorId = process.env.APIFY_ACTOR_ID || 'nH2AHrwxeTRJoN5hX';
    const runNumber = Number(process.env.RUN_NUMBER || 0);
    const startIndex = Number.isSafeInteger(runNumber) && runNumber >= 0 ? runNumber % apifyKeys.length : 0;
    const resumeId = process.env.APIFY_RESUME_RUN_ID;

    for (let i = 0; i < apifyKeys.length; i++) {
        const currentIndex = (startIndex + i) % apifyKeys.length;
        const client = new ApifyClient({ token: apifyKeys[currentIndex] });
        console.log(`Apify key #${currentIndex + 1} (attempt ${i + 1}/${apifyKeys.length})`);
        try {
            const run = resumeId ? await client.run(resumeId).get() : await client.actor(actorId).call(input);
            if (!run && resumeId) continue;
            if (!run || run.status !== 'SUCCEEDED') throw new Error(`Apify run failed (${run?.status || 'not found'})`);
            console.log(`Apify run ID: ${run.id}`);
            const dataset = client.dataset(run.defaultDatasetId);
            const items = [];
            let page;
            do {
                page = await dataset.listItems({ offset: items.length, limit: 1000 });
                items.push(...page.items);
            } while (page.items.length && items.length < page.total);
            if (!items.some((item) => item.id && Number.isFinite(Date.parse(item.timestamp)))) throw new Error('Apify returned no valid Instagram posts');
            console.log(`Scraper found ${items.length} post(s)`);
            return items;
        } catch (error) {
            if ([401, 403, 429].includes(error.statusCode) || (resumeId && error.statusCode === 404)) {
                console.warn(`Apify key #${currentIndex + 1} unavailable. Rotating to next key.`);
                continue;
            }
            throw error;
        }
    }
    throw new Error('All Apify keys unavailable');
}
