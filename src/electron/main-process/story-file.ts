import {app, dialog, shell} from 'electron';
import {
	move,
	readdir,
	readFile,
	remove,
	rename,
	stat,
	writeFile
} from 'fs-extra';
import {basename, join} from 'path';
import {i18n} from './locales';
import {waitForStoryFile} from './read-story-file';
import {backupStoryVersions, getStoryDirectoryPath} from './story-directory';
import {Story} from '../../store/stories/stories.types';
import {StoryFile, StoryFileChange} from '../shared';
import {storyFileName} from '../shared/story-filename';
import {
	fileWasTouched,
	hashContents,
	stopTrackingFile,
	trackedFileWasRenamed,
	wasFileChangedExternally
} from './track-file-changes';

/**
 * What happened when saving a story:
 *
 * - `saved`: the story was written to its file.
 * - `changed`: nothing was written, because the file has been changed by
 *   something else. The change needs to be merged into the story first.
 * - `cancelled`: nothing was written, because the user chose to relaunch.
 * - `backedUp`: nothing was written to the file because it was changed, and the
 *   app is quitting so changes can't be merged. The story was saved to the
 *   backup folder instead.
 */
export type SaveStoryResult =
	| {status: 'saved'; fileName: string; hash: string}
	| {status: 'changed'; change: StoryFileChange}
	| {status: 'cancelled'}
	| {status: 'backedUp'};

// Hashes of files which can't be merged because they don't contain a story that
// can be read, keyed by path.

const unreadableHashes: Record<string, string> = {};

/**
 * Records that a story file can't be merged. Saving a story to it will ask the
 * user what to do instead.
 */
export function storyFileIsUnreadable(fileName: string, hash: string) {
	unreadableHashes[storyFilePath(fileName)] = hash;
}

/**
 * Returns the full path to a file in the story directory.
 */
export function storyFilePath(fileName: string) {
	return join(getStoryDirectoryPath(), basename(fileName));
}

/**
 * Returns a promise resolving to an array of HTML strings to load from the
 * story directory. Each string corresponds to an individual story.
 */
export async function loadStories() {
	const storyPath = getStoryDirectoryPath();
	const result: StoryFile[] = [];
	const files = await readdir(storyPath);

	await Promise.all(
		files
			.filter(f => /\.html$/i.test(f))
			.map(async f => {
				const filePath = join(storyPath, f);
				const stats = await stat(filePath);

				if (!stats.isDirectory()) {
					const htmlSource = await readFile(filePath, 'utf8');

					result.push({
						fileName: f,
						hash: hashContents(htmlSource),
						htmlSource,
						mtime: stats.mtime
					});
					return fileWasTouched(filePath, htmlSource);
				}
			})
	);

	return result;
}

/**
 * Asks the user whether to replace a file which was changed outside of Twine,
 * and whose changes can't be merged. Resolves to whether it should be.
 */
async function askToOverwrite(path: string) {
	const {response} = await dialog.showMessageBox({
		buttons: [
			i18n.t('electron.errors.storyFileChangedExternally.overwriteChoice'),
			i18n.t('electron.errors.storyFileChangedExternally.relaunchChoice')
		],
		detail: i18n.t('electron.errors.storyFileChangedExternally.detail'),
		message: i18n.t('electron.errors.storyFileChangedExternally.message', {
			fileName: basename(path)
		}),
		type: 'warning'
	});

	if (response === 1) {
		app.relaunch();
		app.quit();
		return false;
	}

	return true;
}

/**
 * Saves story HTML to the file system. This returns a promise that resolves
 * when complete. If the file was changed by something other than Twine, nothing
 * is written--see SaveStoryResult.
 */
export async function saveStoryHtml(
	story: Story,
	storyHtml: string,
	{quitting = false} = {}
): Promise<SaveStoryResult> {
	// We save to a temp file first, then overwrite the existing if that succeeds,
	// so that if any step fails, the original file is left intact.

	const fileName = storyFileName(story);
	const savedFilePath = storyFilePath(fileName);

	console.log(`Saving ${savedFilePath}`);

	try {
		const tempFilePath = join(app.getPath('temp'), `${story.id}.html`);

		// Check for changes as late as possible, so that there's little time for
		// one to happen between checking and overwriting the file.

		await writeFile(tempFilePath, storyHtml, 'utf8');

		if (await wasFileChangedExternally(savedFilePath)) {
			if (quitting) {
				console.warn(
					`${savedFilePath} was changed outside of Twine, saving to backups instead`
				);
				await remove(tempFilePath);
				await backupStoryVersions(fileName, {
					"Twine's version": storyHtml
				});
				return {status: 'backedUp'};
			}

			const file = await waitForStoryFile(savedFilePath);

			if (
				file.status === 'complete' &&
				file.change.hash !== unreadableHashes[savedFilePath]
			) {
				console.log(
					`${savedFilePath} was changed outside of Twine, not saving until it's merged`
				);
				await remove(tempFilePath);
				return {status: 'changed', change: file.change};
			}

			if (file.status !== 'missing' && !(await askToOverwrite(savedFilePath))) {
				await remove(tempFilePath);
				return {status: 'cancelled'};
			}
		}

		await move(tempFilePath, savedFilePath, {
			overwrite: true
		});
		await fileWasTouched(savedFilePath, storyHtml);
		delete unreadableHashes[savedFilePath];
		console.log(`Successfully saved ${savedFilePath}`);
		return {status: 'saved', fileName, hash: hashContents(storyHtml)};
	} catch (e) {
		console.error(`Error while saving ${savedFilePath}: ${e}`);
		throw e;
	}
}

/**
 * Deletes a story by moving it to the trash. This returns a promise that resolves
 * when finished.
 */
export async function deleteStory(story: Story) {
	try {
		const deletedFilePath = join(getStoryDirectoryPath(), storyFileName(story));

		console.log(`Trashing ${deletedFilePath}`);
		await shell.trashItem(deletedFilePath);
		stopTrackingFile(deletedFilePath);
		console.log(`Successfully trashed ${deletedFilePath}`);
	} catch (e) {
		console.warn(`Error while deleting story: ${e}`);
		throw e;
	}
}

/**
 * Renames a story in the file system. This returns a promise that resolves when
 * finished.
 */
export async function renameStory(oldStory: Story, newStory: Story) {
	try {
		const storyPath = getStoryDirectoryPath();
		const newStoryPath = join(storyPath, storyFileName(newStory));
		const oldStoryPath = join(storyPath, storyFileName(oldStory));

		console.log(`Renaming ${oldStoryPath} to ${newStoryPath}`);
		await rename(oldStoryPath, newStoryPath);
		trackedFileWasRenamed(oldStoryPath, newStoryPath);
		console.log(`Successfully renamed ${oldStoryPath} to ${newStoryPath}`);
	} catch (e) {
		console.warn(`Error while renaming story: ${e}`);
		throw e;
	}
}
