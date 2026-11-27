<script lang="ts" module>
	// Chrome fires this once, early. Catch it at import so the card can offer
	// a one-tap install whenever it mounts.
	type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
	let deferred: InstallEvent | null = null;
	const listeners = new Set<() => void>();
	if (typeof window !== 'undefined') {
		addEventListener('beforeinstallprompt', (e) => {
			e.preventDefault();
			deferred = e as InstallEvent;
			listeners.forEach((l) => l());
		});
		addEventListener('appinstalled', () => {
			deferred = null;
			listeners.forEach((l) => l());
		});
	}
</script>

<script lang="ts">
	/**
	 * "Add to Home screen" card. On Android Chrome it installs in one tap; on
	 * iPhone it explains the Share menu. Hidden once installed or dismissed.
	 */
	import { onMount } from 'svelte';
	let { text, storageKey = 'opensesma:install-dismissed', dismissible = true }: { text: string; storageKey?: string; dismissible?: boolean } = $props();

	let show = $state(false);
	let canPrompt = $state(false);
	let ios = $state(false);

	onMount(() => {
		const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
		let dismissed = false;
		try {
			dismissed = localStorage.getItem(storageKey) === '1';
		} catch {
			/* storage blocked */
		}
		ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
		const update = () => {
			canPrompt = !!deferred;
			show = !standalone && !dismissed && (canPrompt || ios);
		};
		update();
		listeners.add(update);
		return () => listeners.delete(update);
	});

	async function install() {
		if (!deferred) return;
		await deferred.prompt();
		await deferred.userChoice.catch(() => null);
		deferred = null;
		show = false;
	}

	function dismiss() {
		show = false;
		try {
			localStorage.setItem(storageKey, '1');
		} catch {
			/* fine */
		}
	}
</script>

{#if show}
	<div class="install card">
		<p><strong>Add to your home screen</strong><br /><span class="small muted">{text}</span></p>
		{#if canPrompt}
			<div class="row">
				<button class="btn primary sm" onclick={install}>Add to Home screen</button>
				{#if dismissible}<button class="btn ghost sm" onclick={dismiss}>Not now</button>{/if}
			</div>
		{:else if ios}
			<p class="small">In Safari, tap the Share button <span aria-hidden="true">⬆︎</span>, then <strong>Add to Home Screen</strong>.</p>
			{#if dismissible}<button class="btn ghost sm" onclick={dismiss}>Got it</button>{/if}
		{/if}
	</div>
{/if}

<style>
	.install {
		display: grid;
		gap: 8px;
	}
	.install p {
		margin: 0;
	}
</style>
