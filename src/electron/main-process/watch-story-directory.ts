import {watch} from 'fs';
import type {FSWatcher} from 'fs';
import {readdir} from 'fs-extra';
import {join} from 'path';
import {StoryFileChange} from '../shared';
import {readStoryFile} from './read-story-file';
import {getStoryDirectoryPath} from './story-directory';
import {queueStoryFileTask} from './story-file-queue';
import {trackedHash} from './track-file-changes';

/**
 * How long to wait after the story directory changes before looking at what
 * changed, in milliseconds. One save often causes several file system events.
 */
const checkDelay = 300;

/**
 * How many times in a row to recheck files that look only partly written. After
 * this, they're looked at again when the directory next changes.
 */
const maxRechecks = 20;

let checkTimeout: ReturnType<typeof setTimeout> | undefined;
let onChange: ((change: StoryFileChange) => void) | undefined;
let rechecks = 0;
let watcher: FSWatcher | undefined;

// Hashes of the last change reported for each file, so that a change isn't
// reported again while it's being handled.

const reportedHashes: Record<string, string> = {};

/**
 * Compares all story files with what Twine last knew of them, and reports any
 * that have been changed by something else. This should only be called by a
 * queued task.
 */
async function checkStoryFiles() {
	const storyPath = getStoryDirectoryPath();
	let anyIncomplete = false;

	// Files starting with a period are usually temporary ones created by other
	// programs while saving.

	const files = (await readdir(storyPath)).filter(
		name => /\.html$/i.test(name) && name[0] !== '.'
	);

	for (const name of files) {
		const path = join(storyPath, name);

		try {
			const result = await readStoryFile(path);

			if (result.status === 'incomplete') {
				anyIncomplete = true;
			} else if (result.status === 'complete') {
				const {hash} = result.change;

				if (hash === trackedHash(path)) {
					delete reportedHashes[path];
				} else if (hash !== reportedHashes[path]) {
					console.log(`${path} was changed outside of Twine`);
					reportedHashes[path] = hash;
					onChange?.(result.change);
				}
			}
		} catch (error) {
			console.warn(`Could not check ${path} for changes: ${error}`);
		}
	}

	if (!anyIncomplete) {
		rechecks = 0;
	} else if (rechecks < maxRechecks) {
		rechecks++;
		scheduleCheck();
	}
}

function scheduleCheck() {
	// If there's a check scheduled already, leave it. If we postponed it instead,
	// a file that's constantly changing would never be noticed.

	if (checkTimeout !== undefined) {
		return;
	}

	checkTimeout = setTimeout(() => {
		checkTimeout = undefined;
		checkStoryDirectory();
	}, checkDelay);
}

/**
 * Checks for external changes to story files now, instead of waiting for the
 * file system to report one.
 */
export async function checkStoryDirectory() {
	try {
		await queueStoryFileTask(checkStoryFiles);
	} catch (error) {
		console.warn(`Could not check story library for changes: ${error}`);
	}
}

/**
 * Forget that a change to a file was reported, so that it will be again if the
 * file still has it.
 */
export function forgetReportedChange(path: string) {
	delete reportedHashes[path];
}

/**
 * Stops watching the story directory.
 */
export function stopWatchingStoryDirectory() {
	watcher?.close();
	watcher = undefined;
	onChange = undefined;

	if (checkTimeout !== undefined) {
		clearTimeout(checkTimeout);
		checkTimeout = undefined;
	}

	for (const path of Object.keys(reportedHashes)) {
		delete reportedHashes[path];
	}
}

/**
 * Begins reporting changes made to story files outside of Twine. Changes that
 * were made before this was called, but after stories were loaded, are reported
 * too. If this is called more than once, only the most recent callback is used.
 */
export function watchStoryDirectory(
	callback: (change: StoryFileChange) => void
) {
	stopWatchingStoryDirectory();
	onChange = callback;

	try {
		const storyPath = getStoryDirectoryPath();

		// We don't use what the event says has changed. It isn't reliable on all
		// platforms.

		watcher = watch(storyPath, () => {
			rechecks = 0;
			scheduleCheck();
		});
		watcher.on('error', error =>
			console.warn(`Error while watching story library: ${error}`)
		);
		console.log(`Watching ${storyPath} for changes`);
	} catch (error) {
		// Changes will still be noticed when saving a story.

		console.warn(`Could not watch story library for changes: ${error}`);
	}

	return checkStoryDirectory();
}
