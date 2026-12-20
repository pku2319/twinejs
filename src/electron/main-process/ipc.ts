import {app, dialog, ipcMain} from 'electron';
import type {WebContents} from 'electron';
import debounce from 'lodash/debounce';
import type {DebouncedFunc} from 'lodash';
import {i18n} from './locales';
import {saveJsonFile} from './json-file';
import {askStoryConflict} from './story-conflict';
import {backupStoryVersions} from './story-directory';
import {
	deleteStory,
	loadStories,
	renameStory,
	saveStoryHtml,
	storyFileIsUnreadable,
	storyFilePath
} from './story-file';
import {queueStoryFileTask, storyFileTasksFinished} from './story-file-queue';
import {setTrackedHash} from './track-file-changes';
import {
	checkStoryDirectory,
	forgetReportedChange,
	stopWatchingStoryDirectory,
	watchStoryDirectory
} from './watch-story-directory';
import {loadStoryFormats} from './story-formats';
import {loadPrefs} from './prefs';
import {openHtmlWithScratchFile} from './scratch-file';
import {Story} from '../../store/stories/stories.types';
import {StoryConflictQuestion, StoryFileSync} from '../shared';
import {storyFileName} from '../shared/story-filename';

/**
 * A request to save a story.
 */
interface StorySave {
	/**
	 * The story's generation when this was requested. It increases each time
	 * changes in the story's file are merged into it.
	 */
	generation: number;
	html: string;
	sender: WebContents;
	story: Story;
}

/**
 * Sends an event to the renderer process, unless its window has closed.
 */
function send(sender: WebContents, channel: string, ...args: unknown[]) {
	if (!sender.isDestroyed?.()) {
		sender.send(channel, ...args);
	}
}

