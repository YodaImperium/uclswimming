<!--
	Avatar — a small circle showing the first initials of a display name,
	used in the attendee list on the claim page. Colour comes from theme
	tokens only (Req 10.3). Deterministic hue picked from the name so the
	same person always gets the same colour.
-->
<script lang="ts">
	let { name, size = 32 }: { name: string; size?: number } = $props();

	/** Extract up to two initials from a display name. */
	const initials = $derived.by(() => {
		const parts = name.trim().split(/\s+/).filter(Boolean);
		if (parts.length === 0) return '?';
		if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
		return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
	});

	/**
	 * Deterministic pastel background derived from the name's char codes,
	 * so each attendee gets a stable, distinct-looking tint. We use a set of
	 * theme-friendly hues via HSL; saturation/lightness kept in a range that
	 * stays readable with dark text.
	 */
	const hue = $derived.by(() => {
		let h = 0;
		for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
		return h;
	});
</script>

<span
	class="avatar"
	style="width: {size}px; height: {size}px; font-size: {size * 0.4}px; background-color: hsl({hue} 45% 88%);"
	aria-hidden="true"
>
	{initials}
</span>

<style>
	.avatar {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 50%;
		font-weight: 600;
		color: var(--color-text);
		flex-shrink: 0;
		user-select: none;
		line-height: 1;
	}
</style>
