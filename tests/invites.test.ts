/**
 * Invites the manager sends from the Residents page: imported invites show up
 * ready to send (no retyping), joined people drop off the list, and an expired
 * invite can be renewed in one tap without reviving the old link.
 */
import { beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = 'memory://';
process.env.VITEST = 'true';

const { getDb, schema } = await import('../src/lib/server/db');
const { eq } = await import('drizzle-orm');
const estates = await import('../src/lib/server/estates');
const links = await import('../src/lib/server/links');

let estateId: string;
let otherEstateId: string;
let adminId: string;

beforeAll(async () => {
	await getDb();
	const c = await estates.createEstate({ name: 'Invite Estate', gateNames: ['Main'], admin: { phone: '08060000001', name: 'Manager' } });
	estateId = c.estate.id;
	adminId = c.admin.id;
	const o = await estates.createEstate({ name: 'Other Estate', gateNames: ['Main'], admin: { phone: '08060000009', name: 'Other' } });
	otherEstateId = o.estate.id;
	const report = estates.parseHouseholdCsv('street,number,name,phone\nPalm Road,1,Bola Ade,08060000002\nPalm Road,2,,\nPalm Road,3,Chika Obi,08060000003');
	await estates.commitHouseholdImport(estateId, adminId, report.valid, false);
});

describe('open invites', () => {
	it('lists imported invites with a ready-to-send message', async () => {
		const open = await estates.listOpenInvites(estateId);
		expect(open.map((i) => i.name).sort()).toEqual(['Bola Ade', 'Chika Obi']);
		const bola = open.find((i) => i.name === 'Bola Ade')!;
		expect(bola.expired).toBe(false);
		expect(bola.message).toContain('Hi Bola');
		expect(bola.message).toContain('1 Palm Road');
		expect(bola.message).toContain('/join/');
	});

	it('only shows invites for the manager’s own estate', async () => {
		expect(await estates.listOpenInvites(otherEstateId)).toEqual([]);
	});

	it('drops someone off the list once they join', async () => {
		const chika = (await estates.listOpenInvites(estateId)).find((i) => i.name === 'Chika Obi')!;
		const code = chika.message!.match(/\/join\/([A-Z0-9-]+)/i)![1];
		await links.acceptInviteAndSignIn(code, 'Chika Obi');
		const open = await estates.listOpenInvites(estateId);
		expect(open.find((i) => i.name === 'Chika Obi')).toBeUndefined();
	});

	it('renews an expired invite: new link works, old link is dead', async () => {
		const db = await getDb();
		const bola = (await estates.listOpenInvites(estateId)).find((i) => i.name === 'Bola Ade')!;
		const [old] = await db.select().from(schema.invites).where(eq(schema.invites.id, bola.id));
		await db.update(schema.invites).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.invites.id, bola.id));

		const listed = (await estates.listOpenInvites(estateId)).find((i) => i.name === 'Bola Ade')!;
		expect(listed.expired).toBe(true);
		expect(listed.message).toBeNull(); // nothing to send for a dead link

		const fresh = await estates.renewInvite(estateId, adminId, bola.id);
		expect(fresh.code).not.toBe(old.code);
		expect(fresh.phone).toBe(old.phone);
		expect(fresh.unitId).toBe(old.unitId);
		expect(await estates.findInvite(fresh.code)).not.toBeNull();
		// Even if the old one hadn't expired, renewing retires it.
		await db.update(schema.invites).set({ expiresAt: new Date(Date.now() + 86_400_000) }).where(eq(schema.invites.id, bola.id));
		expect(await estates.findInvite(old.code)).toBeNull();

		const after = (await estates.listOpenInvites(estateId)).filter((i) => i.name === 'Bola Ade');
		expect(after).toHaveLength(1);
		expect(after[0].id).toBe(fresh.id);
	});

	it('won’t renew another estate’s invite', async () => {
		const bola = (await estates.listOpenInvites(estateId)).find((i) => i.name === 'Bola Ade')!;
		await expect(estates.renewInvite(otherEstateId, adminId, bola.id)).rejects.toMatchObject({ code: 'not_found' });
	});
});
