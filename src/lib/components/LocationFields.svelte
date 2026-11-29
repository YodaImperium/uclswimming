<!--
	LocationFields — the four location inputs (name, address, latitude,
	longitude) used by the admin swim forms, plus a "use a saved location"
	select that prefills the inputs from locations already in the DB. The select
	is NOT a form field (it has no name) — it only fills the named inputs, which
	are what actually submit (locationName / locationAddress / locationLat /
	locationLng).

	Values initialize from the `values` prop (the swim's current location, or
	retained values after a failed submit); parents re-mount this via
	{#key form} so a new form result re-initializes the fields. Theme tokens
	only (Req 10.3).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import FormField from './FormField.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';

	/** Structural type of a saved location (avoids importing server code here). */
	export interface LocationOption {
		locationId: string;
		name: string;
		address: string;
		lat: number;
		lng: number;
	}

	let {
		idPrefix,
		locations = [],
		values = undefined,
		errors = {}
	}: {
		/** Prefix for the field ids, e.g. "add-swim-loc". */
		idPrefix: string;
		/** Saved locations offered by the picker. */
		locations?: LocationOption[];
		/** Initial field values (string form), e.g. from a failed submit. */
		values?: { name?: string; address?: string; lat?: string; lng?: string };
		/** Per-field errors keyed "location.name" / "location.address" / "location.lat" / "location.lng". */
		errors?: Record<string, string>;
	} = $props();

	// Initial values only — parents re-mount via {#key form} on a new form result.
	let name = $state(untrack(() => values?.name ?? ''));
	let address = $state(untrack(() => values?.address ?? ''));
	let lat = $state(untrack(() => values?.lat ?? ''));
	let lng = $state(untrack(() => values?.lng ?? ''));
	let pickedLocationId = $state('');

	// Picking a saved location prefills the inputs (picker only — never submits).
	$effect(() => {
		const id = pickedLocationId;
		if (!id) return;
		const loc = locations.find((l) => l.locationId === id);
		if (!loc) return;
		name = loc.name;
		address = loc.address;
		lat = String(loc.lat);
		lng = String(loc.lng);
	});
</script>

<div class="location-fields">
	{#if locations.length > 0}
		<FormField id="{idPrefix}-pick" label="Use a saved location">
			<NativeSelect
				id="{idPrefix}-pick"
				bind:value={pickedLocationId}
				class="min-h-11 w-full text-sm"
			>
				<NativeSelectOption value="">— New / custom location —</NativeSelectOption>
				{#each locations as loc (loc.locationId)}
					<NativeSelectOption value={loc.locationId}>{loc.name}</NativeSelectOption>
				{/each}
			</NativeSelect>
		</FormField>
	{/if}

	<FormField
		id="{idPrefix}-name"
		label="Location name"
		hint="Leave empty to leave the swim without a location."
		error={errors['location.name']}
	>
		<Input
			id="{idPrefix}-name"
			name="locationName"
			type="text"
			bind:value={name}
			maxlength={120}
			placeholder="UCL Pool"
			aria-invalid={errors['location.name'] ? 'true' : undefined}
			class="min-h-11 text-sm"
		/>
	</FormField>

	<FormField id="{idPrefix}-address" label="Address" error={errors['location.address']}>
		<Input
			id="{idPrefix}-address"
			name="locationAddress"
			type="text"
			bind:value={address}
			maxlength={200}
			placeholder="Gower Street, London WC1E 6BT"
			aria-invalid={errors['location.address'] ? 'true' : undefined}
			class="min-h-11 text-sm"
		/>
	</FormField>

	<div class="coord-row">
		<FormField id="{idPrefix}-lat" label="Latitude" error={errors['location.lat']}>
			<Input
				id="{idPrefix}-lat"
				name="locationLat"
				type="number"
				step="any"
				min="-90"
				max="90"
				bind:value={lat}
				placeholder="51.5246"
				aria-invalid={errors['location.lat'] ? 'true' : undefined}
				class="min-h-11 text-sm"
			/>
		</FormField>
		<FormField id="{idPrefix}-lng" label="Longitude" error={errors['location.lng']}>
			<Input
				id="{idPrefix}-lng"
				name="locationLng"
				type="number"
				step="any"
				min="-180"
				max="180"
				bind:value={lng}
				placeholder="-0.134"
				aria-invalid={errors['location.lng'] ? 'true' : undefined}
				class="min-h-11 text-sm"
			/>
		</FormField>
	</div>
</div>

<style>
	.location-fields {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}

	.coord-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.875rem;
	}
</style>
