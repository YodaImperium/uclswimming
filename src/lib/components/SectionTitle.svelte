<!--
	SectionTitle — a consistent section heading with a small accent underline.
	Theme tokens only (Req 10.3).
-->
<script lang="ts">
	let { id, children }: { id?: string; children: import('svelte').Snippet } = $props();
</script>

<h2 {id} class="section-title">{@render children()}</h2>

<style>
	.section-title {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--color-ink);
		padding-bottom: 0.375rem;
		border-bottom: 2px solid var(--color-mistral-primary);
	}
</style>
