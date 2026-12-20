import {unstable_batchedUpdates} from 'react-dom';
import {
	storyFileName,
	StoryFileChange,
	TwineElectronWindow
} from '../../../../electron/shared';
import {flushPendingText} from '../../../pending-text';
import {StoriesAction, StoriesState, Story} from '../../../stories';
import {StoryFormatsState} from '../../../story-formats';
import {storyWasReloaded} from '../../../story-reloaded';
import {
	mergeStoryFile,
	ParsedStoryFile,
	parseStoryFile
} from './merge-story-file';
import {StoryConflictSide} from './merge-story';
import {saveStory, storyFileHtml} from './save-story';
import {
	deleteStoryBaseline,
	nextStoryGeneration,
	setStoryBaseline,
	storyBaseline,
	storyGeneration,
	storyIdForFile
} from './story-baselines';

/**
 * How to work with the store. These always use current state, because a change
 * can take a while to handle if the user is asked a question.
 */
export interface StorySyncStore {
	dispatch(action: StoriesAction): void;
	formats(): StoryFormatsState;
	repairStories(): void;
	stories(): StoriesState;
}

interface PendingChange {
	change: StoryFileChange;
	/**
	 * Set if this change should be ignored because the file no longer contains it.
	 */
	obsolete?: boolean;
	/**
	 * Story parsed from the change, and the hash of the contents it came from. We
	 * hold onto this because parsing generates different IDs each time.
	 */
	parsed?: {file?: ParsedStoryFile; hash: string};
	/**
	 * ID of the story this is for. This is undefined if the file is a new one.
	 */
	storyId?: string;
}

/**
 * Merges story files into the store as they're changed outside of Twine. Returns
 * a function to stop.
 */
