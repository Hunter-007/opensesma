import { and, eq } from 'drizzle-orm';
import { attempt, requireAdmin, str } from '$lib/server/guards';
import { createDevice, regenerateEnrollCode, revokeDevice } from '$lib/server/gate';
import { getDb, schema } from '$lib/server/db';
import { config } from '$lib/server/config';
import { endShiftAsManager, openShifts } from '$lib/server/shifts';
import { listMembers } from '$lib/server/admin';
import { memberActions } from '$lib/server/memberActions';
import { qrSvg } from '$lib/server/qr';
import { formatCode } from '$lib/shared/encoding';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const a = requireAdmin(event);
	const db = await getDb();
	const gates = await db.select().from(schema.gates).where(eq(schema.gates.estateId, a.estateId));
	const devices = await db.select().from(schema.devices).where(eq(schema.devices.estateId, a.estateId));
	const shifts = await openShifts(a.estateId);
	const members = await listMembers(a.estateId);
	const setupUrl = (code: string) => `${config.publicUrl}/gate#setup=${code}`;
	const live = devices.filter((d) => !d.revokedAt && d.enrollCode && d.enrollExpiresAt && d.enrollExpiresAt > new Date());
	// A QR for each open setup code: scanning it with the gate phone's camera opens the console with the code filled in.
	const qr = Object.fromEntries(await Promise.all(live.map(async (d) => [d.id, await qrSvg(setupUrl(d.enrollCode!))] as const)));
	return {
		timeZone: a.estate.timeZone,
		gateUrl: `${config.publicUrl}/gate`,
		me: a.user.id,
		canManageAdmins: a.membership.role === 'estate_admin',
		suggestedPin: String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)),
		guards: members
			.filter((m) => m.status === 'active' && m.role === 'guard')
			.sort((x, y) => x.name.localeCompare(y.name))
			.map((m) => ({ id: m.id, name: m.name, phone: m.phone, hasPin: m.hasPin })),
		managers: members
			.filter((m) => m.status === 'active' && (m.role === 'estate_admin' || m.role === 'security_officer'))
			.map((m) => ({ id: m.id, userId: m.userId, name: m.name, phone: m.phone, role: m.role })),
		gates: gates.map((g) => ({ id: g.id, name: g.name })),
		devices: devices
			.filter((d) => !d.revokedAt)
			.map((d) => ({
				id: d.id,
				name: d.name,
				gateId: d.gateId,
				enrollCode: d.enrollCode && d.enrollExpiresAt && d.enrollExpiresAt > new Date() ? d.enrollCode : null,
				setupUrl: qr[d.id] ? setupUrl(d.enrollCode!) : null,
				setupMessage: qr[d.id]
					? `Gate phone setup for ${gates.find((g) => g.id === d.gateId)?.name ?? 'the gate'}.\n\nOpen this link on the gate phone (in Chrome):\n${setupUrl(d.enrollCode!)}\n\nOr open ${config.publicUrl}/gate and type the code ${formatCode(d.enrollCode!)}. It works once and expires in 1 hour.`
					: null,
				qr: qr[d.id] ?? null,
				enrollExpiresAt: d.enrollExpiresAt?.getTime() ?? null,
				enrolled: !!d.enrolledAt,
				lastSyncAt: d.lastSyncAt?.getTime() ?? null,
				onDuty: shifts
					.filter((s) => s.deviceId === d.id)
					.map((s) => ({ id: s.id, guardName: s.guardName, startedAt: s.startedAt.getTime(), lastSeenAt: s.lastSeenAt.getTime() }))[0] ?? null
			}))
	};
};

export const actions: Actions = {
	addStaff: memberActions.addStaff,
	link: memberActions.link,
	pin: memberActions.pin,
	remove: memberActions.remove,
	create: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			await createDevice(a.estateId, a.user.id, str(fd, 'gateId'), str(fd, 'name'));
			return { ok: 'Now set up the phone at the gate: scan the QR code below with it, or send it the setup link.' };
		});
	},
	reenroll: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			await regenerateEnrollCode(a.estateId, a.user.id, str(fd, 'deviceId'));
			return { ok: 'New setup code made. The old phone is signed out. If it was lost or stolen, give every guard a new PIN.' };
		});
	},
	endShift: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			await endShiftAsManager(a.estateId, a.user.id, str(fd, 'shiftId'));
			return { ok: 'Shift ended. The guard can now start a shift at another gate; the phone signs them out on its next sync.' };
		});
	},
	revoke: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			await revokeDevice(a.estateId, a.user.id, str(fd, 'deviceId'));
			return { ok: 'Phone removed. It is wiped the next time it connects. If it was lost or stolen, give every guard a new PIN (New PIN, above): PINs can be recovered from a stolen phone.' };
		});
	},
	addGate: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		const name = str(fd, 'name');
		if (!name) return { error: 'Enter the gate name' };
		const db = await getDb();
		const { randomId } = await import('$lib/shared/encoding');
		await db.insert(schema.gates).values({ id: randomId(10), estateId: a.estateId, name });
		return { ok: `${name} added.` };
	},
	renameGate: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		const db = await getDb();
		await db
			.update(schema.gates)
			.set({ name: str(fd, 'name') })
			.where(and(eq(schema.gates.id, str(fd, 'gateId')), eq(schema.gates.estateId, a.estateId)));
		return { ok: 'Gate renamed.' };
	}
};
