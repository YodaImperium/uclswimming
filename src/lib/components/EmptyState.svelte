<!--
	EmptyState — a quiet placeholder shown when a list has no items.
	Theme tokens only (Req 10.3).
-->
<script lang="ts">
	let { message }: { message: string } = $props();
</script>

<p class="empty-state">{message}</p>

<style>
	.empty-state {
		margin: 0;
		padding: 1.5rem 1.25rem;
		background-color: var(--color-surface);
		border: 1px dashed var(--color-header-border);
		border-radius: 0.75rem;
		color: var(--color-nav-text);
		font-size: 0.9375rem;
		text-align: center;
	}
</style>
