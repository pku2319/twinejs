import {importStories} from '../../../../util/import';
import {Story} from '../../../stories';
import {matchPassages, readPids} from './match-passages';
import {
	contentChanged,
	mergeStory,
	MergeStoryResult,
	StoryConflict,
	StoryConflictSide
} from './merge-story';
import {StoryBaseline} from './story-baselines';

/**
 * A story that's been read from a file. Its passage IDs are newly generated ones
 * that have nothing to do with ones in state.
 */
export interface ParsedStoryFile {
	pids: (string | undefined)[];
	story: Story;
}

export interface MergeStoryFileResult extends MergeStoryResult {
	/**
	 * IDs of the passages in the file, in order.
	 */
	passageIds: string[];
}

/**
 * Reads the story in a file's HTML. This returns undefined if there isn't one.
 */
export function parseStoryFile(
	html: string,
	mtime?: Date
): ParsedStoryFile | undefined {
	const [story] = importStories(html, mtime);

	return story && {pids: readPids(html), story};
}

/**
 * Merges a changed story file with the story that's in Twine now, working out
 * which passages in the file correspond to ones in Twine.
 */
export function mergeStoryFile(
	baseline: StoryBaseline,
	twine: Story,
	file: ParsedStoryFile,
	resolve?: (conflict: StoryConflict) => StoryConflictSide | undefined
): MergeStoryFileResult {
	const base = parseStoryFile(baseline.html);

	if (!base) {
		throw new Error(`${baseline.fileName} did not contain a story previously`);
	}

	const basePassages = base.story.passages.map((passage, index) => ({
		...passage,
		id: baseline.passageIds[index] ?? passage.id
	}));
	const fileToBase = matchPassages(
		basePassages.map(({id, name}, index) => ({id, name, pid: base.pids[index]})),
		file.story.passages.map(({id, name}, index) => ({
			id,
			name,
			pid: file.pids[index]
		}))
	);

	// If exactly the same passage was added in Twine and to the file, treat them as
	// one passage.

	const baseIds = new Set(basePassages.map(({id}) => id));
	const addedInTwine = new Set(
		twine.passages.filter(({id}) => !baseIds.has(id))
	);
	const ids = new Map(fileToBase);

	for (const passage of file.story.passages) {
		if (!ids.has(passage.id)) {
			for (const other of addedInTwine) {
				if (!contentChanged(other, passage)) {
					addedInTwine.delete(other);
					ids.set(passage.id, other.id);
					break;
				}
			}
		}
	}

	const filePassages = file.story.passages.map(passage => ({
		...passage,
		id: ids.get(passage.id) ?? passage.id
	}));
	const startId = (story: Story, passages: Story['passages']) =>
		passages[story.passages.findIndex(({id}) => id === story.startPassage)]
			?.id ?? '';

	return {
		...mergeStory(
			{
				...base.story,
				passages: basePassages,
				startPassage: startId(base.story, basePassages)
			},
			twine,
			{
				...file.story,
				passages: filePassages,
				startPassage: startId(file.story, filePassages)
			},
			resolve
		),
		passageIds: filePassages.map(({id}) => id)
	};
}