export function syncStoryFiles(
	twineElectron: NonNullable<TwineElectronWindow['twineElectron']>,
	store: StorySyncStore
) {
	let current: PendingChange | undefined;
	let pending: PendingChange[] = [];
	let running = false;

	function currentStory(storyId: string) {
		return store.stories().find(({id}) => id === storyId);
	}

	/**
	 * Drops any changes that haven't been handled yet that match a condition.
	 */
	function dropChanges(condition: (change: PendingChange) => boolean) {
		pending = pending.filter(change => !condition(change));

		if (current && condition(current)) {
			current.obsolete = true;
		}
	}

	function parse(entry: PendingChange) {
		const {hash, html, mtime} = entry.change;

		if (entry.parsed?.hash !== hash) {
			entry.parsed = {file: parseStoryFile(html, mtime), hash};
		}

		return entry.parsed.file;
	}

	/**
	 * Puts a story read from a file into the store, and records that they match.
	 * This must be synchronous so that nothing else can change in the middle of it.
	 */
	function applyStory(
		{fileName, hash, html}: StoryFileChange,
		story: Story,
		passageIds: string[],
		changed: boolean
	) {
		const generation = nextStoryGeneration(story.id);

		setStoryBaseline(story.id, {fileName, hash, html, passageIds});
		twineElectron.storyFileSynced({
			fileName,
			generation,
			hash,
			storyId: story.id
		});

		if (changed) {
			unstable_batchedUpdates(() => {
				store.dispatch({type: 'reloadStory', story});
				store.repairStories();
				storyWasReloaded(story.id);
			});
		}
	}

	function addStory(change: StoryFileChange, {story}: ParsedStoryFile) {
		// Twine names files after their stories. If a second story had the same name,
		// saving it would overwrite the first one's file.

		const names = [change.fileName, storyFileName(story)].map(name =>
			name.toLowerCase()
		);

		if (
			store
				.stories()
				.some(other => names.includes(storyFileName(other).toLowerCase()))
		) {
			console.warn(
				`Ignoring new file ${change.fileName} because there is already a story named ${story.name}`
			);
			return;
		}

		applyStory(
			change,
			story,
			story.passages.map(({id}) => id),
			true
		);
		console.log(`Added ${story.name} from new file ${change.fileName}`);
	}

	async function handleChange(entry: PendingChange) {
		const answers: Map<string, StoryConflictSide> = new Map();
		let answerForAll: StoryConflictSide | undefined;
		let backedUp: {hash: string; story: Story} | undefined;

		// Each time we wait for something, either the story or the file could have
		// changed in the meantime. So after waiting, we start over. Answers are kept
		// so that the same question isn't asked twice.

		while (!entry.obsolete) {
			flushPendingText();

			const {change, storyId} = entry;
			const file = parse(entry);

			if (!file) {
				console.warn(`Could not read a story from ${change.fileName}`);
				twineElectron.storyFileUnreadable(change.fileName, change.hash);
				return;
			}

			if (!storyId) {
				addStory(change, file);
				return;
			}

			const baseline = storyBaseline(storyId);
			const story = currentStory(storyId);

			if (!baseline || !story || baseline.hash === change.hash) {
				// Either the story was just deleted, or we've handled this already.
				return;
			}

			const result = mergeStoryFile(
				baseline,
				story,
				file,
				({key}) => answers.get(key) ?? answerForAll
			);
			const question = result.conflicts.find(
				({key}) => !answerForAll && !answers.has(key)
			);

			if (question) {
				const {applyToAll, side} = await twineElectron.askStoryConflict({
					fileName: change.fileName,
					name: question.name,
					type: question.type
				});

				console.log(`Conflict (${question.type} ${question.name}): using ${side}`);
				answers.set(question.key, side);

				if (applyToAll) {
					answerForAll = side;
				}

				continue;
			}

			if (
				result.conflicts.length > 0 &&
				(backedUp?.story !== story || backedUp.hash !== change.hash)
			) {
				await twineElectron.backupStoryConflict(
					change.fileName,
					await storyFileHtml(story, store.formats()),
					change.html
				);
				backedUp = {hash: change.hash, story};
				continue;
			}

			applyStory(
				change,
				result.story,
				result.passageIds,
				result.differsFromTwine
			);

			if (result.differsFromFile) {
				saveStory(currentStory(storyId)!, store.formats());
			}

			console.log(
				`Merged ${change.fileName}: ${result.passageIds.length} passages in file, ` +
					`${result.story.passages.length} after merging, ` +
					`${result.conflicts.length} conflicts, ` +
					`${result.differsFromTwine ? 'updated' : 'no changes to'} story, ` +
					`${result.differsFromFile ? 'saving' : 'no need to save'} file`
			);
			return;
		}
	}

	async function handlePendingChanges() {
		if (running) {
			return;
		}

		running = true;

		while ((current = pending.shift())) {
			try {
				await handleChange(current);
			} catch (error) {
				// The main process will tell us about the change again the next time that
				// the story is saved.

				console.error(
					`Could not merge changes in ${current.change.fileName}: ${error}`
				);
			}
		}

		running = false;
	}

	const unsubscribes = [
		twineElectron.onStoryFileChanged(change => {
			const isSameFile = (other: PendingChange) =>
				other.change.fileName === change.fileName;

			if (current && !current.obsolete && isSameFile(current)) {
				// The user's being asked about this file. Once they've answered, we'll use
				// the newer version.

				current.change = change;
			}

			pending = pending.filter(other => !isSameFile(other));
			pending.push({change, storyId: storyIdForFile(change.fileName)});
			handlePendingChanges();
		}),
		twineElectron.onStoryHtmlSaved((story, file) => {
			const {fileName, generation, hash, html} = file;

			// Ignore this if we've merged the file again since requesting the save. The
			// main process will let us know it's different from what we merged.

			if (generation < storyGeneration(story.id)) {
				return;
			}

			setStoryBaseline(story.id, {
				fileName,
				hash,
				html,
				passageIds: story.passages.map(({id}) => id)
			});

			// The main process won't save a story if its file has changes we haven't
			// merged. So if we have any, the file must have been changed back since.

			dropChanges(({storyId}) => storyId === story.id);
		}),
		twineElectron.onStoryRenamed((oldStory, newStory) => {
			const baseline = storyBaseline(newStory.id);
			const fileName = storyFileName(newStory);

			if (baseline) {
				setStoryBaseline(newStory.id, {...baseline, fileName});
			}

			for (const entry of current ? [current, ...pending] : pending) {
				if (entry.storyId === newStory.id) {
					entry.change = {...entry.change, fileName};
				}
			}
		}),
		twineElectron.onStoryDeleted(({id}) => {
			deleteStoryBaseline(id);
			dropChanges(({storyId}) => storyId === id);
		})
	];

	// Now that we're ready for them, ask to be told about changes.

	twineElectron.watchStoryFiles();

	return () => {
		unsubscribes.forEach(unsubscribe => unsubscribe());
		dropChanges(() => true);
	};
}
