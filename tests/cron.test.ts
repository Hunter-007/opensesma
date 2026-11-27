/**
 * The daily maintenance job is called by Netlify (POST) and Vercel Cron (GET).
 * Both must refuse callers without CRON_SECRET.
 */
import { beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = 'memory://';
process.env.VITEST = 'true';
process.env.CRON_SECRET = 'test-cron-secret-0123456789';

const { getDb } = await import('../src/lib/server/db');
const route = await import('../src/routes/api/cron/maintenance/+server');

const call = (method: 'GET' | 'POST', auth?: string) => {
	const request = new Request('http://localhost/api/cron/maintenance', { method, headers: auth ? { authorization: auth } : {} });
	const handler = method === 'GET' ? route.GET : route.POST;
	return handler({ request } as never) as Promise<Response>;
};

beforeAll(async () => {
	await getDb();
});

describe('maintenance cron', () => {
	for (const method of ['GET', 'POST'] as const) {
		it(`${method} refuses a missing or wrong secret`, async () => {
			expect((await call(method)).status).toBe(403);
			expect((await call(method, 'Bearer wrong-secret')).status).toBe(403);
		});
		it(`${method} runs with the right secret`, async () => {
			expect((await call(method, 'Bearer test-cron-secret-0123456789')).status).toBe(200);
		});
	}

	it('refuses everyone when CRON_SECRET is not set', async () => {
		const saved = process.env.CRON_SECRET;
		process.env.CRON_SECRET = '';
		try {
			expect((await call('GET', 'Bearer ')).status).toBe(403);
			expect((await call('GET')).status).toBe(403);
		} finally {
			process.env.CRON_SECRET = saved;
		}
	});
});
