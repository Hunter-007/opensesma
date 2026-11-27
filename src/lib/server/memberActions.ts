/**
 * Admin form actions for people (residents, guards, managers), shared by the
 * Residents page (/admin/units) and the Guards & gates page (/admin/devices).
 * SvelteKit only shows an action's result on the page that posted it, so each
 * page spreads these into its own `actions`.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { attempt, requireAdmin, str } from './guards';
import { listMembers } from './admin';
import { addStaffAccount, decideMembership, deactivateMember, resetGuardPin } from './estates';
import { createSignInLink } from './links';
import { AppError } from './util';
import type { Role } from '$lib/shared/types';

type StaffRole = Extract<Role, 'guard' | 'security_officer' | 'estate_admin'>;
const STAFF_ROLES: StaffRole[] = ['guard', 'security_officer', 'estate_admin'];

export const memberActions = {
	decide: async (event: RequestEvent) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			const approve = str(fd, 'decision') === 'approve';
			await decideMembership(a.estateId, a.user.id, str(fd, 'membershipId'), approve);
			return { ok: approve ? 'Approved. They can create passes now.' : 'Request declined.' };
		});
	},
	addStaff: async (event: RequestEvent) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			const role = str(fd, 'role') as StaffRole;
			if (!STAFF_ROLES.includes(role)) throw new AppError('Choose a role');
			if (role !== 'guard' && a.membership.role !== 'estate_admin') throw new AppError('Only the estate manager can add managers and security officers', 403);
			const name = str(fd, 'name');
			if (!name) throw new AppError('Enter their name');
			const pin = str(fd, 'pin');
			const user = await addStaffAccount({ estateId: a.estateId, actorUserId: a.user.id, phone: str(fd, 'phone'), name, role, pin: pin || undefined });
			if (role === 'guard') return { ok: `${name} added. Their PIN is ${pin}: tell them, and they can start a shift on any gate phone after its next sync.`, guardPin: { name, pin } };
			// Managers and security officers sign in to the app: hand over a link now.
			const m = (await listMembers(a.estateId)).find((x) => x.userId === user.id);
			const link = m ? await createSignInLink(a.estateId, a.user.id, m.id) : null;
			return { ok: 'Added. Send them their sign-in link.', link: link && { name: link.name, phone: link.phone, message: link.message } };
		}, Object.fromEntries(fd));
	},
	link: async (event: RequestEvent) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			const id = str(fd, 'membershipId');
			const target = (await listMembers(a.estateId)).find((x) => x.id === id);
			if (!target) throw new AppError('Not found', 404);
			if (target.role === 'estate_admin' && a.membership.role !== 'estate_admin') throw new AppError('Only the estate manager can make sign-in links for managers', 403);
			const link = await createSignInLink(a.estateId, a.user.id, id);
			return {
				ok: `Sign-in link for ${link.name || 'them'} is ready. It works once, for 3 days.`,
				link: { name: link.name, phone: link.phone, message: link.message, membershipId: id }
			};
		});
	},
	pin: async (event: RequestEvent) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			await resetGuardPin(a.estateId, a.user.id, str(fd, 'membershipId'), str(fd, 'pin'));
			return { ok: `PIN changed to ${str(fd, 'pin')}. It works on the gate phone after its next sync.` };
		});
	},
	remove: async (event: RequestEvent) => {
		const a = requireAdmin(event);
		const fd = await event.request.formData();
		return attempt(async () => {
			const id = str(fd, 'membershipId');
			const m = (await listMembers(a.estateId)).find((x) => x.id === id);
			if (!m) throw new AppError('Not found', 404);
			if (m.userId === a.user.id) throw new AppError("You can't remove yourself");
			if (m.role === 'estate_admin' && a.membership.role !== 'estate_admin') throw new AppError('Only the estate manager can remove a manager', 403);
			await deactivateMember(a.estateId, a.user.id, id);
			return { ok: `${m.name || 'Member'} removed. Their passes were cancelled.` };
		});
	}
};
