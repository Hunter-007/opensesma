/**
 * Regression tests for the 27 Nov 2026 security assessment (findings N1–N12).
 * Each test fails if its fix is undone.
 */
import { beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = 'memory://';
process.env.SMS_DRIVER = 'console';
process.env.VITEST = 'true';

const { getDb, schema } = await import('../src/lib/server/db');
const { and, eq, sql } = await import('drizzle-orm');
const auth = await import('../src/lib/server/auth');
const estates = await import('../src/lib/server/estates');
const links = await import('../src/lib/server/links');
const gate = await import('../src/lib/server/gate');
const admin = await import('../src/lib/server/admin');
const passes = await import('../src/lib/server/passes');

const membership = async (estateId: string, userId: string) => {
	const db = await getDb();
	const [m] = await db.select().from(schema.memberships).where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.estateId, estateId)));
	return m;
};
const userByPhone = async (phone: string) => {
	const db = await getDb();
	return (await db.select().from(schema.users).where(eq(schema.users.phone, phone)))[0];
};
let n = 0;
/** A fresh estate with a manager, two houses and a head of household in house A. */
async function estate() {
	const p = (k: number) => `0809${String(++n).padStart(3, '0')}${String(k).padStart(4, '0')}`;
	const c = await estates.createEstate({ name: `Estate ${n}`, gateNames: ['Main'], admin: { phone: p(1), name: 'Kemi Manager' } });
	const id = c.estate.id;
	const houseA = await estates.addUnit(id, 'Palm Road', '1');
	const houseB = await estates.addUnit(id, 'Palm Road', '2');
	const join = async (unitId: string, phone: string, name: string) => {
		const inv = await estates.createInvite({ estateId: id, unitId, phone: '+234' + phone.slice(1), name, role: 'resident_primary', createdBy: c.admin.id });
		const { session } = await links.acceptInviteAndSignIn(inv.code, name);
		return (await auth.loadSession(session))!.user;
	};
	const headA = await join(houseA.id, p(2), 'Head A');
	const residentB = await join(houseB.id, p(3), 'Resident B');
	const phoneOf = (u: { phone: string }) => '0' + u.phone.slice(4);
	return { id, manager: c.admin, managerPhone: phoneOf(c.admin), houseA, houseB, headA, residentB, phoneOf, p };
}
async function gatePhone(estateId: string, actor: string) {
	const db = await getDb();
	const [g] = await db.select().from(schema.gates).where(eq(schema.gates.estateId, estateId));
	const d = await gate.createDevice(estateId, actor, g.id, 'phone');
	return gate.authDevice(`Bearer ${(await gate.enrollDevice(d.enrollCode!)).token}`);
}

beforeAll(async () => {
	await getDb();
});

describe('N1 — invites never take over an existing member', () => {
	it('a head of household cannot invite the manager’s number', async () => {
		const e = await estate();
		await expect(estates.addHouseholdMember({ estateId: e.id, unitId: e.houseA.id, actorUserId: e.headA.id, phone: e.managerPhone, name: 'x' })).rejects.toMatchObject({
			code: 'already_member'
		});
		expect((await membership(e.id, e.manager.id)).role).toBe('estate_admin');
	});

	it('nor another resident’s number', async () => {
		const e = await estate();
		await expect(estates.addHouseholdMember({ estateId: e.id, unitId: e.houseA.id, actorUserId: e.headA.id, phone: e.phoneOf(e.residentB), name: 'x' })).rejects.toMatchObject({
			code: 'already_member'
		});
	});

	it('an invite made before the person joined some other way can’t sign anyone in as them', async () => {
		const e = await estate();
		// Invite exists for a number…
		const phone = e.p(9);
		const early = await estates.createInvite({ estateId: e.id, unitId: e.houseA.id, phone: '+234' + phone.slice(1), name: 'Later', role: 'resident_sub', createdBy: e.headA.id });
		// …which then becomes a member through another invite.
		const second = await estates.createInvite({ estateId: e.id, unitId: e.houseB.id, phone: '+234' + phone.slice(1), name: 'Later', role: 'resident_primary', createdBy: e.manager.id });
		await links.acceptInviteAndSignIn(second.code, 'Later');
		await expect(links.acceptInviteAndSignIn(early.code, 'Attacker')).rejects.toMatchObject({ code: 'already_member' });
		const u = await userByPhone('+234' + phone.slice(1));
		const m = await membership(e.id, u.id);
		expect(m.unitId).toBe(e.houseB.id);
		expect(m.role).toBe('resident_primary');
		expect(u.name).toBe('Later'); // name not overwritten
	});

	it('the manager’s own invite actions refuse existing members too', async () => {
		const e = await estate();
		await expect(estates.createInvite({ estateId: e.id, unitId: e.houseB.id, phone: e.manager.phone, name: 'x', role: 'resident_primary', createdBy: e.manager.id })).rejects.toMatchObject({
			code: 'already_member'
		});
	});

	it('the spreadsheet import skips people already on the estate', async () => {
		const e = await estate();
		const rows = estates.parseHouseholdCsv(`street,number,name,phone\nPalm Road,9,Someone,${e.managerPhone}`).valid;
		await estates.commitHouseholdImport(e.id, e.manager.id, rows, false);
		const open = await estates.listOpenInvites(e.id);
		expect(open.find((i) => i.phone === e.manager.phone)).toBeUndefined();
		expect((await membership(e.id, e.manager.id)).role).toBe('estate_admin');
	});

	it('still brings in new people and re-admits removed ones', async () => {
		const e = await estate();
		const phone = '+234' + e.p(10).slice(1);
		const inv = await estates.createInvite({ estateId: e.id, unitId: e.houseA.id, phone, name: 'New', role: 'resident_sub', createdBy: e.headA.id });
		const { session } = await links.acceptInviteAndSignIn(inv.code, 'New');
		const u = (await auth.loadSession(session))!.user;
		await estates.deactivateMember(e.id, e.manager.id, (await membership(e.id, u.id)).id);
		const back = await estates.createInvite({ estateId: e.id, unitId: e.houseA.id, phone, name: 'New', role: 'resident_sub', createdBy: e.headA.id });
		await links.acceptInviteAndSignIn(back.code, 'New');
		expect((await membership(e.id, u.id)).status).toBe('active');
	});
});

