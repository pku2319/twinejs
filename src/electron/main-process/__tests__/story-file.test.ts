import {app, dialog, shell} from 'electron';
import {move, readdir, readFile, rename, stat, writeFile} from 'fs-extra';
import {waitForStoryFile} from '../read-story-file';
import {backupStoryVersions} from '../story-directory';
import {
	deleteStory,
	loadStories,
	renameStory,
	saveStoryHtml,
	storyFileIsUnreadable
} from '../story-file';
import {
	fileWasTouched,
	hashContents,
	stopTrackingFile,
	trackedFileWasRenamed,
	wasFileChangedExternally
} from '../track-file-changes';
import {fakeStory} from '../../../test-util';
import {Story} from '../../../store/stories';
import {storyFileName} from '../../shared/story-filename';

jest.mock('../read-story-file');
jest.mock('../story-directory', () => ({
	backupStoryVersions: jest.fn(),
	getStoryDirectoryPath: () => 'mock-story-directory'
}));
jest.mock('../track-file-changes');

// See https://github.com/facebook/jest/issues/2157
// This won't work in every case, so not putting it in test-utils.

function resolveAllPromises() {
	return new Promise(resolve => process.nextTick(resolve));
}

describe('deleteStory', () => {
	const stopTrackingFileMock = stopTrackingFile as jest.Mock;
	const trashItemMock = shell.trashItem as jest.Mock;
	let story: Story;

	beforeEach(() => {
		jest.spyOn(console, 'log').mockReturnValue();
		jest.spyOn(console, 'warn').mockReturnValue();
		story = fakeStory();
	});

	it('moves the story to the trash', async () => {
		await deleteStory(story);
		expect(trashItemMock.mock.calls).toEqual([
			[`mock-story-directory/${storyFileName(story)}`]
		]);
	});

	it('stops tracking the file for changes', async () => {
		await deleteStory(story);
		expect(stopTrackingFileMock.mock.calls).toEqual([
			[`mock-story-directory/${storyFileName(story)}`]
		]);
	});

	it('rejects with an error if trashing the item fails', async () => {
		const mockError = new Error();

		trashItemMock.mockRejectedValue(mockError);
		await expect(deleteStory(story)).rejects.toBe(mockError);
	});

	it('does not resolve until all async file operations have completed', async () => {
		let resolveTrashItem = () => {};
		const done = jest.fn();

		trashItemMock.mockReturnValue(
			new Promise<void>(resolve => (resolveTrashItem = resolve))
		);

		deleteStory(story).then(done);
		await resolveAllPromises();
		expect(done).not.toHaveBeenCalled();
		resolveTrashItem();
		await resolveAllPromises();
		expect(done).toHaveBeenCalledTimes(1);
	});
});

