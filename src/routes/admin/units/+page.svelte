<script lang="ts">
	import { enhance } from '$app/forms';
	import { onMount } from 'svelte';
	import ShareButtons from '$lib/components/ShareButtons.svelte';
	import { formatPhone } from '$lib/shared/phone';
	import { relativeTime } from '$lib/shared/format';
	let { data, form } = $props();

	let mode = $state<'none' | 'add' | 'import'>('none');
	let inviting = $state<string | null>(null); // house id with the "invite resident" form open
	let sharing = $state<string | null>(null); // invite id with share buttons open
	// svelte-ignore state_referenced_locally
	let filter = $state<'all' | 'empty' | 'owing' | 'paid'>(data.dues === 'owing' ? 'owing' : data.dues === 'paid' ? 'paid' : 'all');
	let q = $state('');

	const f = $derived(form as Record<string, unknown> | null);
	const invite = $derived(f?.invite as { id: string; name: string; phone: string; message: string } | undefined);
	const link = $derived(f?.link as { name: string; phone: string; message: string } | null | undefined);
	const preview = $derived(f?.preview as { csv: string; valid: { line: number; street: string; number: string; name: string; phone: string | null }[]; validCount: number; errors: { line: number; message: string; raw: string }[] } | undefined);
	const sample = 'street,number,name,phone\nAdeyemi Street,14,Bello Musa,0803 111 2222\nAdeyemi Street,15,,\nOkafor Close,2,Chidi Nwosu,08031112224';
	const sampleHref = `data:text/csv;charset=utf-8,${encodeURIComponent(sample)}`;

	// Invites the manager has already tapped WhatsApp or Text for, on this device.
	// Only a convenience for working through the list: nothing depends on it.
	const SENT_KEY = 'opensesma:sent-invites';
	let sent = $state<string[]>([]);
	onMount(() => {
		try {
			sent = JSON.parse(localStorage.getItem(SENT_KEY) ?? '[]');
		} catch {
			sent = [];
		}
	});
	function markSent(id: string) {
		if (sent.includes(id)) return;
		sent = [...sent, id];
		try {
			localStorage.setItem(SENT_KEY, JSON.stringify(sent.slice(-2000)));
		} catch {
			/* storage blocked: the list just won't remember */
		}
	}

	const toSend = $derived(
		data.units.flatMap((u) => u.invites.filter((i) => !i.expired && i.message && !sent.includes(i.id)).map((i) => ({ ...i, house: u.label })))
	);
	// The run fixes its list when it starts, so "2 of 5" keeps counting as invites are sent.
	let batch = $state<string[]>([]);
	let skipped = $state<string[]>([]);
	let sending = $state(false);
	const queue = $derived(toSend.filter((i) => batch.includes(i.id) && !skipped.includes(i.id)));
	const current = $derived(queue[0]);
	const position = $derived(batch.length - queue.length + 1);
	function startSending() {
		batch = toSend.map((i) => i.id);
		skipped = [];
		sending = true;
	}

	const shown = $derived(
		data.units.filter((u) => {
			if (filter === 'empty' && (u.people.length || !u.active)) return false;
			if (filter === 'owing' && u.duesStatus !== 'owing') return false;
			if (filter === 'paid' && u.duesStatus !== 'paid') return false;
			const s = q.trim().toLowerCase();
			if (!s) return true;
			return [u.label, ...u.people.map((p) => `${p.name} ${p.phone}`), ...u.invites.map((i) => `${i.name} ${i.phone}`)].join(' ').toLowerCase().includes(s);
		})
	);
	const emptyCount = $derived(data.units.filter((u) => u.active && !u.people.length).length);
	const residentCount = $derived(data.units.reduce((n, u) => n + u.people.length, 0));

	const confirmRemove = (name: string) => (e: SubmitEvent) => {
		if (!confirm(`Remove ${name || 'this person'}? Their passes stop working.`)) e.preventDefault();
	};
</script>

<svelte:head><title>Residents · OpenSesma admin</title></svelte:head>