describe('N2 — security officers can’t change the manager', () => {
	it('“Add a guard” with the manager’s number is refused', async () => {
		const e = await estate();
		const officer = await estates.addStaffAccount({ estateId: e.id, actorUserId: e.manager.id, phone: e.p(20), name: 'Officer', role: 'security_officer' });
		await expect(
			estates.addStaffAccount({ estateId: e.id, actorUserId: officer.id, phone: e.managerPhone, name: 'Boss', role: 'guard', pin: '135790' })
		).rejects.toMatchObject({ code: 'role_taken' });
		expect((await membership(e.id, e.manager.id)).role).toBe('estate_admin');
	});

	it('Approve/Decline only work on join requests', async () => {
		const e = await estate();
		const m = await membership(e.id, e.manager.id);
		await expect(estates.decideMembership(e.id, e.headA.id, m.id, false)).rejects.toMatchObject({ code: 'not_found' });
		expect((await membership(e.id, e.manager.id)).status).toBe('active');
		// A removed resident can't be brought back with Approve.
		const rb = await membership(e.id, e.residentB.id);
		await estates.deactivateMember(e.id, e.manager.id, rb.id);
		await expect(estates.decideMembership(e.id, e.manager.id, rb.id, true)).rejects.toMatchObject({ code: 'not_found' });
		expect((await membership(e.id, e.residentB.id)).status).toBe('disabled');
	});

	it('a real join request can still be approved', async () => {
		const e = await estate();
		const u = await estates.upsertUser('+234' + e.p(21).slice(1), 'Joiner');
		await estates.requestToJoin(e.id, e.houseB.id, u.id, 'Joiner', 'tenancy agreement');
		const m = await membership(e.id, u.id);
		await estates.decideMembership(e.id, e.manager.id, m.id, true);
		expect((await membership(e.id, u.id)).status).toBe('active');
	});
});

describe('N3 — removing someone cancels their invites', () => {
	it('a removed resident can’t use a spare invite to get back in', async () => {
		const e = await estate();
		const phone = '+234' + e.p(30).slice(1);
		const first = await estates.createInvite({ estateId: e.id, unitId: e.houseA.id, phone, name: 'Tenant', role: 'resident_sub', createdBy: e.manager.id });
		const spare = await estates.createInvite({ estateId: e.id, unitId: e.houseA.id, phone, name: 'Tenant', role: 'resident_sub', createdBy: e.manager.id });
		const { session } = await links.acceptInviteAndSignIn(first.code, 'Tenant');
		const userId = (await auth.loadSession(session))!.user.id;
		await estates.deactivateMember(e.id, e.manager.id, (await membership(e.id, userId)).id);
		await expect(links.acceptInviteAndSignIn(spare.code, 'Tenant')).rejects.toMatchObject({ code: 'invite_invalid' });
		expect((await membership(e.id, userId)).status).toBe('disabled');
	});
});

