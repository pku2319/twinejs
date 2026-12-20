import isEqual from 'lodash/isEqual';
import {StoryConflictType} from '../../../../electron/shared';
import {unusedName} from '../../../../util/unused-name';
import {Passage, Story, TagColors} from '../../../stories';

export type StoryConflictSide = 'file' | 'twine';

export interface StoryConflict {
	/**
	 * Uniquely identifies what the conflict is about and the values on both sides.
	 * If the same conflict is found in a later merge, it will have the same key.
	 */
	key: string;
	/**
	 * Name of the passage or tag this is about, if it's about one.
	 */
	name?: string;
	type: StoryConflictType;
}

export interface MergeStoryResult {
	/**
	 * Things changed on both sides in different ways. If `resolve` didn't say which
	 * side to use, Twine's is.
	 */
	conflicts: StoryConflict[];
	/**
	 * Does the merged story have anything that should be saved to the file?
	 */
	differsFromFile: boolean;
	/**
	 * Does the merged story have anything that Twine didn't already?
	 */
	differsFromTwine: boolean;
	story: Story;
}

/**
 * Properties of a passage we ask about if both sides have changed them.
 */
const passageContentProps = ['name', 'tags', 'text'] as const;

/**
 * Properties of a passage related to its place in the story map. If both sides
 * have changed one of these groups, we always use Twine's.
 */
const passageLayoutProps = [
	['left', 'top'],
	['height', 'width']
] as const;

/**
 * Do two passages differ in something that we'd ask about?
 */
export function contentChanged(a: Passage, b: Passage) {
	return passageContentProps.some(prop => !isEqual(a[prop], b[prop]));
}

/**
 * Returns the ID of the passage a story starts at, or an empty string if it
 * doesn't have one. A story can refer to a passage that's been deleted.
 */
function validStartPassage(story: Story) {
	return story.passages.some(({id}) => id === story.startPassage)
		? story.startPassage
		: '';
}

/**
 * Do two stories have the same content, as far as what's saved to a file is
 * concerned? Passages are compared by ID. Their order doesn't matter.
 */
function storiesMatch(a: Story, b: Story) {
	const comparable = (story: Story) => ({
		name: story.name,
		passages: new Map(
			story.passages.map(
				({height, id, left, name, tags, text, top, width}) => [
					id,
					{height, left, name, tags, text, top, width}
				]
			)
		),
		script: story.script,
		startPassage: validStartPassage(story),
		storyFormat: story.storyFormat,
		storyFormatVersion: story.storyFormatVersion,
		stylesheet: story.stylesheet,
		tagColors: story.tagColors,
		tags: story.tags,
		zoom: story.zoom
	});

	return isEqual(comparable(a), comparable(b));
}

/**
 * Merges changes made to a story file outside of Twine with ones made in Twine.
 * All of the stories passed must use the same ID for the same passage.
 *
 * @param base - The story when Twine and the file last matched
 * @param twine - The story as it is in Twine now
 * @param file - The story as it is in the file now
 * @param resolve - Decides which side of a conflict to use
 */
