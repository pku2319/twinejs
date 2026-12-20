import {Passage} from '../../../stories';

/**
 * What we need to know about a passage to match it.
 */
export interface MatchablePassage extends Pick<Passage, 'id' | 'name'> {
	/**
	 * The passage's number in the file, if it has one.
	 */
	pid?: string;
}

/**
 * Returns the `pid` attribute of every passage in story HTML, in order. Importing
 * a story discards these.
 */
export function readPids(html: string): (string | undefined)[] {
	const story = new DOMParser()
		.parseFromString(html, 'text/html')
		.querySelector('tw-storydata');

	return Array.from(story?.querySelectorAll('tw-passagedata') ?? []).map(
		passage => passage.getAttribute('pid') ?? undefined
	);
}

/**
 * Finds which passages in a changed file are the same as ones in an earlier
 * version of it. Passages are matched by name first. If that leaves passages in
 * both versions, they're matched by `pid`, as they may have been renamed.
 *
 * Returns a map of IDs in the changed file to ones in the earlier version.
 * Passages that aren't in it are new.
 */
export function matchPassages(
	earlier: MatchablePassage[],
	changed: MatchablePassage[]
): Map<string, string> {
	const result: Map<string, string> = new Map();
	const unmatched = new Set(earlier);

	function match(
		passage: MatchablePassage,
		...tests: ((other: MatchablePassage) => boolean)[]
	) {
		for (const test of tests) {
			for (const other of unmatched) {
				if (test(other)) {
					unmatched.delete(other);
					result.set(passage.id, other.id);
					return other;
				}
			}
		}

		return undefined;
	}

	// Names should be unique, but if they're not, prefer one whose pid matches too.

	for (const passage of changed) {
		match(
			passage,
			other => other.name === passage.name && other.pid === passage.pid,
			other => other.name === passage.name
		);
	}

	for (const passage of changed) {
		if (result.has(passage.id) || !passage.pid) {
			continue;
		}

		const renamed = match(passage, other => other.pid === passage.pid);

		if (renamed) {
			console.log(
				`pid ${passage.pid}: ${renamed.name} → ${passage.name}, kept ID ${renamed.id}`
			);
		} else {
			console.log(
				`pid ${passage.pid}: ${passage.name} is new, ID ${passage.id}`
			);
		}
	}

	return result;
}
