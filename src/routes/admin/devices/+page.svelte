<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatTime, relativeTime } from '$lib/shared/format';
	import { formatPhone } from '$lib/shared/phone';
	import { formatCode } from '$lib/shared/encoding';
	import { ROLE_LABEL } from '$lib/shared/types';
	import ShareButtons from '$lib/components/ShareButtons.svelte';
	let { data, form } = $props();
	const f = $derived(form as Record<string, unknown> | null);
	const v = $derived((f?.values ?? {}) as Record<string, string>);
	const link = $derived(f?.link as { name: string; phone: string; message: string } | null | undefined);

	let addingGuard = $state(false);
	let addingManager = $state(false);
	let pinFor = $state<string | null>(null);
	let shareFor = $state<string | null>(null);
	let renaming = $state<string | null>(null);

	const confirmRemove = (what: string) => (e: SubmitEvent) => {
		if (!confirm(what)) e.preventDefault();
	};
</script>

<svelte:head><title>Guards & gates · OpenSesma admin</title></svelte:head>

<div class="stack">
	<h1>Guards & gates</h1>

	{#if f?.ok}<p class="alert ok">{f.ok}</p>{/if}
	{#if link}
		<section class="card stack" aria-label="Send sign-in link">
			<p><strong>Send {link.name ? `${link.name.split(' ')[0]}'s` : 'the'} sign-in link</strong> to {formatPhone(link.phone)}</p>
			<ShareButtons message={link.message} phone={link.phone} />
		</section>
	{/if}
	{#if f?.error}<p class="alert error" role="alert">{f.error}</p>{/if}

	<!-- Guards -->
	<section class="card stack">
		<div class="spread">
			<div>
				<h2>Guards</h2>
				<p class="small muted">Guards don't need the app on their own phone. They tap their name on the gate phone and type their 6-digit PIN.</p>
			</div>
			{#if !addingGuard}<button class="btn sm primary" onclick={() => (addingGuard = true)}>Add a guard</button>{/if}
		</div>

		{#if addingGuard}
			<form method="POST" action="?/addStaff" use:enhance={() => async ({ update, result }) => { await update(); if (result.type === 'success') addingGuard = false; }} class="grid-form sub">
				<input type="hidden" name="role" value="guard" />
				<label class="field"><span>Name</span><input name="name" type="text" value={v.role === 'guard' ? (v.name ?? '') : ''} placeholder="Musa Ibrahim" required /></label>
				<label class="field"><span>Phone</span><input name="phone" type="tel" inputmode="tel" value={v.role === 'guard' ? (v.phone ?? '') : ''} placeholder="0803 123 4567" required /></label>
				<label class="field"><span>PIN</span><input name="pin" type="text" inputmode="numeric" pattern={"[0-9]{6}"} maxlength="6" value={v.pin ?? data.suggestedPin} required class="pin" />
					<small>We picked one for you. Tell the guard not to use it for anything else, like a bank card.</small></label>
				<div class="row full"><button class="btn primary">Add guard</button><button type="button" class="btn ghost" onclick={() => (addingGuard = false)}>Cancel</button></div>
			</form>
		{/if}

		{#if !data.guards.length}
			<p class="muted">No guards yet.</p>
		{:else}
			<ul class="list">
				{#each data.guards as g (g.id)}
					<li class="spread">
						<span><strong>{g.name}</strong> <span class="small muted">{formatPhone(g.phone)}{g.hasPin ? '' : ' · no PIN yet'}</span></span>
						<span class="row">
							{#if pinFor === g.id}
								<form method="POST" action="?/pin" use:enhance={() => async ({ update }) => { await update(); pinFor = null; }} class="row">
									<input type="hidden" name="membershipId" value={g.id} />
									<input name="pin" type="text" inputmode="numeric" pattern={"[0-9]{6}"} maxlength="6" value={data.suggestedPin} required class="pin" aria-label="New PIN for {g.name}" />
									<button class="btn sm primary">Save PIN</button>
									<button type="button" class="btn sm ghost" onclick={() => (pinFor = null)}>Cancel</button>
								</form>
							{:else}
								<button class="btn sm" onclick={() => (pinFor = g.id)}>New PIN</button>
								<form method="POST" action="?/remove" use:enhance onsubmit={confirmRemove(`Remove ${g.name}? They can no longer start a shift.`)}><input type="hidden" name="membershipId" value={g.id} /><button class="btn sm ghost danger">Remove</button></form>
							{/if}
						</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<!-- Gates and their phones -->
	{#each data.gates as g (g.id)}
		<section class="card stack">
			<div class="spread">
				{#if renaming === g.id}
					<form method="POST" action="?/renameGate" use:enhance={() => async ({ update }) => { await update(); renaming = null; }} class="row">
						<input type="hidden" name="gateId" value={g.id} />
						<input name="name" type="text" value={g.name} class="gname" aria-label="Gate name" />
						<button class="btn sm primary">Save</button>
					</form>
				{:else}
					<h2>{g.name} <button class="btn sm ghost" onclick={() => (renaming = g.id)}>Rename</button></h2>
				{/if}
			</div>

			{#each data.devices.filter((d) => d.gateId === g.id) as d (d.id)}
				<div class="device">
					{#if d.enrollCode}
						<div class="setup">
							<div class="qr" aria-label="QR code to set up the gate phone">{@html d.qr}</div>
							<div class="stack steps">
								<p><strong>Set up the gate phone</strong></p>
								<ol>
									<li>On the gate phone, open the camera and point it at this QR code, then open the link. Or tap <em>Send setup link</em> and open it on the gate phone.</li>
									<li>The console opens and sets itself up. When asked, tap <em>Add to Home screen</em>.</li>
								</ol>
								<p class="small muted">No camera or WhatsApp? Open <strong>{data.gateUrl}</strong> and type <span class="plate">{formatCode(d.enrollCode)}</span>. Works once, expires {relativeTime(d.enrollExpiresAt ?? 0)}.</p>
								{#if shareFor === d.id && d.setupMessage}
									<ShareButtons message={d.setupMessage} compact />
								{:else}
									<button class="btn sm primary" onclick={() => (shareFor = d.id)}>Send setup link</button>
								{/if}
							</div>
						</div>
					{:else if d.enrolled}
						<div>
							<strong>Gate phone</strong>
							<span class="chip" class:allow={!!d.lastSyncAt && Date.now() - d.lastSyncAt < 10 * 60_000}>
								{d.lastSyncAt ? `Last seen ${relativeTime(d.lastSyncAt)}` : 'Not seen yet'}
							</span>
							{#if d.onDuty}
								<div class="duty">On duty: <strong>{d.onDuty.guardName}</strong> since {formatTime(d.onDuty.startedAt, data.timeZone)}</div>
							{:else}
								<div class="small muted">No guard on duty</div>
							{/if}
						</div>
					{:else}
						<div class="small muted">The setup code expired. Make a new one.</div>
					{/if}
					<div class="row actions">
						{#if d.onDuty}
							<form method="POST" action="?/endShift" use:enhance><input type="hidden" name="shiftId" value={d.onDuty.id} /><button class="btn sm">End {d.onDuty.guardName.split(' ')[0]}'s shift</button></form>
						{/if}
						{#if !d.enrollCode}
							<form method="POST" action="?/reenroll" use:enhance onsubmit={d.enrolled ? confirmRemove('Set up a different phone for this gate? The current phone stops working.') : undefined}><input type="hidden" name="deviceId" value={d.id} /><button class="btn sm">{d.enrolled ? 'Replace phone' : 'New setup code'}</button></form>
						{/if}
						<form method="POST" action="?/revoke" use:enhance onsubmit={confirmRemove('Remove this gate phone? It stops working straight away.')}><input type="hidden" name="deviceId" value={d.id} /><button class="btn sm ghost danger">Remove</button></form>
					</div>
				</div>
			{:else}
				<form method="POST" action="?/create" use:enhance class="row">
					<input type="hidden" name="gateId" value={g.id} />
					<input type="hidden" name="name" value="{g.name} phone" />
					<button class="btn primary">Set up a phone for {g.name}</button>
					<span class="small muted">Any Android phone with Chrome.</span>
				</form>
			{/each}
		</section>
	{/each}

	<form method="POST" action="?/addGate" use:enhance class="row">
		<input name="name" type="text" placeholder="New gate name" class="gname" aria-label="New gate name" />
		<button class="btn sm">Add a gate</button>
	</form>
	<p class="small muted">Lost or stolen gate phone? Remove it here. It stops working straight away and wipes its data when it next connects. Then give every guard a new PIN. A guard can be on duty at only one gate at a time; if one is stuck on duty, end the shift here.</p>

	<!-- Managers -->
	<section class="card stack">
		<div class="spread">
			<div>
				<h2>Managers & security officers</h2>
				<p class="small muted">People who can use this dashboard.</p>
			</div>
			{#if data.canManageAdmins && !addingManager}<button class="btn sm" onclick={() => (addingManager = true)}>Add someone</button>{/if}
		</div>
		{#if addingManager}
			<form method="POST" action="?/addStaff" use:enhance={() => async ({ update, result }) => { await update(); if (result.type === 'success') addingManager = false; }} class="grid-form sub">
				<label class="field"><span>Role</span>
					<select name="role"><option value="security_officer">Security officer</option><option value="estate_admin">Estate manager</option></select></label>
				<label class="field"><span>Name</span><input name="name" type="text" required /></label>
				<label class="field"><span>Phone</span><input name="phone" type="tel" inputmode="tel" required /></label>
				<div class="row full"><button class="btn primary">Add</button><button type="button" class="btn ghost" onclick={() => (addingManager = false)}>Cancel</button></div>
			</form>
		{/if}
		<ul class="list">
			{#each data.managers as m (m.id)}
				<li class="spread">
					<span><strong>{m.name}</strong> <span class="small muted">{ROLE_LABEL[m.role]} · {formatPhone(m.phone)}</span></span>
					{#if m.userId !== data.me}
						<span class="row">
							<form method="POST" action="?/link" use:enhance><input type="hidden" name="membershipId" value={m.id} /><button class="btn sm">Sign-in link</button></form>
							<form method="POST" action="?/remove" use:enhance onsubmit={confirmRemove(`Remove ${m.name}?`)}><input type="hidden" name="membershipId" value={m.id} /><button class="btn sm ghost danger">Remove</button></form>
						</span>
					{:else}
						<span class="small muted">You</span>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
</div>

<style>
	h2 {
		margin: 0;
	}
	.sub {
		border-top: 1px solid var(--line);
		padding-top: 12px;
	}
	.grid-form {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: 12px;
	}
	.full {
		grid-column: 1 / -1;
	}
	.pin {
		max-width: 130px;
		font-family: var(--font-plate);
		letter-spacing: 0.15em;
	}
	.duty {
		margin-top: 4px;
		color: var(--allow, #1f8a4c);
	}
	.gname {
		max-width: 240px;
		min-height: 40px;
		font-weight: 700;
	}
	.device {
		display: grid;
		gap: 10px;
		padding: 12px 0 0;
		border-top: 1px solid var(--line);
	}
	.setup {
		display: flex;
		gap: 16px;
		flex-wrap: wrap;
		align-items: flex-start;
	}
	.qr {
		width: 180px;
		flex: none;
		border-radius: 8px;
		overflow: hidden;
		border: 1px solid var(--line);
	}
	.qr :global(svg) {
		display: block;
		width: 100%;
		height: auto;
	}
	.steps {
		flex: 1;
		min-width: 240px;
	}
	.steps p,
	.steps ol {
		margin: 0;
	}
	.steps ol {
		padding-left: 1.2em;
		display: grid;
		gap: 6px;
	}
	.plate {
		font-size: 1rem;
		padding: 0 6px;
	}
</style>
