import { getContext, setContext } from 'svelte';
import type { OperatorRuntime } from './runtime.svelte';

const KEY = Symbol('weblwk-operator-runtime');

export function setOperatorRuntime(runtime: OperatorRuntime): void {
	setContext(KEY, runtime);
}

export function getOperatorRuntime(): OperatorRuntime {
	const runtime = getContext<OperatorRuntime | undefined>(KEY);
	if (!runtime) throw new Error('OperatorRuntime context is not available.');
	return runtime;
}
