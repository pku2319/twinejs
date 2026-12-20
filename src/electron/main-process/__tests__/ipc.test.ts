import {app, dialog, ipcMain} from 'electron';
import {initIpc} from '../ipc';
import {loadPrefs} from '../prefs';
import {saveJsonFile} from '../json-file';
import {openHtmlWithScratchFile} from '../scratch-file';
import {askStoryConflict} from '../story-conflict';
import {backupStoryVersions} from '../story-directory';
import {
	deleteStory,
	loadStories,
	renameStory,
	saveStoryHtml,
	storyFileIsUnreadable,
	storyFilePath
} from '../story-file';
import {setTrackedHash} from '../track-file-changes';
import {
	checkStoryDirectory,
	forgetReportedChange,
	watchStoryDirectory
} from '../watch-story-directory';
import {storyFileName} from '../../shared/story-filename';
import {Story} from '../../../store/stories';
import {fakePendingStoryFormat, fakePrefs, fakeStory} from '../../../test-util';
import {loadStoryFormats} from '../story-formats';

jest.mock('../json-file');
jest.mock('../prefs');
jest.mock('../scratch-file');
jest.mock('../story-conflict');
jest.mock('../story-directory');
jest.mock('../story-file');
jest.mock('../story-formats');
jest.mock('../track-file-changes');
jest.mock('../watch-story-directory');