export function mergeStory(
	base: Story,
	twine: Story,
	file: Story,
	resolve: (conflict: StoryConflict) => StoryConflictSide | undefined = () =>
		undefined
): MergeStoryResult {
	const conflicts: StoryConflict[] = [];

	function resolveConflict(
		type: StoryConflictType,
		id: string,
		values: unknown[],
		name?: string
	) {
		const conflict = {key: JSON.stringify([type, id, ...values]), name, type};

		conflicts.push(conflict);
		return resolve(conflict) ?? 'twine';
	}

	/**
	 * Merges a value that belongs to the entire story.
	 */
	function mergeValue<T>(
		type: StoryConflictType,
		baseValue: T,
		twineValue: T,
		fileValue: T,
		name?: string
	): T {
		if (isEqual(twineValue, fileValue) || isEqual(fileValue, baseValue)) {
			return twineValue;
		}

		if (isEqual(twineValue, baseValue)) {
			return fileValue;
		}

		return resolveConflict(
			type,
			name ?? '',
			[twineValue ?? null, fileValue ?? null],
			name
		) === 'file'
			? fileValue
			: twineValue;
	}

	// IDs of passages whose name was set by the file. If there turn out to be two
	// passages with the same name, these are the ones to change.

	const namedByFile: Set<string> = new Set();

	function mergePassage(
		basePassage: Passage,
		twinePassage: Passage,
		filePassage: Passage
	): Passage {
		const changes: Partial<Passage> = {};
		const conflictingProps: (typeof passageContentProps)[number][] = [];

		for (const prop of passageContentProps) {
			if (
				isEqual(twinePassage[prop], filePassage[prop]) ||
				isEqual(filePassage[prop], basePassage[prop])
			) {
				continue;
			}

			if (isEqual(twinePassage[prop], basePassage[prop])) {
				Object.assign(changes, {[prop]: filePassage[prop]});
			} else {
				conflictingProps.push(prop);
			}
		}

		if (
			conflictingProps.length > 0 &&
			resolveConflict(
				'passage',
				twinePassage.id,
				conflictingProps.map(prop => [
					prop,
					twinePassage[prop],
					filePassage[prop]
				]),
				twinePassage.name
			) === 'file'
		) {
			for (const prop of conflictingProps) {
				Object.assign(changes, {[prop]: filePassage[prop]});
			}
		}

		for (const [x, y] of passageLayoutProps) {
			if (twinePassage[x] === basePassage[x] && twinePassage[y] === basePassage[y]) {
				changes[x] = filePassage[x];
				changes[y] = filePassage[y];
			}
		}

		if ('name' in changes) {
			namedByFile.add(twinePassage.id);
		}

		return {...twinePassage, ...changes};
	}

	const basePassages = new Map(base.passages.map(p => [p.id, p]));
	const filePassages = new Map(file.passages.map(p => [p.id, p]));
	const twinePassages = new Map(twine.passages.map(p => [p.id, p]));

	let passages: Passage[] = [];

	// Passages in Twine, including ones that aren't in the file.

	for (const twinePassage of twine.passages) {
		const basePassage = basePassages.get(twinePassage.id);
		const filePassage = filePassages.get(twinePassage.id);

		if (basePassage && filePassage) {
			passages.push(mergePassage(basePassage, twinePassage, filePassage));
		} else if (!basePassage) {
			// It was added in Twine.

			passages.push(twinePassage);
		} else if (
			contentChanged(basePassage, twinePassage) &&
			resolveConflict(
				'passageDeletedInFile',
				twinePassage.id,
				[twinePassage.name, twinePassage.tags, twinePassage.text],
				twinePassage.name
			) === 'twine'
		) {
			passages.push(twinePassage);
		}
	}

	// Passages that are only in the file.

	for (const filePassage of file.passages) {
		if (twinePassages.has(filePassage.id)) {
			continue;
		}

		const basePassage = basePassages.get(filePassage.id);

		if (!basePassage) {
			// It was added to the file.

			namedByFile.add(filePassage.id);
			passages.push({...filePassage, story: twine.id});
		} else if (
			contentChanged(basePassage, filePassage) &&
			resolveConflict(
				'passageDeletedInTwine',
				filePassage.id,
				[filePassage.name, filePassage.tags, filePassage.text],
				filePassage.name
			) === 'file'
		) {
			namedByFile.add(filePassage.id);
			passages.push({...filePassage, story: twine.id});
		}
	}

	// Make sure that names the file has set are unique. Others are left alone, even
	// if they weren't unique to begin with.

	const usedNames = passages
		.filter(({id}) => !namedByFile.has(id))
		.map(({name}) => name);

	passages = passages.map(passage => {
		if (!namedByFile.has(passage.id)) {
			return passage;
		}

		const name = unusedName(passage.name, usedNames);

		usedNames.push(name);

		if (name === passage.name) {
			return passage;
		}

		console.log(
			`${passage.name} was renamed to ${name} because another passage has that name, ID ${passage.id}`
		);
		return {...passage, name};
	});

	// Tag colors are merged one at a time, so that setting the color of two
	// different tags isn't a conflict.

	const tagColors: TagColors = {};

	for (const tag of new Set([
		...Object.keys(twine.tagColors),
		...Object.keys(file.tagColors)
	])) {
		const color = mergeValue<string | undefined>(
			'tagColor',
			base.tagColors[tag],
			twine.tagColors[tag],
			file.tagColors[tag],
			tag
		);

		if (color) {
			tagColors[tag] = color as TagColors[string];
		}
	}

	const formatOf = ({storyFormat, storyFormatVersion}: Story) => ({
		storyFormat,
		storyFormatVersion
	});

	const story: Story = {
		...twine,
		passages,
		script: mergeValue('script', base.script, twine.script, file.script),
		startPassage: mergeValue(
			'startPassage',
			validStartPassage(base),
			validStartPassage(twine),
			validStartPassage(file)
		),
		...mergeValue(
			'storyFormat',
			formatOf(base),
			formatOf(twine),
			formatOf(file)
		),
		stylesheet: mergeValue(
			'stylesheet',
			base.stylesheet,
			twine.stylesheet,
			file.stylesheet
		),
		tagColors,
		tags: mergeValue('tags', base.tags, twine.tags, file.tags),
		zoom: isEqual(twine.zoom, base.zoom) ? file.zoom : twine.zoom
	};

	// One side might have deleted the passage that the other starts the story at.

	if (!validStartPassage(story)) {
		story.startPassage =
			[twine.startPassage, file.startPassage].find(startId =>
				passages.some(({id}) => id === startId)
			) ?? '';
	}

	if (file.name !== base.name) {
		// Twine names files after their stories, so using this name would leave the
		// story in a file that doesn't match.

		console.warn(
			`Ignoring change of story name to ${file.name} in its file, keeping ${twine.name}`
		);
	}

	const differsFromTwine = !storiesMatch(story, twine);

	if (
		differsFromTwine &&
		file.lastUpdate.getTime() > twine.lastUpdate.getTime()
	) {
		story.lastUpdate = file.lastUpdate;
	}

	return {
		conflicts,
		differsFromFile: !storiesMatch(story, file),
		differsFromTwine,
		story
	};
}
