import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { requireAdmin } from '$lib/server/guards';
import { dashboard } from '$lib/server/admin';
import { getDb, schema } from '$lib/server/db';
import { listOpenInvites } from '$lib/server/estates';
import type { PageServerLoad } from './$types';

// The test house and guard made at setup (addDemoData) don't count towards going live.
const DEMO_STREET = 'Demo Street';
const DEMO_GUARD = 'Test Guard';

export const load: PageServerLoad = async (event) => {
	const a = requireAdmin(event);
	const d = await dashboard(a.estateId, a.estate.timeZone);
	const db = await getDb();
	const [[{ units }], [{ devices }], [{ guards }], [{ residents }], invites] = await Promise.all([
		db.select({ units: sql<number>`count(*)::int` }).from(schema.units).where(and(eq(schema.units.estateId, a.estateId), ne(schema.units.street, DEMO_STREET))),
		db
			.select({ devices: sql<number>`count(*)::int` })
			.from(schema.devices)
			.where(and(eq(schema.devices.estateId, a.estateId), isNotNull(schema.devices.enrolledAt), isNull(schema.devices.revokedAt))),
		db
			.select({ guards: sql<number>`count(*)::int` })
			.from(schema.memberships)
			.innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
			.where(and(eq(schema.memberships.estateId, a.estateId), eq(schema.memberships.role, 'guard'), eq(schema.memberships.status, 'active'), ne(schema.users.name, DEMO_GUARD))),
		db
			.select({ residents: sql<number>`count(*)::int` })
			.from(schema.memberships)
			.innerJoin(schema.units, eq(schema.units.id, schema.memberships.unitId))
			.where(
				and(
					eq(schema.memberships.estateId, a.estateId),
					sql`${schema.memberships.role} in ('resident_primary','resident_sub')`,
					eq(schema.memberships.status, 'active'),
					ne(schema.units.street, DEMO_STREET)
				)
			),
		listOpenInvites(a.estateId)
	]);
	const [demoUnit] = await db
		.select({ id: schema.units.id })
		.from(schema.units)
		.where(and(eq(schema.units.estateId, a.estateId), eq(schema.units.street, DEMO_STREET)))
		.limit(1);
	return {
		...d,
		recentOverrides: d.recentOverrides.map((e) => ({ id: e.id, name: e.visitorName, reason: e.reason, guard: e.guardName, gate: e.gateName, at: e.deviceTs.getTime() })),
		devices: d.devices.map((x) => ({ ...x, lastSyncAt: x.lastSyncAt?.getTime() ?? null })),
		setup: { units, devices, guards, residents, invitesOpen: invites.filter((i) => !i.expired).length },
		hasDemo: !!demoUnit,
		welcome: event.url.searchParams.has('welcome'),
		origin: event.url.origin
	};
};
