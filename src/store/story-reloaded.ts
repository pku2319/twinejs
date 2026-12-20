// Notifies other parts of the app when a story has been replaced with one merged
// from its file. This isn't something that can be seen by looking at state.

const listeners: Set<(storyId: string) => void> = new Set();

/**
 * Calls a function when a story is reloaded. This returns a function to stop.
 */
export function onStoryReloaded(listener: (storyId: string) => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function storyWasReloaded(storyId: string) {
	[...listeners].forEach(listener => listener(storyId));
}