describe('N4 — gate phones can’t collect numbers or flood households', () => {
	it('numbers go only to the phone that asked, a few households an hour, and are audited', async () => {
		const e = await estate();
		const device = await gatePhone(e.id, e.manager.id);
		const other = await gatePhone(e.id, e.manager.id);
		const db = await getDb();
		const old = (id: string) => db.update(schema.walkinRequests).set({ createdAt: new Date(Date.now() - 4 * 60_000) }).where(eq(schema.walkinRequests.id, id));

		const w = await gate.createWalkin(device, { unitId: e.houseA.id, visitorName: 'Visitor' });
		await old(w.id);
		expect((await gate.pollWalkin(device, w.id)).callNumbers).toEqual([e.headA.phone]);
		expect((await gate.pollWalkin(device, w.id)).callNumbers).toEqual([e.headA.phone]); // polling again is free
		expect((await gate.pollWalkin(other, w.id)).callNumbers).toEqual([]); // another phone gets nothing
		const audited = await admin.listAudit(e.id, 50);
		expect(audited.filter((r) => r.a.action === 'walkin.numbers_shown')).toHaveLength(1);

		// Six households an hour, then no more numbers.
		const units = [];
		for (let i = 0; i < 7; i++) units.push(await estates.addUnit(e.id, 'Elm', String(i + 10)));
		for (const [i, u] of units.entries()) {
			const inv = await estates.createInvite({ estateId: e.id, unitId: u.id, phone: '+234' + e.p(40 + i).slice(1), name: `R${i}`, role: 'resident_primary', createdBy: e.manager.id });
			await links.acceptInviteAndSignIn(inv.code, `R${i}`);
		}
		const results = [];
		for (const u of units.slice(0, 6)) {
			const x = await gate.createWalkin(device, { unitId: u.id, visitorName: 'V' });
			await old(x.id);
			results.push(await gate.pollWalkin(device, x.id));
		}
		expect(results.slice(0, 5).every((r) => r.callNumbers.length === 1)).toBe(true);
		expect(results[5].callNumbers).toEqual([]);
		expect(results[5].callLimited).toBe(true);
	});

	it('limits walk-ins per house and per phone', async () => {
		const e = await estate();
		const device = await gatePhone(e.id, e.manager.id);
		for (let i = 0; i < 3; i++) await gate.createWalkin(device, { unitId: e.houseB.id, visitorName: `V${i}` });
		await expect(gate.createWalkin(device, { unitId: e.houseB.id, visitorName: 'V4' })).rejects.toMatchObject({ status: 429 });
		const many = [];
		for (let i = 0; i < 9; i++) many.push(await estates.addUnit(e.id, 'Oak', String(i + 1)));
		let refused = 0;
		for (const u of many) for (let k = 0; k < 2; k++) await gate.createWalkin(device, { unitId: u.id, visitorName: 'V' }).catch(() => refused++);
		// 4 attempts above, then 18 more against a cap of 20 an hour: the last 2 are refused.
		expect(refused).toBe(2);
	});
});

describe('N5 — gate uploads can’t blame anyone or send links', () => {
	it('an override names only a real guard', async () => {
		const e = await estate();
		const device = await gatePhone(e.id, e.manager.id);
		const id = crypto.randomUUID();
		await gate.ingestEvents(device, [{ id, kind: 'override', method: 'override', guardUserId: e.manager.id, guardName: 'Kemi', visitorName: 'X', reason: 'test', deviceTs: Date.now() }]);
		const row = (await admin.listAudit(e.id, 10)).find((r) => r.a.action === 'gate.override')!;
		expect(row.a.actorUserId).toBeNull();
		const db = await getDb();
		const [ev] = await db.select().from(schema.accessEvents).where(eq(schema.accessEvents.id, id));
		expect(ev.guardUserId).toBeNull();
	});

	it('notification text drops links and phone numbers', () => {
		expect(gate.gateText('Call 0803 123 4567 now')).toBe('Call now');
		expect(gate.gateText('Visit https://evil.example/x or www.bad.ng')).toBe('Visit or');
		expect(gate.gateText('pay at bank-help.com/now')).toBe('pay at');
		expect(gate.gateText('Chidi Okafor')).toBe('Chidi Okafor');
	});
});

describe('N7 — invite page is rate-limited', () => {
	it('refuses lookups after 60 an hour from one network', async () => {
		const { load } = await import('../src/routes/join/[code]/+page.server');
		const ctx = { params: { code: 'AAAA-BBBB' }, locals: {}, setHeaders: () => {}, getClientAddress: () => '203.0.113.9' } as never;
		for (let i = 0; i < 60; i++) await load(ctx);
		await expect(load(ctx)).rejects.toMatchObject({ status: 429 });
	});
});

