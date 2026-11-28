<!--
	SectionTitle — a consistent section heading with the brand colour as its
	accent underline (theme tokens only, Req 10.3).
-->
<script lang="ts">
	let { id, children }: { id?: string; children: import('svelte').Snippet } = $props();
</script>

<h2
	{id}
	class="border-b-2 border-brand pb-1.5 text-lg font-bold tracking-[-0.01em] text-ink"
>
	{@render children()}
</h2>
