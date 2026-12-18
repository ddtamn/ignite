<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';

	onMount(() => {
		void goto('/operator', { replaceState: true });
	});
</script>

<svelte:head>
	<title>Ignite | Every launch begins with a gesture.</title>
</svelte:head>

<main class="flex min-h-screen items-center justify-center bg-neutral-950 text-neutral-100">
	<p class="text-sm">Membuka Operator Dashboard…</p>
</main>