<div class="stack">
	<div class="spread">
		<div>
			<h1>Residents</h1>
			<p class="small muted">{data.total} house{data.total === 1 ? '' : 's'} · {residentCount} resident{residentCount === 1 ? '' : 's'} joined</p>
		</div>
		<div class="row">
			<button class="btn sm" onclick={() => (mode = mode === 'add' ? 'none' : 'add')}>Add a house</button>
			<button class="btn sm primary" onclick={() => (mode = mode === 'import' ? 'none' : 'import')}>Import list</button>
		</div>
	</div>

	{#if f?.ok}<p class="alert ok">{f.ok}</p>{/if}
	{#if invite}
		<section class="card stack" aria-label="Send invite">
			<p><strong>Send the invite to {invite.name || formatPhone(invite.phone)}</strong>{invite.name ? ` (${formatPhone(invite.phone)})` : ''}</p>
			<ShareButtons message={invite.message} phone={invite.phone} onsend={() => markSent(invite.id)} />
			<p class="small muted">Opening the link and tapping Join signs them in. It works once, for 14 days.</p>
		</section>
	{/if}
	{#if link}
		<section class="card stack" aria-label="Send sign-in link">
			<p><strong>Send {link.name ? `${link.name.split(' ')[0]}'s` : 'the'} sign-in link</strong> to {formatPhone(link.phone)}</p>
			<ShareButtons message={link.message} phone={link.phone} />
		</section>
	{/if}
	{#if f?.error}<p class="alert error" role="alert">{f.error}</p>{/if}

	{#if data.pending.length}
		<section class="card stack attention">
			<h2>Waiting for your approval ({data.pending.length})</h2>
			<ul class="list">
				{#each data.pending as m (m.id)}
					<li class="stack">
						<div class="spread">
							<span><strong>{m.name || formatPhone(m.phone)}</strong> wants to join <strong>{m.unitLabel}</strong> as {m.role === 'resident_primary' ? 'head of household' : 'a household member'}</span>
							<span class="small muted">{relativeTime(m.createdAt)}</span>
						</div>
						<p class="small">“{m.proofNote}” · {formatPhone(m.phone)}</p>
						<form method="POST" action="?/decide" use:enhance class="row">
							<input type="hidden" name="membershipId" value={m.id} />
							<button class="btn sm primary" name="decision" value="approve">Approve</button>
							<button class="btn sm danger" name="decision" value="reject">Decline</button>
						</form>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if (toSend.length || sending) && !data.smsInvites}
		<section class="card stack attention" aria-label="Invites to send">
			{#if !sending}
				<div class="spread">
					<div>
						<h2>{toSend.length} invite{toSend.length === 1 ? '' : 's'} to send</h2>
						<p class="small muted">Send each resident their invite on WhatsApp. It takes a few seconds each.</p>
					</div>
					<button class="btn primary" onclick={startSending}>Start sending</button>
				</div>
			{:else if current}
				<div class="spread">
					<h2>Invite {position} of {batch.length}</h2>
					<button class="btn sm ghost" onclick={() => (sending = false)}>Stop</button>
				</div>
				<p class="who"><strong>{current.name || 'Resident'}</strong> · {current.house}<br /><span class="muted">{formatPhone(current.phone)}</span></p>
				<ShareButtons message={current.message ?? ''} phone={current.phone} onsend={() => markSent(current.id)} />
				<div class="row">
					<button class="btn sm ghost" onclick={() => (skipped = [...skipped, current.id])}>Skip for now</button>
					<button class="btn sm ghost" onclick={() => markSent(current.id)}>Already sent</button>
				</div>
				<p class="small muted">Tap WhatsApp, send the message, then come back here: the next person comes up by itself.</p>
			{:else}
				<p>Done for now. {skipped.length ? `${skipped.length} skipped.` : ''}</p>
				<button class="btn sm" onclick={() => (sending = false)}>Close</button>
			{/if}
		</section>
	{/if}

	{#if mode === 'add'}
		<form method="POST" action="?/add" use:enhance class="card grid-form">
			<label class="field"><span>Street or block</span><input name="street" type="text" placeholder="Adeyemi Street" required /></label>
			<label class="field"><span>House number</span><input name="number" type="text" placeholder="14" required /></label>
			<label class="field"><span>Resident's name (optional)</span><input name="name" type="text" /></label>
			<label class="field"><span>Resident's phone (optional)</span><input name="phone" type="tel" inputmode="tel" /></label>
			<div class="row full"><button class="btn primary">Add house</button><span class="small muted">With a phone number, you get an invite to send on WhatsApp.</span></div>
		</form>
	{/if}

	{#if mode === 'import' || preview}
		{#if preview}
			<section class="card stack">
				<h2>Check before importing</h2>
				<p>{preview.validCount} houses ready{preview.errors.length ? `, ${preview.errors.length} rows need fixing (they'll be skipped)` : ''}.</p>
				{#if preview.errors.length}
					<ul class="errors small">
						{#each preview.errors as e}<li>Row {e.line}: {e.message} <span class="muted">({e.raw})</span></li>{/each}
					</ul>
				{/if}
				<div class="table-wrap">
					<table>
						<thead><tr><th>Row</th><th>House</th><th>Resident</th><th>Phone</th></tr></thead>
						<tbody>
							{#each preview.valid.slice(0, 20) as r}<tr><td>{r.line}</td><td>{r.number} {r.street}</td><td>{r.name}</td><td>{r.phone ?? ''}</td></tr>{/each}
						</tbody>
					</table>
				</div>
				{#if preview.validCount > 20}<p class="small muted">…and {preview.validCount - 20} more.</p>{/if}
				<form method="POST" action="?/import" use:enhance class="stack">
					<input type="hidden" name="csv" value={preview.csv} />
					{#if data.smsInvites}<label class="row"><input type="checkbox" name="sendInvites" checked /> Text each resident their invite link now</label>{/if}
					<div class="row"><button class="btn primary">Import {preview.validCount} houses</button><a class="btn ghost" href="/admin/units">Cancel</a></div>
				</form>
			</section>
		{:else}
			<form method="POST" action="?/preview" enctype="multipart/form-data" use:enhance class="card stack">
				<h2>Import houses from a spreadsheet</h2>
				<p class="small muted">
					In Excel or Google Sheets, make four columns: <strong>street, number, name, phone</strong> (name and phone can be empty), then save or download it as CSV.
					<a href={sampleHref} download="opensesma-houses.csv">Download a sample</a>.
				</p>
				<input type="file" name="file" accept=".csv,text/csv" />
				<details><summary class="small">Or paste the rows</summary><textarea name="csv" placeholder={sample}></textarea></details>
				<button class="btn primary">Check the list</button>
			</form>
		{/if}
	{/if}

	{#if data.units.length}
		<div class="tools">
			<input type="search" bind:value={q} placeholder="Search house, name or phone" class="search" aria-label="Search residents" />
			<div class="row chips">
				<button class="btn sm" class:primary={filter === 'all'} onclick={() => (filter = 'all')}>All</button>
				<button class="btn sm" class:primary={filter === 'empty'} onclick={() => (filter = 'empty')}>Not joined ({emptyCount})</button>
				<button class="btn sm" class:primary={filter === 'owing'} onclick={() => (filter = 'owing')}>Owing dues</button>
				<button class="btn sm" class:primary={filter === 'paid'} onclick={() => (filter = 'paid')}>Paid</button>
			</div>
		</div>
	{/if}

	{#if !data.units.length}
		<div class="card stack">
			<p><strong>No houses yet.</strong></p>
			<p class="muted">Import your resident list from a spreadsheet, or add houses one by one. Each resident with a phone number gets an invite you send on WhatsApp.</p>
			<div class="row"><button class="btn primary" onclick={() => (mode = 'import')}>Import list</button><button class="btn" onclick={() => (mode = 'add')}>Add a house</button></div>
		</div>
	{:else if !shown.length}
		<p class="muted">No houses match.</p>
	{:else}
		<ul class="houses">
			{#each shown as u (u.id)}
				<li class="house" class:inactive={!u.active}>
					<div class="head">
						<strong class="label">{u.label}</strong>
						{#if !u.active}<span class="chip">Inactive</span>{/if}
						<form method="POST" action="?/dues" use:enhance class="dues-form">
							<input type="hidden" name="unitId" value={u.id} />
							<select name="status" class="dues dues-{u.duesStatus}" aria-label="Dues for {u.label}" onchange={(e) => e.currentTarget.form?.requestSubmit()}>
								<option value="unknown" selected={u.duesStatus === 'unknown'}>Dues: not set</option>
								<option value="paid" selected={u.duesStatus === 'paid'}>Dues: paid</option>
								<option value="owing" selected={u.duesStatus === 'owing'}>Dues: owing</option>
							</select>
						</form>
					</div>

					<ul class="people">
						{#each u.people as p (p.id)}
							<li>
								<span><strong>{p.name || formatPhone(p.phone)}</strong> <span class="small muted">{p.primary ? 'Head' : 'Member'} · {formatPhone(p.phone)}</span></span>
								<span class="row">
									<form method="POST" action="?/link" use:enhance><input type="hidden" name="membershipId" value={p.id} /><button class="btn sm">Sign-in link</button></form>
									<form method="POST" action="?/remove" use:enhance onsubmit={confirmRemove(p.name)}><input type="hidden" name="membershipId" value={p.id} /><button class="btn sm ghost danger">Remove</button></form>
								</span>
							</li>
						{/each}
						{#each u.invites as i (i.id)}
							<li>
								<span>
									<strong>{i.name || formatPhone(i.phone)}</strong>
									{#if i.name}<span class="small muted">{formatPhone(i.phone)}</span>{/if}
									{#if i.expired}<span class="chip deny">Invite expired</span>
									{:else if sent.includes(i.id)}<span class="chip wait">Invited, not joined yet</span>
									{:else}<span class="chip">Invite not sent</span>{/if}
								</span>
								<span class="row">
									{#if i.expired}
										<form method="POST" action="?/renew" use:enhance><input type="hidden" name="inviteId" value={i.id} /><button class="btn sm primary">New invite</button></form>
									{:else}
										<button class="btn sm" class:primary={!sent.includes(i.id)} onclick={() => (sharing = sharing === i.id ? null : i.id)}>{sent.includes(i.id) ? 'Send again' : 'Send invite'}</button>
									{/if}
								</span>
								{#if sharing === i.id && i.message}
									<div class="share-row"><ShareButtons message={i.message} phone={i.phone} compact onsend={() => markSent(i.id)} /></div>
								{/if}
							</li>
						{/each}
						{#if !u.people.length && !u.invites.length}
							<li class="muted small">Nobody yet</li>
						{/if}
					</ul>

					<div class="foot row">
						{#if inviting === u.id}
							<form method="POST" action="?/invite" use:enhance class="inv">
								<input type="hidden" name="unitId" value={u.id} />
								<input name="name" type="text" placeholder="Name" aria-label="Resident's name" />
								<input name="phone" type="tel" inputmode="tel" placeholder="Phone" aria-label="Resident's phone" required />
								<button class="btn sm primary">Create invite</button>
								<button type="button" class="btn sm ghost" onclick={() => (inviting = null)}>Cancel</button>
							</form>
						{:else}
							{#if u.active}<button class="btn sm ghost" onclick={() => (inviting = u.id)}>+ Invite someone</button>{/if}
							<form method="POST" action="?/toggle" use:enhance>
								<input type="hidden" name="unitId" value={u.id} />
								<input type="hidden" name="active" value={String(!u.active)} />
								<button class="btn sm ghost">{u.active ? 'Deactivate house' : 'Reactivate house'}</button>
							</form>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
		<p class="small muted">
			Dues status is used by your levy rule in Settings: currently <strong>{data.estate.settings.levyRule === 'off' ? 'off' : data.estate.settings.levyRule === 'warn' ? 'guards see a warning' : 'party and multi-day passes paused for owing houses'}</strong>.
		</p>
	{/if}
</div>

<style>
	.attention {
		border-color: var(--gate-2);
		box-shadow: inset 3px 0 0 var(--gate-2);
	}
	.attention h2 {
		margin: 0;
	}
	.who {
		margin: 0;
		font-size: 1.0625rem;
	}
	.grid-form {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: 12px;
	}
	.full {
		grid-column: 1 / -1;
	}
	.errors {
		color: var(--deny);
		margin: 0;
		padding-left: 1.2em;
	}
	.tools {
		display: grid;
		gap: 8px;
	}
	.search {
		max-width: 420px;
	}
	.houses {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 10px;
	}
	.house {
		border: 1px solid var(--line);
		border-radius: var(--r);
		background: var(--card);
		padding: 12px 14px;
		display: grid;
		gap: 8px;
	}
	.house.inactive {
		opacity: 0.6;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.label {
		font-size: 1.0625rem;
	}
	.dues-form {
		margin-left: auto;
	}
	.dues {
		min-height: 34px;
		padding: 2px 8px;
		width: auto;
		font-size: 0.875rem;
	}
	.dues-owing {
		color: var(--deny);
		font-weight: 600;
	}
	.dues-paid {
		color: var(--allow);
		font-weight: 600;
	}
	.people {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}
	.people > li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.share-row {
		flex-basis: 100%;
	}
	.foot {
		border-top: 1px dashed var(--line);
		padding-top: 6px;
	}
	.inv {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.inv input {
		min-height: 36px;
		width: 150px;
	}
</style>
