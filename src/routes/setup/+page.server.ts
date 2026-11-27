import { error, fail, redirect, type Cookies } from '@sveltejs/kit';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, schema } from '$lib/server/db';
import { addDemoData, createEstate } from '$lib/server/estates';
import { createSession } from '$lib/server/auth';
import { attempt, setSessionCookie, str } from '$lib/server/guards';
import { AppError, audit, rateLimit } from '$lib/server/util';
import { hmac, safeEqual } from '$lib/server/crypto';
import { config } from '$lib/server/config';
import { normalisePhone } from '$lib/shared/phone';
import { isValidPin } from '$lib/shared/pin';
import type { Actions, PageServerLoad } from './$types';

/**
 * Who may use this page:
 * - in production, only someone who types the setup key (SETUP_TOKEN) into the
 *   form here. The key is never accepted in the web address any more, because
 *   addresses end up in browser history, chat messages and server logs
 *   (security finding N6, 27 Nov 2026). Typing it sets a short-lived cookie
 *   for /setup only;
 * - in development, anyone on an empty install.
 * The key holder (the OpenSesma operator) can also sign back in as an estate
 * manager, since without SMS codes there is no other way for a manager to
 * recover access on a new phone.
 */
const UNLOCK_COOKIE = 'os_setup';
const UNLOCK_MINUTES = 30;
const unlockValue = (token: string) => hmac(`setup-unlock:${token}`);

async function access(cookies: Cookies) {
	const token = process.env.SETUP_TOKEN;
	const given = cookies.get(UNLOCK_COOKIE) ?? '';
	const db = await getDb();
	const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.estates);
	if (token && given && safeEqual(unlockValue(token), given)) return { ok: true, operator: true, estates: n };
	if (config.isProd) return { ok: false, operator: false, estates: n };
	return { ok: n === 0, operator: false, estates: n };
}

const randomPin = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));

export const load: PageServerLoad = async ({ url, cookies, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' });
	// Old setup links put the key in the address. Don't honour them: the key has to be typed.
	const oldLink = url.searchParams.has('token');
	const a = await access(cookies);
	if (!a.ok) {
		if (!process.env.SETUP_TOKEN && config.isProd) error(403, 'Estate setup is closed.');
		return { locked: true as const, oldLink, canSignIn: false, hasEstates: a.estates > 0, demoPin: '' };
	}
	if (oldLink) redirect(303, '/setup'); // take the key out of the address bar
	return { locked: false as const, oldLink: false, canSignIn: a.operator && a.estates > 0, hasEstates: a.estates > 0, demoPin: randomPin() };
};

export const actions: Actions = {
	unlock: async ({ request, cookies, getClientAddress }) => {
		if (!(await rateLimit(`setup-unlock:${getClientAddress()}`, 10, 3600))) return fail(429, { unlockError: 'Too many attempts. Try again in an hour.' });
		const token = process.env.SETUP_TOKEN;
		const given = String((await request.formData()).get('key') ?? '').trim();
		if (!token || !given || !safeEqual(token, given)) return fail(403, { unlockError: "That setup key isn't right." });
		cookies.set(UNLOCK_COOKIE, unlockValue(token), { path: '/setup', httpOnly: true, sameSite: 'strict', secure: config.isProd, maxAge: UNLOCK_MINUTES * 60 });
		redirect(303, '/setup');
	},
	create: async ({ request, cookies }) => {
		if (!(await access(cookies)).ok) error(403, 'Estate setup is closed');
		const fd = await request.formData();
		const values = Object.fromEntries(fd) as Record<string, string>;
		const demo = fd.get('demo') === 'on';
		const result = await attempt(async () => {
			const gateNames = str(fd, 'gates')
				.split(/[\n,]/)
				.map((g) => g.trim())
				.filter(Boolean);
			if (!str(fd, 'name')) throw new AppError('Enter the estate name');
			if (!gateNames.length) throw new AppError('Add at least one gate');
			if (!str(fd, 'adminName')) throw new AppError('Enter the estate manager’s name');
			if (demo && !isValidPin(str(fd, 'demoPin'))) throw new AppError('The test guard PIN must be 6 digits');
			const created = await createEstate({
				name: str(fd, 'name'),
				address: str(fd, 'address'),
				gateNames,
				admin: { phone: str(fd, 'adminPhone'), name: str(fd, 'adminName') }
			});
			if (demo) await addDemoData(created.estate.id, created.admin.id, str(fd, 'demoPin'));
			return created;
		}, values);
		if ('estate' in result) {
			// Sign a brand-new manager straight in on this device. If the phone
			// already belonged to someone elsewhere, only the operator (setup token)
			// may sign them in, via "Sign in as estate manager".
			const db = await getDb();
			const [{ n }] = await db
				.select({ n: sql<number>`count(*)::int` })
				.from(schema.memberships)
				.where(sql`${schema.memberships.userId} = ${result.admin.id}`);
			if (n > 1 && !(await access(cookies)).operator) redirect(303, '/login?next=/admin');
			setSessionCookie(cookies, await createSession(result.admin.id, result.estate.id));
			redirect(303, `/admin?welcome=1${demo ? '&demo=1' : ''}`);
		}
		return result;
	},
	manager: async ({ request, cookies, getClientAddress }) => {
		const a = await access(cookies);
		if (!a.operator) error(403, 'Setup key required');
		const fd = await request.formData();
		const values = { managerPhone: str(fd, 'managerPhone') };
		const result = await attempt(async () => {
			if (!(await rateLimit(`setup-signin:${getClientAddress()}`, 10, 3600))) throw new AppError('Too many attempts. Try again later', 429);
			const phone = normalisePhone(str(fd, 'managerPhone'));
			if (!phone) throw new AppError('Enter a valid phone number');
			const db = await getDb();
			const [row] = await db
				.select({ userId: schema.users.id, estateId: schema.memberships.estateId })
				.from(schema.users)
				.innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id))
				.where(and(eq(schema.users.phone, phone), eq(schema.memberships.role, 'estate_admin'), eq(schema.memberships.status, 'active')))
				.limit(1);
			if (!row) throw new AppError('No estate manager has that phone number');
			await audit(db, { estateId: row.estateId, actorUserId: row.userId, action: 'manager.setup_signin', entity: 'user', entityId: row.userId });
			return { session: await createSession(row.userId, row.estateId) };
		}, values);
		if ('session' in result) {
			setSessionCookie(cookies, result.session);
			redirect(303, '/admin');
		}
		return result;
	}
};