describe('loadStories', () => {
	const fileWasTouchedMock = fileWasTouched as jest.Mock;
	const hashContentsMock = hashContents as jest.Mock;
	const readdirMock = readdir as jest.Mock;
	const readFileMock = readFile as jest.Mock;
	const statMock = stat as jest.Mock;

	beforeEach(() => {
		hashContentsMock.mockImplementation(contents => `hash of ${contents}`);
		readdirMock.mockResolvedValue(['test-story-1.html', 'test-story-2.html']);
		readFileMock.mockImplementation((name: string) => {
			switch (name) {
				case 'mock-story-directory/test-story-1.html':
					return Promise.resolve('mock story 1 contents');

				case 'mock-story-directory/test-story-2.html':
					return Promise.resolve('mock story 2 contents');

				default:
					throw new Error(`Asked to stat a non-mocked file: ${name}`);
			}
		});
		statMock.mockImplementation((name: string) => {
			switch (name) {
				case 'mock-story-directory/test-story-1.html':
					return Promise.resolve({
						isDirectory: () => false,
						mtime: new Date('1/1/1990')
					});

				case 'mock-story-directory/test-story-2.html':
					return Promise.resolve({
						isDirectory: () => false,
						mtime: new Date('1/1/2000')
					});

				default:
					throw new Error(`Asked to stat a non-mocked file: ${name}`);
			}
		});
	});

	it('resolves to an array of stories in the story library directory', async () => {
		const result = await loadStories();

		expect(result).toEqual([
			{
				fileName: 'test-story-1.html',
				hash: 'hash of mock story 1 contents',
				htmlSource: 'mock story 1 contents',
				mtime: expect.any(Date)
			},
			{
				fileName: 'test-story-2.html',
				hash: 'hash of mock story 2 contents',
				htmlSource: 'mock story 2 contents',
				mtime: expect.any(Date)
			}
		]);
		expect(result[0].mtime.getTime()).toBe(new Date('1/1/1990').getTime());
		expect(result[1].mtime.getTime()).toBe(new Date('1/1/2000').getTime());
	});

	it("ignores files that don't have a .html suffix", async () => {
		readdirMock.mockResolvedValue([
			'test-story-1.html',
			'test-story-2.html',
			'bad.txt'
		]);

		expect(await loadStories()).toEqual([
			{
				fileName: 'test-story-1.html',
				hash: 'hash of mock story 1 contents',
				htmlSource: 'mock story 1 contents',
				mtime: expect.any(Date)
			},
			{
				fileName: 'test-story-2.html',
				hash: 'hash of mock story 2 contents',
				htmlSource: 'mock story 2 contents',
				mtime: expect.any(Date)
			}
		]);
	});

	it('ignores directories', async () => {
		statMock.mockImplementation((name: string) => {
			switch (name) {
				case 'mock-story-directory/test-story-1.html':
					return Promise.resolve({
						isDirectory: () => false,
						mtime: new Date('1/1/1990')
					});

				case 'mock-story-directory/test-story-2.html':
					return Promise.resolve({
						isDirectory: () => true,
						mtime: new Date('1/1/2000')
					});

				default:
					throw new Error(`Asked to stat a non-mocked file: ${name}`);
			}
		});

		expect(await loadStories()).toEqual([
			{
				fileName: 'test-story-1.html',
				hash: 'hash of mock story 1 contents',
				htmlSource: 'mock story 1 contents',
				mtime: expect.any(Date)
			}
		]);
	});

	it('begins tracking all story files', async () => {
		await loadStories();
		expect(fileWasTouchedMock.mock.calls).toEqual([
			['mock-story-directory/test-story-1.html', 'mock story 1 contents'],
			['mock-story-directory/test-story-2.html', 'mock story 2 contents']
		]);
	});

	it("doesn't track non-story files", async () => {
		readdirMock.mockResolvedValue([
			'test-story-1.html',
			'test-story-2.html',
			'bad.txt'
		]);
		await loadStories();
		expect(fileWasTouchedMock.mock.calls).toEqual([
			['mock-story-directory/test-story-1.html', 'mock story 1 contents'],
			['mock-story-directory/test-story-2.html', 'mock story 2 contents']
		]);
	});

	it('rejects if loading any file fails', async () => {
		const mockError = new Error();

		readFileMock.mockImplementation((name: string) => {
			switch (name) {
				case 'mock-story-directory/test-story-1.html':
					return Promise.resolve('mock story 1 contents');

				case 'mock-story-directory/test-story-2.html':
					return Promise.reject(mockError);

				default:
					throw new Error(`Asked to stat a non-mocked file: ${name}`);
			}
		});

		await expect(loadStories()).rejects.toBe(mockError);
	});

	it('does not resolve until all async file operations have finished', async () => {
		let resolveReaddir = () => {};
		let resolveStat = () => {};
		let resolveFileWasTouched = () => {};
		const done = jest.fn();

		readdirMock.mockReturnValue(
			new Promise<string[]>(
				resolve => (resolveReaddir = () => resolve(['test-story-1.html']))
			)
		);
		statMock.mockReturnValue(
			new Promise<any>(
				resolve =>
					(resolveStat = () =>
						resolve({isDirectory: () => false, mtime: new Date('1/1/2000')}))
			)
		);
		fileWasTouchedMock.mockReturnValue(
			new Promise<void>(resolve => (resolveFileWasTouched = resolve))
		);

		loadStories().then(done);
		await resolveAllPromises();
		expect(done).not.toHaveBeenCalled();
		resolveReaddir();
		await resolveAllPromises();
		expect(done).not.toHaveBeenCalled();
		resolveStat();
		await resolveAllPromises();
		expect(done).not.toHaveBeenCalled();
		resolveFileWasTouched();
		await resolveAllPromises();
		expect(done).toHaveBeenCalledTimes(1);
	});
});

