import {watch} from 'fs';
import {mkdtemp, remove, rename, writeFile} from 'fs-extra';
import {tmpdir} from 'os';
import {join} from 'path';
import {readStoryFile, waitForStoryFile} from '../read-story-file';
import {getStoryDirectoryPath} from '../story-directory';
import {fileWasTouched, stopTrackingFile} from '../track-file-changes';
import {
	checkStoryDirectory,
	forgetReportedChange,
	stopWatchingStoryDirectory,
	watchStoryDirectory
} from '../watch-story-directory';

// These use actual files.

jest.unmock('fs-extra');
jest.mock('fs', () => ({...jest.requireActual('fs'), watch: jest.fn()}));
jest.mock('../story-directory');

const html = (text: string) =>
	`<html><tw-storydata><tw-passagedata>${text}</tw-passagedata></tw-storydata></html>`;

describe('watching and reading story files', () => {
	let directory: string;
	let path: string;
	let onChange: jest.Mock;
	let watchCallback: () => void;
	const watchMock = watch as unknown as jest.Mock;

	beforeEach(async () => {
		directory = await mkdtemp(join(tmpdir(), 'twine-watch-test-'));
		path = join(directory, 'test.html');
		await writeFile(path, html('original'));
		await fileWasTouched(path);
		(getStoryDirectoryPath as jest.Mock).mockReturnValue(directory);
		jest.spyOn(console, 'log').mockReturnValue();
		jest.spyOn(console, 'warn').mockReturnValue();
		watchMock.mockImplementation((_, callback) => {
			watchCallback = callback;
			return {close: jest.fn(), on: jest.fn()};
		});
		onChange = jest.fn();
	});

	afterEach(async () => {
		stopWatchingStoryDirectory();
		stopTrackingFile(path);
		await remove(directory);
	});

	describe('watchStoryDirectory()', () => {
		it('reports nothing if files match what Twine last knew', async () => {
			await watchStoryDirectory(onChange);
			expect(onChange).not.toHaveBeenCalled();
		});

		it('reports changes that were made before it was called', async () => {
			await writeFile(path, html('changed'));
			await watchStoryDirectory(onChange);
			expect(onChange.mock.calls).toEqual([
				[
					{
						fileName: 'test.html',
						hash: expect.any(String),
						html: html('changed'),
						mtime: expect.anything()
					}
				]
			]);
		});

		it('checks files shortly after the directory changes', async () => {
			await watchStoryDirectory(onChange);
			await writeFile(path, html('changed'));

			const reported = new Promise(resolve =>
				onChange.mockImplementation(resolve)
			);

			watchCallback();
			watchCallback();
			await reported;
			expect(onChange).toHaveBeenCalledTimes(1);
		});

		it("ignores Twine's own writes", async () => {
			await watchStoryDirectory(onChange);
			await writeFile(path, html('saved by Twine'));
			await fileWasTouched(path, html('saved by Twine'));
			await checkStoryDirectory();
			expect(onChange).not.toHaveBeenCalled();
		});

		it('reports a file that replaced the original', async () => {
			await watchStoryDirectory(onChange);
			await writeFile(join(directory, '.temp.html'), html('changed'));
			await checkStoryDirectory();
			expect(onChange).not.toHaveBeenCalled();
			await rename(join(directory, '.temp.html'), path);
			await checkStoryDirectory();
			expect(onChange).toHaveBeenCalledTimes(1);
		});

		it('reports new files', async () => {
			await watchStoryDirectory(onChange);
			await writeFile(join(directory, 'new.html'), html('new'));
			await checkStoryDirectory();
			expect(onChange.mock.calls).toEqual([
				[expect.objectContaining({fileName: 'new.html'})]
			]);
		});

		it('ignores deleted files', async () => {
			await watchStoryDirectory(onChange);
			await remove(path);
			await checkStoryDirectory();
			expect(onChange).not.toHaveBeenCalled();
		});

		it('only reports a change once unless told to forget it', async () => {
			await watchStoryDirectory(onChange);
			await writeFile(path, html('changed'));
			await checkStoryDirectory();
			await checkStoryDirectory();
			expect(onChange).toHaveBeenCalledTimes(1);
			forgetReportedChange(path);
			await checkStoryDirectory();
			expect(onChange).toHaveBeenCalledTimes(2);
		});

		it('waits for a partly written file to be finished', async () => {
			await watchStoryDirectory(onChange);
			await writeFile(path, html('changed').substring(0, 40));
			await checkStoryDirectory();
			expect(onChange).not.toHaveBeenCalled();

			// It should check again on its own, without another event.

			const reported = new Promise(resolve =>
				onChange.mockImplementation(resolve)
			);

			await writeFile(path, html('changed'));
			await reported;
			expect(onChange.mock.calls[0][0].html).toBe(html('changed'));
		});

		it("doesn't throw if watching fails, and still checks files", async () => {
			watchMock.mockImplementation(() => {
				throw new Error();
			});
			await writeFile(path, html('changed'));
			await watchStoryDirectory(onChange);
			expect(onChange).toHaveBeenCalledTimes(1);
		});
	});

	describe('readStoryFile()', () => {
		it.each([
			['is empty', ''],
			['ends before story data', '<html>'],
			['ends partway through story data', '<html><tw-storydata><tw-passage'],
			[
				'has a closing tag in its format, but not its story data',
				'<script>"</tw-storydata>"</script><tw-storydata><tw-passage'
			]
		])('resolves to an incomplete status if the file %s', async (_, contents) => {
			await writeFile(path, contents);
			expect(await readStoryFile(path)).toEqual({status: 'incomplete'});
		});

		it('resolves to a missing status if the file does not exist', async () =>
			expect(await readStoryFile(join(directory, 'nonexistent'))).toEqual({
				status: 'missing'
			}));
	});

	describe('waitForStoryFile()', () => {
		it('waits for the file to be complete', async () => {
			await writeFile(path, '<html>');

			const result = waitForStoryFile(path, {delay: 20});

			await writeFile(path, html('changed'));
			expect((await result).status).toBe('complete');
		});

		it('gives up after a number of attempts', async () => {
			await writeFile(path, '<html>');
			expect(await waitForStoryFile(path, {attempts: 2, delay: 1})).toEqual({
				status: 'incomplete'
			});
		});
	});
});
