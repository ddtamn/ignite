<script lang="ts">
	let {
		label,
		value,
		min,
		max,
		step,
		suffix = '',
		testid,
		onchange
	}: {
		label: string;
		value: number;
		min: number;
		max: number;
		step: number;
		suffix?: string;
		testid?: string;
		onchange: (value: number) => void;
	} = $props();

	const display = $derived(
		Number.isInteger(step) ? `${Math.round(value)}${suffix}` : `${value.toFixed(step < 0.01 ? 3 : 2)}${suffix}`
	);
</script>

<label class="block text-sm text-neutral-700">
	<span class="flex items-baseline justify-between gap-2">
		<span class="font-medium">{label}</span>
		<span class="tabular text-xs text-neutral-500">{display}</span>
	</span>
	<input
		type="range"
		class="mt-1 w-full accent-neutral-900"
		{min}
		{max}
		{step}
		{value}
		data-testid={testid}
		oninput={(event) => onchange(Number((event.currentTarget as HTMLInputElement).value))}
	/>
</label>