describe('N9 — clean-up covers staff IDs, proof notes, audit details and old invites', () => {
	it('clears personal details past the retention period', async () => {
		const e = await estate();
		const db = await getDb();
		const actor = { userId: e.headA.id, estateId: e.id, unitId: e.houseA.id };
		const { profile } = await passes.addStaffProfile(actor, { name: 'Driver Dan', phone: '08031119999', role: 'Driver', idType: 'NIN', idNumber: '12345678901', schedule: { days: [1], start: '07:00', end: '18:00' } });
		await passes.removeStaffProfile(actor, profile.id);
		const u = await estates.upsertUser('+234' + e.p(50).slice(1), 'Asker');
		await estates.requestToJoin(e.id, e.houseB.id, u.id, 'Asker', 'my tenancy agreement no. 55');
		await estates.decideMembership(e.id, e.manager.id, (await membership(e.id, u.id)).id, false);
		const inv = await estates.createInvite({ estateId: e.id, unitId: e.houseB.id, phone: '+234' + e.p(51).slice(1), name: 'Gone', role: 'resident_primary', createdBy: e.manager.id });
		// Everything happened long ago.
		const long = new Date(Date.now() - 400 * 86_400_000);
		await db.update(schema.staffProfiles).set({ createdAt: long }).where(eq(schema.staffProfiles.id, profile.id));
		await db.update(schema.memberships).set({ createdAt: long }).where(eq(schema.memberships.userId, u.id));
		await db.update(schema.auditLogs).set({ createdAt: long }).where(eq(schema.auditLogs.estateId, e.id));
		await db.update(schema.invites).set({ expiresAt: long }).where(eq(schema.invites.id, inv.id));

		await gate.runRetention();

		const [sp] = await db.select().from(schema.staffProfiles).where(eq(schema.staffProfiles.id, profile.id));
		expect(sp).toMatchObject({ idNumber: '', idType: '', phone: null, name: '[removed]' });
		expect((await membership(e.id, u.id)).proofNote).toBe('');
		const [{ withData }] = await db.select({ withData: sql<number>`count(*)::int` }).from(schema.auditLogs).where(and(eq(schema.auditLogs.estateId, e.id), sql`data is not null`));
		expect(Number(withData)).toBe(0);
		expect(await db.select().from(schema.invites).where(eq(schema.invites.id, inv.id))).toHaveLength(0);
	});

	it('leaves current staff and recent records alone', async () => {
		const e = await estate();
		const db = await getDb();
		const actor = { userId: e.headA.id, estateId: e.id, unitId: e.houseA.id };
		const { profile } = await passes.addStaffProfile(actor, { name: 'Nanny', role: 'Nanny', idType: 'NIN', idNumber: '999', schedule: { days: [1], start: '07:00', end: '18:00' } });
		await db.update(schema.staffProfiles).set({ createdAt: new Date(Date.now() - 400 * 86_400_000) }).where(eq(schema.staffProfiles.id, profile.id));
		await gate.runRetention();
		const [sp] = await db.select().from(schema.staffProfiles).where(eq(schema.staffProfiles.id, profile.id));
		expect(sp.idNumber).toBe('999'); // still employed
	});
});

describe('N10 — gate setup codes are short-lived', () => {
	it('expire after an hour', async () => {
		const e = await estate();
		const db = await getDb();
		const [g] = await db.select().from(schema.gates).where(eq(schema.gates.estateId, e.id));
		const d = await gate.createDevice(e.id, e.manager.id, g.id, 'p');
		const ms = d.enrollExpiresAt!.getTime() - Date.now();
		expect(ms).toBeGreaterThan(55 * 60_000);
		expect(ms).toBeLessThanOrEqual(60 * 60_000);
	});
});

describe('N12 — short APP_SECRET is reported', () => {
	it('health detail says "short" without leaking the secret', async () => {
		const prev = process.env.APP_SECRET;
		process.env.APP_SECRET = 'short-secret';
		process.env.CRON_SECRET = 'cron-secret-for-this-test-0123456789';
		try {
			const { GET } = await import('../src/routes/api/health/+server');
			const res = await GET({ request: new Request('http://x/api/health', { headers: { authorization: 'Bearer cron-secret-for-this-test-0123456789' } }) } as never);
			const body = await res.json();
			expect(body.appSecret).toBe('short');
			expect(JSON.stringify(body)).not.toContain('short-secret');
		} finally {
			if (prev === undefined) delete process.env.APP_SECRET;
			else process.env.APP_SECRET = prev;
			delete process.env.CRON_SECRET;
		}
	});
});