describe('renameStory', () => {
	let oldFileName: string;
	let newFileName: string;
	let oldStory: Story;
	let newStory: Story;
	const trackedFileWasRenamedMock = trackedFileWasRenamed as jest.Mock;
	const renameMock = rename as jest.Mock;

	beforeEach(() => {
		jest.spyOn(console, 'log').mockReturnValue();
		jest.spyOn(console, 'warn').mockReturnValue();
		oldStory = fakeStory();
		oldFileName = storyFileName(oldStory);
		newStory = {...oldStory, name: 'mock-new-name'};
		newFileName = storyFileName(newStory);
	});

	it('renames the file on disk', async () => {
		await renameStory(oldStory, newStory);
		expect(renameMock.mock.calls).toEqual([
			[
				`mock-story-directory/${oldFileName}`,
				`mock-story-directory/${newFileName}`
			]
		]);
	});

	it('tracks the new filename instead of the old one', async () => {
		await renameStory(oldStory, newStory);
		expect(trackedFileWasRenamedMock.mock.calls).toEqual([
			[
				`mock-story-directory/${oldFileName}`,
				`mock-story-directory/${newFileName}`
			]
		]);
	});

	it('rejects if renaming the file fails', async () => {
		const mockError = new Error();

		renameMock.mockRejectedValue(mockError);
		await expect(renameStory(oldStory, newStory)).rejects.toBe(mockError);
	});

	it('does not resolve until all async file operations have finished', async () => {
		let resolveRename = () => {};
		const done = jest.fn();

		renameMock.mockReturnValue(
			new Promise<void>(resolve => (resolveRename = resolve))
		);

		renameStory(oldStory, newStory).then(done);
		await resolveAllPromises();
		expect(done).not.toHaveBeenCalled();
		resolveRename();
		await resolveAllPromises();
		expect(done).toHaveBeenCalledTimes(1);
	});
});

