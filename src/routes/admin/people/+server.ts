import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// People was split: residents are under Residents, guards and managers under Guards & gates.
export const GET: RequestHandler = () => redirect(308, '/admin/units');
