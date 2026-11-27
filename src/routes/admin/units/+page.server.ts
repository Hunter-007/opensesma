import { and, eq } from 'drizzle-orm';
import { attempt, requireAdmin, str } from '$lib/server/guards';
import {
	addUnit,
	commitHouseholdImport,
	createInvite,
	inviteMessage,
	listOpenInvites,
	listUnits,
	parseHouseholdCsv,
	renewInvite,
	setDuesStatus
} from '$lib/server/estates';
import { listMembers } from '$lib/server/admin';
import { memberActions } from '$lib/server/memberActions';
import { getDb, schema } from '$lib/server/db';
import { AppError, audit } from '$lib/server/util';
import { normalisePhone } from '$lib/shared/phone';
import { config } from '$lib/server/config';
import type { DuesStatus } from '$lib/shared/types';
import type { Actions, PageServerLoad } from './$types';

/**
 * Residents: every house with the people in it, the invites still to send,
 * and join requests. One place for everything about residents.
 */
export const load: PageServerLoad = async (event) => {
	const a = requireAdmin(event);
	const [units, members, invites] = await Promise.all([listUnits(a.estateId), listMembers(a.estateId), listOpenInvites(a.estateId)]);
	const residents = members.filter((m) => m.status === 'active' && (m.role === 'resident_primary' || m.role === 'resident_sub'));
	const dues = event.url.searchParams.get('dues');
	return {
		dues,
		pending: members
			.filter((m) => m.status === 'pending')
			.map((m) => ({ id: m.id, name: m.name, phone: m.phone, role: m.role, unitLabel: m.unitLabel, proofNote: m.proofNote, createdAt: m.createdAt.getTime() })),
		// Filtering and search happen in the page, so all houses are sent.
		units: units
			.map((u) => ({
				id: u.id,
				label: u.label,
				active: u.active,
				duesStatus: u.duesStatus,
				people: residents
					.filter((m) => m.unitId === u.id)
					.sort((x, y) => (x.role === 'resident_primary' ? -1 : 1) - (y.role === 'resident_primary' ? -1 : 1))
					.map((m) => ({ id: m.id, name: m.name, phone: m.phone, primary: m.role === 'resident_primary' })),
				invites: invites
					.filter((i) => i.unitId === u.id)
					.map((i) => ({ id: i.id, name: i.name, phone: i.phone, expired: i.expired, message: i.message }))
			})),
		total: units.length,
		smsInvites: config.smsLoginEnabled
	};
};

export const actions: Actions = {
	decide: memberActions.decide,
	link: memberActions.link,
	remove: memberActions.remove,
	add: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			const unit = await addUnit(a.estateId, str(fd, 'street'), str(fd, 'number'));
			const phone = str(fd, 'phone');
			if (phone) {
				const p = normalisePhone(phone);
				if (!p) throw new AppError('House added, but the phone number looks wrong');
				const inv = await createInvite({ estateId: a.estateId, unitId: unit.id, phone: p, name: str(fd, 'name'), role: 'resident_primary', createdBy: a.user.id });
				const house = `${unit.number} ${unit.street}`;
				return { ok: `Added ${house}. Now send the invite.`, invite: { id: inv.id, name: str(fd, 'name'), phone: p, message: inviteMessage(str(fd, 'name'), a.estate.name, house, inv.code) } };
			}
			return { ok: `Added ${unit.number} ${unit.street}.` };
		}, Object.fromEntries(fd));
	},
	preview: async (event) => {
		requireAdmin(event);
		const fd = await event.request.formData();
		const file = fd.get('file');
		const text = file instanceof File && file.size ? await file.text() : str(fd, 'csv');
		if (!text) return { error: 'Choose a CSV file or paste the rows' };
		if (text.length > 1_000_000) return { error: 'That file is too big. Split it into parts of under 5,000 houses.' };
		const report = parseHouseholdCsv(text);
		return { preview: { csv: text, valid: report.valid.slice(0, 500), validCount: report.valid.length, errors: report.errors } };
	},
	import: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			const report = parseHouseholdCsv(str(fd, 'csv'));
			const res = await commitHouseholdImport(a.estateId, a.user.id, report.valid, fd.get('sendInvites') === 'on');
			const withPhone = report.valid.filter((r) => r.phone).length;
			return {
				ok: `Imported ${res.unitsCreated} houses${res.invitesSent ? ` and texted ${res.invitesSent} invites` : ''}.${
					!config.smsLoginEnabled && withPhone ? ` ${withPhone} invites are ready: tap "Start sending" above to send them one by one.` : ''
				}`
			};
		});
	},
	dues: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			await setDuesStatus(a.estateId, a.user.id, str(fd, 'unitId'), str(fd, 'status') as DuesStatus, str(fd, 'note'));
			return { ok: 'Dues status saved.' };
		});
	},
	invite: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			const p = normalisePhone(str(fd, 'phone'));
			if (!p) throw new AppError('Enter a valid phone number');
			const inv = await createInvite({ estateId: a.estateId, unitId: str(fd, 'unitId'), phone: p, name: str(fd, 'name'), role: 'resident_primary', createdBy: a.user.id });
			const [unit] = await (await getDb()).select().from(schema.units).where(eq(schema.units.id, inv.unitId!));
			const house = unit ? `${unit.number} ${unit.street}` : null;
			return { ok: 'Invite ready. Send it to them.', invite: { id: inv.id, name: str(fd, 'name'), phone: p, message: inviteMessage(str(fd, 'name'), a.estate.name, house, inv.code) } };
		}, Object.fromEntries(fd));
	},
	renew: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			const inv = await renewInvite(a.estateId, a.user.id, str(fd, 'inviteId'));
			const [unit] = await (await getDb()).select().from(schema.units).where(eq(schema.units.id, inv.unitId!));
			const house = unit ? `${unit.number} ${unit.street}` : null;
			return { ok: 'New invite ready. Send it to them.', invite: { id: inv.id, name: inv.name, phone: inv.phone!, message: inviteMessage(inv.name, a.estate.name, house, inv.code) } };
		});
	},
	toggle: async (event) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		const db = await getDb();
		const active = str(fd, 'active') === 'true';
		await db.update(schema.units).set({ active }).where(and(eq(schema.units.id, str(fd, 'unitId')), eq(schema.units.estateId, a.estateId)));
		await audit(db, { estateId: a.estateId, actorUserId: a.user.id, action: active ? 'unit.activate' : 'unit.deactivate', entity: 'unit', entityId: str(fd, 'unitId') });
		return { ok: active ? 'House reactivated.' : 'House deactivated. Its passes stop working at the next gate sync.' };
	}
};
