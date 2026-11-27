<script lang="ts">
	import { page } from '$app/state';
	const tabs = [
		{ href: '/admin/log', label: 'Log' },
		{ href: '/admin/reports', label: 'Reports' },
		{ href: '/admin/bans', label: 'Ban list' }
	];
</script>

<nav class="tabs" aria-label="Gate log sections">
	{#each tabs as t}
		<a href={t.href} aria-current={page.url.pathname.startsWith(t.href) ? 'page' : undefined}>{t.label}</a>
	{/each}
</nav>

<style>
	.tabs {
		display: flex;
		gap: 4px;
		border-bottom: 1px solid var(--line);
	}
	.tabs a {
		padding: 8px 12px;
		font-weight: 600;
		color: var(--muted);
		text-decoration: none;
		border-bottom: 3px solid transparent;
		margin-bottom: -1px;
	}
	.tabs a[aria-current='page'] {
		color: inherit;
		border-bottom-color: var(--gate-2);
	}
</style>
