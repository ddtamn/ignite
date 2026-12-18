<script lang="ts">
	import './layout.css';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<meta name="application-name" content="Ignite" />
	<meta name="author" content="weblwk" />
	<meta name="description" content="An open-source interactive launch system powered by real-time hand tracking. Turn ordinary screens into touchless ceremonial experiences." />
	<meta property="og:site_name" content="Ignite" />
	<meta property="og:title" content="Ignite | Every launch begins with a gesture." />
	<meta property="og:description" content="An open-source interactive launch system powered by real-time hand tracking." />
</svelte:head>

{@render children()}
