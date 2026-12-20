// Passage editors wait for a pause in typing before updating the story. This
// keeps track of how to make them do it immediately.

const flushes: Set<() => void> = new Set();

/**
 * Registers a function that updates the story with any text that's been typed
 * but not applied yet. This returns a function to unregister it.
 */
export function registerPendingTextFlush(flush: () => void) {
	flushes.add(flush);
	return () => {
		flushes.delete(flush);
	};
}

/**
 * Updates stories with all text that's been typed but not applied yet.
 */
export function flushPendingText() {
	// Flushing can cause editors to render and register a different function, which
	// this shouldn't call as well.

	[...flushes].forEach(flush => flush());
}
