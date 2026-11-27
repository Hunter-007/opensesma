<script lang="ts">
	import { formatDateTime, relativeTime } from '$lib/shared/format';
	import PushPrompt from '$lib/components/PushPrompt.svelte';
	let { data } = $props();
	const tz = $derived(data.estate.timeZone);
	const steps = $derived([
		{ done: data.setup.units > 0, label: 'Add your houses', href: '/admin/units', hint: 'Import your resident list from a spreadsheet, or add houses one by one.' },
		{ done: data.setup.guards > 0, label: 'Add your guards', href: '/admin/devices', hint: 'Name, phone and a PIN. Guards use the gate phone, not their own.' },
		{ done: data.setup.devices > 0, label: 'Set up a gate phone', href: '/admin/devices', hint: 'Scan the setup QR code with the phone at the gate. It takes a minute.' },
		data.smsLogin
			? { done: data.setup.residents > 0, label: 'Get residents on board', href: '/admin/settings#join', hint: 'Share the join link in the estate WhatsApp group.' }
			: {
					done: data.setup.residents > 0,
					label: 'Send residents their invites',
					href: '/admin/units',
					hint: data.setup.invitesOpen
						? `${data.setup.invitesOpen} invite${data.setup.invitesOpen === 1 ? '' : 's'} ready. Send them on WhatsApp from Residents, one tap each.`
						: 'Each resident gets an invite link on WhatsApp. Opening it signs them in.'
				}
	]);
	const setupDone = $derived(steps.every((s) => s.done));
</script>

<svelte:head><title>Home · OpenSesma admin</title></svelte:head>

<div class="stack">
	<h1>{data.estate.name}</h1>

	{#if data.hasDemo && !setupDone}
		<details class="card stack" open={data.welcome}>
			<summary><strong>Try it first with the test house</strong></summary>
			<ol class="steps">
				<li><strong>Be a resident:</strong> in <a href="/admin/units">Residents</a>, find 1 Demo Street and tap <em>Sign-in link</em> next to Ada Test. Send it to a second phone (or open it in a private browser window), tap <em>Sign in</em>, then make a pass.</li>
				<li><strong>Be the guard:</strong> in <a href="/admin/devices">Guards &amp; gates</a>, tap <em>Set up a phone</em> and scan the QR code with another phone. Tap Test Guard, type the PIN you chose at setup, then type the visitor's 8-digit code.</li>
				<li><strong>Watch:</strong> the entry shows up in the <a href="/admin/log">Gate log</a>.</li>
			</ol>
			<p class="small muted">The test house and Test Guard don't count towards the steps below. Remove them from Residents and Guards &amp; gates when you're done.</p>
		</details>
	{/if}

	{#if !setupDone}
		<section class="card stack">
			<h2>{data.welcome ? 'Your estate is ready. Four steps to go live:' : 'Finish setting up'}</h2>
			<ol class="steps">
				{#each steps as s}
					<li class:done={s.done}>
						<a href={s.href}><strong>{s.label}</strong></a>
						{#if s.done}<span class="chip allow">Done</span>{/if}
						<div class="small muted">{s.hint}</div>
					</li>
				{/each}
			</ol>
		</section>
	{/if}

	<PushPrompt vapidKey={data.vapidKey} />

	<section class="tiles">
		<a class="tile" href="/admin/log"><span class="n">{data.entriesToday}</span><span class="l">entries today</span></a>
		<a class="tile" href="/admin/log?view=inside"><span class="n">{data.insideCount}</span><span class="l">visitors inside now</span></a>
		<a class="tile" class:alert-tile={data.overridesWeek > 0} href="/admin/log?method=override"><span class="n">{data.overridesWeek}</span><span class="l">overrides this week</span></a>
		<a class="tile" class:alert-tile={data.conflictsWeek > 0} href="/admin/log?flagged=1"><span class="n">{data.conflictsWeek}</span><span class="l">entries needing review</span></a>
		<a class="tile" class:alert-tile={data.pendingMembers > 0} href="/admin/units"><span class="n">{data.pendingMembers}</span><span class="l">join requests waiting</span></a>
		<a class="tile" href="/admin/units?dues=owing"><span class="n">{data.owing}</span><span class="l">houses owing dues</span></a>
	</section>

	<section class="stack">
		<h2>Gate phones</h2>
		{#if !data.devices.length}
			<p class="muted">No gate phones yet. <a href="/admin/devices">Set one up</a>.</p>
		{:else}
			<ul class="list">
				{#each data.devices as d (d.id)}
					<li class="spread">
						<span><strong>{d.gateName}</strong> <span class="small muted">· {d.name}</span></span>
						{#if !d.enrolled}<span class="chip wait">Not set up</span>
						{:else if d.online}<span class="chip allow">Online</span>
						{:else}<span class="chip deny">Last seen {d.lastSyncAt ? relativeTime(d.lastSyncAt) : 'never'}</span>{/if}
					</li>
				{/each}
			</ul>
			<p class="small muted">An offline gate phone still checks passes. It sends its log when the connection returns.</p>
		{/if}
	</section>

	{#if data.recentOverrides.length}
		<section class="stack">
			<h2>Recent overrides</h2>
			<ul class="list">
				{#each data.recentOverrides as o (o.id)}
					<li>
						<strong>{o.name || 'Unnamed'}</strong> — {o.reason}
						<div class="small muted">{o.guard || 'Unknown guard'} · {o.gate} · {formatDateTime(o.at, tz)}</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

<style>
	.steps {
		margin: 0;
		padding-left: 1.25em;
		display: grid;
		gap: 10px;
	}
	.steps li.done a {
		color: var(--muted);
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
		gap: 10px;
	}
	.tile {
		display: grid;
		gap: 2px;
		padding: 14px 16px;
		border: 1px solid var(--line);
		border-radius: var(--r);
		background: var(--card);
		color: inherit;
		text-decoration: none;
	}
	.tile .n {
		font-size: 2rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		line-height: 1.1;
	}
	.tile .l {
		color: var(--muted);
		font-size: 0.875rem;
	}
	.tile.alert-tile .n {
		color: var(--deny);
	}
</style>