describe('saveStoryHtml()', () => {
	const fileWasTouchedMock = fileWasTouched as jest.Mock;
	const moveMock = move as jest.Mock;
	const quitMock = app.quit as jest.Mock;
	const relaunchMock = app.relaunch as jest.Mock;
	const showMessageBoxMock = dialog.showMessageBox as jest.Mock;
	const wasFileChangedExternallyMock = wasFileChangedExternally as jest.Mock;
	const writeFileMock = writeFile as jest.Mock;
	let story: Story;

	beforeEach(() => {
		jest.spyOn(console, 'log').mockReturnValue();
		jest.spyOn(console, 'error').mockReturnValue();
		story = fakeStory();
	});

	it('saves the HTML to a temp file, then replaces the destination with the temp file', async () => {
		await saveStoryHtml(story, 'story html');
		expect(writeFileMock.mock.calls).toEqual([
			[`mock-electron-app-path-temp/${story.id}.html`, 'story html', 'utf8']
		]);
		expect(moveMock.mock.calls).toEqual([
			[
				`mock-electron-app-path-temp/${story.id}.html`,
				`mock-story-directory/${storyFileName(story)}`,
				{overwrite: true}
			]
		]);
	});

	it('tracks that the destination file has changed', async () => {
		await saveStoryHtml(story, 'story html');
		expect(fileWasTouchedMock.mock.calls).toEqual([
			[`mock-story-directory/${storyFileName(story)}`, 'story html']
		]);
	});

	it('does not resolve until all async file operations have finished', async () => {
		let resolveWriteFile = () => {};
		let resolveMove = () => {};
		let resolveFileWasTouched = () => {};
		const done = jest.fn();

		writeFileMock.mockReturnValue(
			new Promise<void>(resolve => (resolveWriteFile = resolve))
		);
		moveMock.mockReturnValue(
			new Promise<void>(resolve => (resolveMove = resolve))
		);
		fileWasTouchedMock.mockReturnValue(
			new Promise<void>(resolve => (resolveFileWasTouched = resolve))
		);

		saveStoryHtml(story, 'story html').then(done);
		await resolveAllPromises();
		expect(done).not.toHaveBeenCalled();
		resolveWriteFile();
		await resolveAllPromises();
		expect(done).not.toHaveBeenCalled();
		resolveMove();
		await resolveAllPromises();
		expect(done).not.toHaveBeenCalled();
		resolveFileWasTouched();
		await resolveAllPromises();
		expect(done).toHaveBeenCalledTimes(1);
	});

	it("doesn't show a dialog", async () => {
		await saveStoryHtml(story, 'story html');
		expect(showMessageBoxMock).not.toHaveBeenCalled();
	});

	it('rejects if saving the HTML fails', async () => {
		const mockError = new Error();

		writeFileMock.mockRejectedValue(mockError);
		await expect(saveStoryHtml(story, 'story html')).rejects.toBe(mockError);
		expect(moveMock).not.toHaveBeenCalled();
	});

	it('rejects if replacing the destination file fails', async () => {
		const mockError = new Error();

		moveMock.mockRejectedValue(mockError);
		await expect(saveStoryHtml(story, 'story html')).rejects.toBe(mockError);
	});

	it('resolves to what was saved', async () => {
		(hashContents as jest.Mock).mockReturnValue('mock-hash');
		expect(await saveStoryHtml(story, 'story html')).toEqual({
			status: 'saved',
			fileName: storyFileName(story),
			hash: 'mock-hash'
		});
	});

	describe('if the destination file has been changed externally', () => {
		const backupStoryVersionsMock = backupStoryVersions as jest.Mock;
		const waitForStoryFileMock = waitForStoryFile as jest.Mock;
		const change = {
			fileName: 'mock-file-name',
			hash: 'mock-changed-hash',
			html: 'mock-changed-html',
			mtime: new Date()
		};

		beforeEach(() => {
			jest.spyOn(console, 'warn').mockReturnValue();
			wasFileChangedExternallyMock.mockResolvedValue(true);
			waitForStoryFileMock.mockResolvedValue({status: 'complete', change});
			showMessageBoxMock.mockResolvedValue({response: 0});
		});

		it("resolves to the change without saving if it's readable", async () => {
			expect(await saveStoryHtml(story, 'story html')).toEqual({
				status: 'changed',
				change
			});
			expect(moveMock).not.toHaveBeenCalled();
			expect(fileWasTouchedMock).not.toHaveBeenCalled();
			expect(showMessageBoxMock).not.toHaveBeenCalled();
		});

		it('saves if the file was deleted while checking it', async () => {
			waitForStoryFileMock.mockResolvedValue({status: 'missing'});
			expect(await saveStoryHtml(story, 'story html')).toEqual(
				expect.objectContaining({status: 'saved'})
			);
			expect(showMessageBoxMock).not.toHaveBeenCalled();
			expect(moveMock).toHaveBeenCalledTimes(1);
		});

		it('saves to backups and leaves the file alone if the app is quitting', async () => {
			expect(
				await saveStoryHtml(story, 'story html', {quitting: true})
			).toEqual({status: 'backedUp'});
			expect(moveMock).not.toHaveBeenCalled();
			expect(showMessageBoxMock).not.toHaveBeenCalled();
			expect(backupStoryVersionsMock.mock.calls).toEqual([
				[storyFileName(story), {"Twine's version": 'story html'}]
			]);
		});

		describe.each([
			[
				'is only partly written',
				() => waitForStoryFileMock.mockResolvedValue({status: 'incomplete'})
			],
			[
				'was reported as unreadable',
				() => storyFileIsUnreadable(storyFileName(story), change.hash)
			]
		])('and the change %s', (_, setUp) => {
			beforeEach(setUp);

			it('asks the user what to do', async () => {
				await saveStoryHtml(story, 'story html');
				expect(showMessageBoxMock).toHaveBeenCalled();
			});

			it('relaunches if the user chooses that option', async () => {
				showMessageBoxMock.mockResolvedValue({response: 1});
				expect(await saveStoryHtml(story, 'story html')).toEqual({
					status: 'cancelled'
				});
				expect(relaunchMock).toHaveBeenCalled();
				expect(quitMock).toHaveBeenCalled();
				expect(moveMock).not.toHaveBeenCalled();
			});

			it('overwrites the destination if the user chooses that option', async () => {
				showMessageBoxMock.mockResolvedValue({response: 0});
				expect(await saveStoryHtml(story, 'story html')).toEqual(
					expect.objectContaining({status: 'saved'})
				);
				expect(relaunchMock).not.toHaveBeenCalled();
				expect(quitMock).not.toHaveBeenCalled();
				expect(moveMock).toHaveBeenCalled();
			});
		});
	});
});