describe('initIpc()', () => {
	const deleteStoryMock = deleteStory as jest.Mock;
	const loadPrefsMock = loadPrefs as jest.Mock;
	const handleMock = ipcMain.handle as jest.Mock;
	const loadStoriesMock = loadStories as jest.Mock;
	const loadStoryFormatsMock = loadStoryFormats as jest.Mock;
	const onMock = ipcMain.on as jest.Mock;
	const appOnMock = app.on as jest.Mock;
	const openWithScratchFileMock = openHtmlWithScratchFile as jest.Mock;
	const renameStoryMock = renameStory as jest.Mock;
	const saveJsonFileMock = saveJsonFile as jest.Mock;
	const saveStoryHtmlMock = saveStoryHtml as jest.Mock;

	beforeEach(() => {
		saveStoryHtmlMock.mockImplementation(async story => ({
			fileName: storyFileName(story),
			hash: 'mock-hash',
			status: 'saved'
		}));
		initIpc();
	});

	describe('the listener it adds for delete-story events', () => {
		let listener: any[];
		let story: Story;

		beforeEach(() => {
			listener = onMock.mock.calls.find(call => call[0] === 'delete-story');
			story = fakeStory();
		});

		it('calls deleteStory()', async () => {
			expect(listener).not.toBeUndefined();
			await listener[1]({sender: {send: jest.fn()}}, story);
			expect(deleteStoryMock).toHaveBeenCalledWith(story);
		});

		it('sends back a story-deleted event', async () => {
			const send = jest.fn();

			expect(listener).not.toBeUndefined();
			await listener[1]({sender: {send}}, story, 'test-story-html');
			expect(send.mock.calls).toEqual([['story-deleted', story]]);
		});
	});

	describe('the handler it adds for load-prefs events', () => {
		it('returns the value of loadPrefs() if it does not throw', async () => {
			const prefs = fakePrefs();
			loadPrefsMock.mockReturnValue(prefs);

			const listener = handleMock.mock.calls.find(
				call => call[0] === 'load-prefs'
			);

			expect(listener).not.toBeUndefined();
			expect(await listener[1]()).toEqual(prefs);
			expect(loadPrefsMock).toHaveBeenCalledTimes(1);
		});

		it('returns an empty object if loadPrefs() throws an error', async () => {
			jest.spyOn(console, 'warn').mockReturnValue();
			loadPrefsMock.mockImplementation(() => {
				throw new Error();
			});

			const listener = handleMock.mock.calls.find(
				call => call[0] === 'load-prefs'
			);

			expect(listener).not.toBeUndefined();
			expect(await listener[1]()).toEqual({});
		});
	});

	it('adds a handler for load-stories that calls loadStories()', async () => {
		const stories = [fakeStory(), fakeStory()];

		loadStoriesMock.mockReturnValue(stories);

		const listener = handleMock.mock.calls.find(
			call => call[0] === 'load-stories'
		);

		expect(await listener[1]()).toEqual(stories);
		expect(loadStoriesMock).toHaveBeenCalledTimes(1);
	});

	describe('the handler it adds for load-story-formats events', () => {
		it('returns the value of loadStoryFormats() if it does not throw', async () => {
			const formats = [fakePendingStoryFormat(), fakePendingStoryFormat()];

			loadStoryFormatsMock.mockReturnValue(formats);

			const listener = handleMock.mock.calls.find(
				call => call[0] === 'load-story-formats'
			);

			expect(listener).not.toBeUndefined();
			expect(await listener[1]()).toEqual(formats);
			expect(loadStoryFormatsMock).toHaveBeenCalledTimes(1);
		});

		it('returns an empty array if loadStoryFormats() throws an error', async () => {
			jest.spyOn(console, 'warn').mockReturnValue();
			loadStoryFormatsMock.mockImplementation(() => {
				throw new Error();
			});

			const listener = handleMock.mock.calls.find(
				call => call[0] === 'load-story-formats'
			);

			expect(listener).not.toBeUndefined();
			expect(await listener[1]()).toEqual([]);
		});
	});

	it('adds a listener for open-html-with-scratch-file events that calls openWithScratchFile()', async () => {
		const listener = onMock.mock.calls.find(
			call => call[0] === 'open-html-with-scratch-file'
		);

		expect(listener).not.toBeUndefined();
		listener[1]({}, 'test-file-contents', 'test-filename');
		expect(openWithScratchFileMock).toHaveBeenCalledWith(
			'test-file-contents',
			'test-filename'
		);
	});

	describe('the listener it adds for rename-story events', () => {
		let listener: any[];
		let newStory: Story;
		let oldStory: Story;

		beforeEach(() => {
			listener = onMock.mock.calls.find(call => call[0] === 'rename-story');
			oldStory = fakeStory();
			newStory = {...oldStory, name: 'new-name'};
		});

		it('calls renameStory()', async () => {
			expect(listener).not.toBeUndefined();
			await listener[1]({sender: {send: jest.fn()}}, oldStory, newStory);
			expect(renameStoryMock.mock.calls).toEqual([[oldStory, newStory]]);
		});

		it('sends back a story-renamed event', async () => {
			const send = jest.fn();

			expect(listener).not.toBeUndefined();
			await listener[1]({sender: {send}}, oldStory, newStory);
			expect(send.mock.calls).toEqual([['story-renamed', oldStory, newStory]]);
		});
	});

	it('adds a listener for save-json events that calls openWithTempFile()', async () => {
		const listener = onMock.mock.calls.find(call => call[0] === 'save-json');
		const testData = {};

		expect(listener).not.toBeUndefined();
		listener[1]({}, 'test-filename', testData);
		expect(saveJsonFileMock).toHaveBeenCalledWith('test-filename', testData);
	});

	describe('the listener it adds for save-story-html events', () => {
		let listener: any[];
		let story: Story;

		beforeEach(() => {
			jest.useFakeTimers();
			jest.spyOn(console, 'log').mockReturnValue();
			listener = onMock.mock.calls.find(call => call[0] === 'save-story-html');
			story = fakeStory();
		});

		afterEach(() => {
			jest.clearAllTimers();
			jest.useRealTimers();
		});

		it('calls saveStoryHtml()', async () => {
			expect(listener).not.toBeUndefined();
			await listener[1]({sender: {send: jest.fn()}}, story, 'test-story-html');
			await jest.advanceTimersByTimeAsync(1000);
			expect(saveStoryHtmlMock).toHaveBeenCalledWith(story, 'test-story-html', {
				quitting: false
			});
		});

		it('debounces calls to saveStoryHtml() for the same story ID with both leading and trailing calls', async () => {
						listener[1]({sender: {send: jest.fn()}}, story, 'test-story-html-1');
			listener[1]({sender: {send: jest.fn()}}, story, 'test-story-html-2');
			listener[1]({sender: {send: jest.fn()}}, story, 'test-story-html-3');
			await jest.advanceTimersByTimeAsync(1000);
			expect(saveStoryHtmlMock.mock.calls).toEqual([
				[story, 'test-story-html-1', {quitting: false}],
				[story, 'test-story-html-3', {quitting: false}]
			]);
		});

		it("doesn't debounce calls to saveStoryHtml() for different story IDs", async () => {
			const story1 = fakeStory();
			const story2 = fakeStory();

			story1.id = 'mock-id-1';
			story2.id = 'mock-id-2';

						listener[1]({sender: {send: jest.fn()}}, story1, 'test-story-html-1');
			listener[1]({sender: {send: jest.fn()}}, story2, 'test-story-html-2');
			await jest.advanceTimersByTimeAsync(1000);
			expect(saveStoryHtmlMock.mock.calls).toEqual([
				[story1, 'test-story-html-1', {quitting: false}],
				[story2, 'test-story-html-2', {quitting: false}]
			]);
		});

		it('correctly debounces calls to saveStoryHtml() when multiple stories are saved at once', async () => {
			const story1 = fakeStory();
			const story2 = fakeStory();

			story1.id = 'mock-id-1';
			story2.id = 'mock-id-2';

						listener[1]({sender: {send: jest.fn()}}, story1, 'test-story-html-1');
			listener[1]({sender: {send: jest.fn()}}, story1, 'test-story-html-2');
			listener[1]({sender: {send: jest.fn()}}, story2, 'test-story-html-3');
			listener[1]({sender: {send: jest.fn()}}, story1, 'test-story-html-4');
			listener[1]({sender: {send: jest.fn()}}, story2, 'test-story-html-5');
			await jest.advanceTimersByTimeAsync(1000);
			expect(saveStoryHtmlMock.mock.calls).toEqual([
				[story1, 'test-story-html-1', {quitting: false}],
				[story2, 'test-story-html-3', {quitting: false}],
				[story1, 'test-story-html-4', {quitting: false}],
				[story2, 'test-story-html-5', {quitting: false}]
			]);
		});

		it('sends back a story-html-saved event', async () => {
			const send = jest.fn();

			expect(listener).not.toBeUndefined();
			listener[1]({sender: {send}}, story, 'test-story-html', 3);
			await jest.advanceTimersByTimeAsync(1000);
			expect(send.mock.calls).toEqual([
				[
					'story-html-saved',
					story,
					{
						fileName: storyFileName(story),
						generation: 3,
						hash: 'mock-hash',
						html: 'test-story-html'
					}
				]
			]);
		});

		it('sends a story-file-changed event instead if the file was changed', async () => {
			const change = {mockChange: true};
			const send = jest.fn();

			saveStoryHtmlMock.mockResolvedValue({change, status: 'changed'});
			listener[1]({sender: {send}}, story, 'test-story-html');
			await jest.advanceTimersByTimeAsync(1000);
			expect(send.mock.calls).toEqual([['story-file-changed', change]]);
		});

		it("doesn't send events to a window that's been closed", async () => {
			const send = jest.fn();

			listener[1](
				{sender: {send, isDestroyed: () => true}},
				story,
				'test-story-html'
			);
			await jest.advanceTimersByTimeAsync(1000);
			expect(saveStoryHtmlMock).toHaveBeenCalledTimes(1);
			expect(send).not.toHaveBeenCalled();
		});

		it('waits for a save to finish before starting one for another story', async () => {
			const story2 = fakeStory();
			let finishSave: (result: any) => void = () => {};

			saveStoryHtmlMock.mockReturnValueOnce(
				new Promise(resolve => (finishSave = resolve))
			);
			listener[1]({sender: {send: jest.fn()}}, story, 'test-story-html-1');
			listener[1]({sender: {send: jest.fn()}}, story2, 'test-story-html-2');
			await jest.advanceTimersByTimeAsync(1000);
			expect(saveStoryHtmlMock).toHaveBeenCalledTimes(1);
			finishSave({fileName: '', hash: '', status: 'saved'});
			await jest.advanceTimersByTimeAsync(0);
			expect(saveStoryHtmlMock).toHaveBeenCalledTimes(2);
		});

		it('rejects if asked to save an empty string', async () => {
			expect(listener).not.toBeUndefined();
			await expect(
				listener[1]({sender: {send: jest.fn()}}, story, '')
			).rejects.toBeInstanceOf(Error);
			expect(saveStoryHtmlMock).not.toHaveBeenCalled();
		});

		it('rejects if asked to save a non-string', async () => {
			expect(listener).not.toBeUndefined();
			await expect(
				listener[1]({sender: {send: jest.fn()}}, story, null)
			).rejects.toBeInstanceOf(Error);
			expect(saveStoryHtmlMock).not.toHaveBeenCalled();
			await expect(
				listener[1]({sender: {send: jest.fn()}}, story, undefined)
			).rejects.toBeInstanceOf(Error);
			expect(saveStoryHtmlMock).not.toHaveBeenCalled();
			await expect(
				listener[1]({sender: {send: jest.fn()}}, story, false)
			).rejects.toBeInstanceOf(Error);
			expect(saveStoryHtmlMock).not.toHaveBeenCalled();
			await expect(
				listener[1](
					{sender: {send: jest.fn()}},
					story,
					Promise.resolve('some html')
				)
			).rejects.toBeInstanceOf(Error);
			expect(saveStoryHtmlMock).not.toHaveBeenCalled();
		});
	});

	describe('the handler it adds to the app will-quit event', () => {
		let saveListeners: any[];
		let quitListeners: any[];
		let story: Story;
		let story2: Story;

		beforeEach(() => {
			jest.useFakeTimers();
			jest.spyOn(console, 'log').mockReturnValue();
			quitListeners = appOnMock.mock.calls.find(
				call => call[0] === 'will-quit'
			);
			saveListeners = onMock.mock.calls.find(
				call => call[0] === 'save-story-html'
			);
			story = fakeStory();
			story2 = fakeStory();
		});

		afterEach(() => {
			jest.clearAllTimers();
			jest.useRealTimers();
		});

		it('flushes all pending debounced story saves', async () => {
			saveListeners[1]({sender: {send: jest.fn()}}, story, 'test-story-html-1');
			saveListeners[1]({sender: {send: jest.fn()}}, story, 'test-story-html-2');
			saveListeners[1](
				{sender: {send: jest.fn()}},
				story2,
				'test-story-html-3'
			);

			// Leading calls.

			await jest.advanceTimersByTimeAsync(0);
			expect(saveStoryHtmlMock.mock.calls).toEqual([
				[story, 'test-story-html-1', {quitting: false}],
				[story2, 'test-story-html-3', {quitting: false}]
			]);
			saveStoryHtmlMock.mockClear();
			await quitListeners[1]({preventDefault: jest.fn()});

			// Trailing calls.

			expect(saveStoryHtmlMock.mock.calls).toEqual([
				[story, 'test-story-html-2', {quitting: true}]
			]);
		});

		it('does nothing if there are no debounced story saves pending', async () => {
			saveListeners[1]({sender: {send: jest.fn()}}, story, 'test-story-html-1');
			saveListeners[1]({sender: {send: jest.fn()}}, story, 'test-story-html-2');
			saveListeners[1](
				{sender: {send: jest.fn()}},
				story2,
				'test-story-html-3'
			);
			await jest.advanceTimersByTimeAsync(1000);
			expect(saveStoryHtmlMock.mock.calls).toEqual([
				[story, 'test-story-html-1', {quitting: false}],
				[story2, 'test-story-html-3', {quitting: false}],
				[story, 'test-story-html-2', {quitting: false}]
			]);
			saveStoryHtmlMock.mockClear();
			await quitListeners[1]();
			expect(saveStoryHtmlMock).not.toHaveBeenCalled();
		});

		it('stops the app from quitting until saves finish, then quits', async () => {
			const preventDefault = jest.fn();
			const quitMock = app.quit as jest.Mock;
			let finishSave: (result: any) => void = () => {};

			saveStoryHtmlMock.mockReturnValue(
				new Promise(resolve => (finishSave = resolve))
			);
			saveListeners[1]({sender: {send: jest.fn()}}, story, 'test-story-html');
			quitListeners[1]({preventDefault});
			await jest.advanceTimersByTimeAsync(0);
			expect(preventDefault).toHaveBeenCalledTimes(1);
			expect(quitMock).not.toHaveBeenCalled();
			finishSave({fileName: '', hash: '', status: 'saved'});
			await jest.advanceTimersByTimeAsync(0);
			expect(quitMock).toHaveBeenCalledTimes(1);

			// Quitting again should succeed.

			await quitListeners[1]({preventDefault});
			expect(preventDefault).toHaveBeenCalledTimes(1);
		});

		it('does not quit again until the event has been handled', async () => {
			// Electron ignores it otherwise.

			await quitListeners[1]({preventDefault: jest.fn()});
			expect(app.quit).not.toHaveBeenCalled();
			await jest.advanceTimersByTimeAsync(0);
			expect(app.quit).toHaveBeenCalledTimes(1);
		});

		it('saves other stories if saving one fails', async () => {
			jest.spyOn(console, 'error').mockReturnValue();
			saveStoryHtmlMock.mockImplementation(async ({id}) => {
				if (id === story.id) {
					throw new Error();
				}

				return {fileName: '', hash: '', status: 'saved'};
			});

			for (const saved of [story, story2]) {
				for (const html of ['test-story-html-1', 'test-story-html-2']) {
					saveListeners[1]({sender: {send: jest.fn()}}, saved, html)?.catch(
						() => {}
					);
				}
			}

			await quitListeners[1]({preventDefault: jest.fn()});
			expect(saveStoryHtmlMock).toHaveBeenCalledWith(
				story2,
				'test-story-html-2',
				{quitting: true}
			);
		});

		it('quits even if a save fails', async () => {
			jest.spyOn(console, 'error').mockReturnValue();
			saveListeners[1]({sender: {send: jest.fn()}}, story, 'test-story-html-1');
			saveListeners[1]({sender: {send: jest.fn()}}, story, 'test-story-html-2');
			await jest.advanceTimersByTimeAsync(0);
			saveStoryHtmlMock.mockRejectedValue(new Error());
			await quitListeners[1]({preventDefault: jest.fn()});
			await jest.advanceTimersByTimeAsync(0);
			expect(app.quit).toHaveBeenCalledTimes(1);
		});

		it("saves stories whose files have changes that weren't merged, so they're backed up", async () => {
			saveStoryHtmlMock.mockResolvedValue({change: {}, status: 'changed'});
			saveListeners[1]({sender: {send: jest.fn()}}, story, 'test-story-html');
			await jest.advanceTimersByTimeAsync(1000);
			saveStoryHtmlMock.mockClear();
			saveStoryHtmlMock.mockResolvedValue({status: 'backedUp'});
			await quitListeners[1]({preventDefault: jest.fn()});
			expect(saveStoryHtmlMock.mock.calls).toEqual([
				[story, 'test-story-html', {quitting: true}]
			]);
		});
	});

	describe('once a change to a file has been merged', () => {
		let save: (html: string, generation: number) => void;
		let send: jest.Mock;
		let story: Story;
		let sync: (props: any) => Promise<void>;

		beforeEach(() => {
			jest.useFakeTimers();
			jest.spyOn(console, 'log').mockReturnValue();
			send = jest.fn();
			story = fakeStory();

			const listeners = Object.fromEntries(onMock.mock.calls);

			save = (html, generation) =>
				listeners['save-story-html']({sender: {send}}, story, html, generation);
			sync = props =>
				listeners['story-file-synced']({}, {storyId: story.id, ...props});
		});

		afterEach(() => {
			jest.clearAllTimers();
			jest.useRealTimers();
		});

		it('tracks the hash that was merged, then checks for newer changes', async () => {
			(storyFilePath as jest.Mock).mockReturnValue('mock-path');
			await sync({fileName: 'mock-name', generation: 1, hash: 'mock-hash'});
			expect((setTrackedHash as jest.Mock).mock.calls).toEqual([
				['mock-path', 'mock-hash']
			]);
			expect((forgetReportedChange as jest.Mock).mock.calls).toEqual([
				['mock-path']
			]);
			expect(checkStoryDirectory).toHaveBeenCalledTimes(1);
		});

		it('drops saves that were requested before merging', async () => {
			save('test-story-html-1', 0);
			save('test-story-html-2', 0);
			await jest.advanceTimersByTimeAsync(0);
			expect(saveStoryHtmlMock).toHaveBeenCalledTimes(1);
			saveStoryHtmlMock.mockClear();
			await sync({fileName: '', generation: 1, hash: ''});
			await jest.advanceTimersByTimeAsync(1000);
			expect(saveStoryHtmlMock).not.toHaveBeenCalled();
		});

		it('allows saves requested afterward', async () => {
			await sync({fileName: '', generation: 1, hash: ''});
			save('test-story-html', 1);
			await jest.advanceTimersByTimeAsync(1000);
			expect(saveStoryHtmlMock).toHaveBeenCalledTimes(1);
		});
	});

	it('retries an unmerged save if its file is reported to be unreadable', async () => {
		const listeners = Object.fromEntries(onMock.mock.calls);
		const send = jest.fn();
		const story = fakeStory();

		jest.spyOn(console, 'log').mockReturnValue();
		saveStoryHtmlMock.mockResolvedValueOnce({change: {}, status: 'changed'});
		listeners['save-story-html']({sender: {send}}, story, 'test-story-html');
		await listeners['story-file-unreadable'](
			{},
			storyFileName(story),
			'bad-hash'
		);
		expect((storyFileIsUnreadable as jest.Mock).mock.calls).toEqual([
			[storyFileName(story), 'bad-hash']
		]);
		expect(saveStoryHtmlMock).toHaveBeenCalledTimes(2);
		expect(send).toHaveBeenLastCalledWith(
			'story-html-saved',
			story,
			expect.anything()
		);
	});

	it('adds a listener for watch-story-files that sends story-file-changed events', () => {
		const send = jest.fn();

		onMock.mock.calls.find(call => call[0] === 'watch-story-files')[1]({
			sender: {send}
		});
		(watchStoryDirectory as jest.Mock).mock.calls[0][0]({mockChange: true});
		expect(send.mock.calls).toEqual([
			['story-file-changed', {mockChange: true}]
		]);
	});

	it('adds a handler for ask-story-conflict that calls askStoryConflict()', async () => {
		const sender = {};
		const question = {fileName: 'mock-name', type: 'script'};

		(askStoryConflict as jest.Mock).mockResolvedValue('mock-answer');
		expect(
			await handleMock.mock.calls.find(
				call => call[0] === 'ask-story-conflict'
			)[1]({sender}, question)
		).toBe('mock-answer');
		expect(askStoryConflict).toHaveBeenCalledWith(sender, question);
	});

	describe('the handler it adds for backup-story-conflict', () => {
		const backupStoryVersionsMock = backupStoryVersions as jest.Mock;
		let handler: any;

		beforeEach(() => {
			handler = handleMock.mock.calls.find(
				call => call[0] === 'backup-story-conflict'
			)[1];
		});

		it('backs up both versions', async () => {
			await handler({}, 'mock-name', 'twine html', 'file html');
			expect(backupStoryVersionsMock.mock.calls).toEqual([
				[
					'mock-name',
					{"file's version": 'file html', "Twine's version": 'twine html'}
				]
			]);
		});

		it('shows an error and rejects if that fails', async () => {
			const error = new Error('mock-error');

			backupStoryVersionsMock.mockRejectedValue(error);
			await expect(
				handler({}, 'mock-name', 'twine html', 'file html')
			).rejects.toBe(error);
			expect(dialog.showErrorBox).toHaveBeenCalledTimes(1);
		});
	});
});
