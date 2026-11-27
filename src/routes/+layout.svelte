<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	let { children } = $props();
	// The gate phone installs as its own app that opens straight to the console.
	const manifest = $derived(page.url.pathname.startsWith('/gate') ? '/gate.webmanifest' : '/manifest.webmanifest');

	onMount(() => {
		if ('serviceWorker' in navigator && !import.meta.env.DEV) {
			navigator.serviceWorker.register('/service-worker.js', { type: 'module' }).catch(() => {});
		}
	});
</script>

<svelte:head><link rel="manifest" href={manifest} /></svelte:head>

{@render children()}
