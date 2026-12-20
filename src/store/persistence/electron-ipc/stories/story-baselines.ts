// Keeps track of the last contents Twine and a story's file had in common, so
// that when the file is changed outside of Twine, we can tell which changes were
// made where.

export interface StoryBaseline {
	/**
	 * Name of the file, without its path.
	 */
	fileName: string;
	/**
	 * Hash of the file contents.
	 */
	hash: string;
	/**
	 * Contents of the file.
	 */
	html: string;
	/**
	 * IDs of passages, in the order they appear in the file. IDs aren't stored in
	 * the file itself, so this is how we know which passage is which, even if it's
	 * renamed.
	 */
	passageIds: string[];
}

const baselines: Map<string, StoryBaseline> = new Map();
const generations: Map<string, number> = new Map();

/**
 * Returns the baseline for a story, if it has one. It won't if it's been created
 * but not saved yet.
 */
export function storyBaseline(storyId: string) {
	return baselines.get(storyId);
}

/**
 * Returns the ID of the story saved in a file, if there is one.
 */
export function storyIdForFile(fileName: string) {
	for (const [storyId, baseline] of baselines) {
		if (baseline.fileName === fileName) {
			return storyId;
		}
	}

	return undefined;
}

export function setStoryBaseline(storyId: string, baseline: StoryBaseline) {
	baselines.set(storyId, baseline);
}

export function deleteStoryBaseline(storyId: string) {
	baselines.delete(storyId);
}

/**
 * Returns how many times changes from a story's file have been merged into it. A
 * save that was requested in an earlier generation than the current one is out
 * of date.
 */
export function storyGeneration(storyId: string) {
	return generations.get(storyId) ?? 0;
}

/**
 * Begins a new generation of a story. This returns the new one.
 */
export function nextStoryGeneration(storyId: string) {
	const generation = storyGeneration(storyId) + 1;

	generations.set(storyId, generation);
	return generation;
}
