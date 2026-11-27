import { api } from '$lib/server/guards';
import { config } from '$lib/server/config';
import { runRetention } from '$lib/server/gate';
import { AppError } from '$lib/server/util';
import { safeEqual } from '$lib/server/crypto';
import type { RequestHandler } from './$types';

/**
 * Daily job: NDPA retention + housekeeping. Netlify's scheduled function POSTs
 * here; Vercel Cron GETs it (vercel.json), sending `Authorization: Bearer
 * <CRON_SECRET>` itself when CRON_SECRET is set. Both need the secret.
 */
const run: RequestHandler = ({ request }) =>
	api(async () => {
		const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
		if (!config.cronSecret || !safeEqual(given, config.cronSecret)) throw new AppError('Forbidden', 403);
		return runRetention();
	});
export const POST = run;
export const GET = run;