export function initIpc() {
	// We want to debounce story saves so we aren't constantly writing to disk.
	// However, we need to have individual debounced functions per story so that
	// saves on multiple stories in one interval aren't lost. So we maintain a set
	// of debounced functions keyed by story ID.
	//
	// These still take an argument because the individual invocations will see a
	// different story object each time.

	const storySavers: Record<
		string,
		DebouncedFunc<(save: StorySave) => Promise<void>>
	> = {};

	// Saves which weren't written because the file was changed outside of Twine,
	// and that change hasn't been merged yet. These are keyed by story ID. Once
	// the change is merged, the renderer process requests a new save.

	const unmergedSaves: Record<string, StorySave> = {};

	// The lowest generation of each story that can still be saved. Saves below
	// this were requested before a change in the story's file was merged, and would
	// undo it. These are keyed by story ID, too.

	const minimumGenerations: Record<string, number> = {};

	let quitState: 'running' | 'saving' | 'finished' = 'running';

	/**
	 * Saves a story. This should only be called by a queued task.
	 */
	async function runSave(save: StorySave) {
		const {generation, html, sender, story} = save;

		if (generation < (minimumGenerations[story.id] ?? 0)) {
			console.log(
				`Skipping out-of-date save of ${storyFileName(story)} (generation ${generation})`
			);
			return;
		}

		try {
			const result = await saveStoryHtml(story, html, {
				quitting: quitState !== 'running'
			});

			delete unmergedSaves[story.id];

			if (result.status === 'saved') {
				send(sender, 'story-html-saved', story, {
					fileName: result.fileName,
					generation,
					hash: result.hash,
					html
				});
			} else if (result.status === 'changed') {
				unmergedSaves[story.id] = save;
				send(sender, 'story-file-changed', result.change);
			}
		} catch (error) {
			dialog.showErrorBox(
				i18n.t('electron.errors.storySave'),
				(error as Error).message
			);
			throw error;
		}
	}

	ipcMain.on('delete-story', async (event, story) => {
		try {
			// If a save is still pending, it would bring the file back.

			storySavers[story.id]?.cancel();
			await queueStoryFileTask(() => deleteStory(story));
			delete unmergedSaves[story.id];
			send(event.sender, 'story-deleted', story);
		} catch (error) {
			dialog.showErrorBox(
				i18n.t('electron.errors.storyDelete'),
				(error as Error).message
			);
			throw error;
		}
	});

	// These use handle() so that they can return data to the renderer process.

	ipcMain.handle('ask-story-conflict', (event, question: StoryConflictQuestion) =>
		askStoryConflict(event.sender, question)
	);

	ipcMain.handle(
		'backup-story-conflict',
		async (event, fileName: string, twineHtml: string, fileHtml: string) => {
			try {
				await backupStoryVersions(fileName, {
					"file's version": fileHtml,
					"Twine's version": twineHtml
				});
			} catch (error) {
				dialog.showErrorBox(
					i18n.t('electron.errors.storyConflictBackup'),
					(error as Error).message
				);
				throw error;
			}
		}
	);

	ipcMain.handle('load-prefs', async () => {
		try {
			return await loadPrefs();
		} catch (error) {
			console.warn(`Could not load prefs, returning empty object: ${error}`);
			return {};
		}
	});

	ipcMain.handle('load-stories', () => queueStoryFileTask(loadStories));

	ipcMain.handle('load-story-formats', async () => {
		try {
			return await loadStoryFormats();
		} catch (error) {
			console.warn(
				`Could not load story formats, returning empty array: ${error}`
			);
			return [];
		}
	});

	ipcMain.on(
		'open-html-with-scratch-file',
		(event, data: string, filename: string) => {
			openHtmlWithScratchFile(data, filename);
		}
	);

	// This doesn't use handle() because state reducers in the renderer process
	// can't be be asynchronous--we have to send a signal back.

	ipcMain.on('rename-story', async (event, oldStory, newStory) => {
		try {
			await queueStoryFileTask(() => renameStory(oldStory, newStory));
			send(event.sender, 'story-renamed', oldStory, newStory);
		} catch (error) {
			dialog.showErrorBox(
				i18n.t('electron.errors.storyRename'),
				(error as Error).message
			);
			throw error;
		}
	});

	ipcMain.on('save-json', async (event, filename: string, data: any) => {
		try {
			await saveJsonFile(filename, data);
		} catch (error) {
			dialog.showErrorBox(
				i18n.t('electron.errors.jsonSave'),
				(error as Error).message
			);
			throw error;
		}
	});

	ipcMain.on(
		'save-story-html',
		async (event, story: Story, storyHtml: string, generation = 0) => {
			try {
				if (typeof storyHtml !== 'string') {
					throw new Error('Asked to save non-string as story HTML');
				}

				if (storyHtml.trim() === '') {
					throw new Error('Asked to save empty string as story HTML');
				}

				if (!storySavers[story.id]) {
					storySavers[story.id] = debounce(
						(save: StorySave) => queueStoryFileTask(() => runSave(save)),
						1000,
						{leading: true, trailing: true}
					);
				}

				storySavers[story.id]({
					generation,
					html: storyHtml,
					sender: event.sender,
					story
				});
			} catch (error) {
				dialog.showErrorBox(
					i18n.t('electron.errors.storySave'),
					(error as Error).message
				);
				throw error;
			}
		}
	);

	ipcMain.on('story-file-synced', async (event, sync: StoryFileSync) => {
		const {fileName, generation, hash, storyId} = sync;

		await queueStoryFileTask(() => {
			const path = storyFilePath(fileName);

			minimumGenerations[storyId] = generation;
			delete unmergedSaves[storyId];
			setTrackedHash(path, hash);
			forgetReportedChange(path);
		});

		// The file might have been changed again since the renderer process was told
		// about it.

		await checkStoryDirectory();
	});

	ipcMain.on(
		'story-file-unreadable',
		async (event, fileName: string, hash: string) => {
			await queueStoryFileTask(async () => {
				storyFileIsUnreadable(fileName, hash);

				// If there was a save waiting on this file to be merged, try it again so
				// that the user is asked what to do.

				for (const save of Object.values(unmergedSaves)) {
					if (storyFileName(save.story) === fileName) {
						await runSave(save);
					}
				}
			});
		}
	);

	ipcMain.on('watch-story-files', event => {
		watchStoryDirectory(change =>
			send(event.sender, 'story-file-changed', change)
		);
	});

	// Electron doesn't wait for asynchronous work in this event, so if there is
	// any to do, we stop it from quitting and then quit again when done.

	app.on('will-quit', async event => {
		if (quitState === 'finished') {
			return;
		}

		event?.preventDefault();

		if (quitState === 'saving') {
			return;
		}

		quitState = 'saving';
		stopWatchingStoryDirectory();

		// If saving one story fails, we still need to save the others.

		const logError = (error: unknown) =>
			console.error(`Error while flushing story saves: ${error}`);

		// Flush all pending story saves. Order is important here: an unmerged save may
		// be replaced by a newer one that's pending.

		for (const storyId of Object.keys(storySavers)) {
			console.log(`Flushing pending story saves for story ID ${storyId}`);
			await storySavers[storyId].flush()?.catch(logError);
		}

		await storyFileTasksFinished();

		// It's too late to merge any changes. Saving will leave the files alone and
		// place these in backups.

		for (const save of Object.values(unmergedSaves)) {
			await queueStoryFileTask(() => runSave(save)).catch(logError);
		}

		console.log('Finished flushing story saves');
		quitState = 'finished';

		// If there was nothing to wait for, Electron hasn't finished handling this
		// event yet, and ignores requests to quit until it has.

		setTimeout(() => app.quit(), 0);
	});
}
