import {readFile} from 'fs-extra';
import {
	fileWasTouched,
	hashContents,
	setTrackedHash,
	stopTrackingFile,
	trackedFileWasRenamed,
	trackedHash,
	wasFileChangedExternally
} from '../track-file-changes';

jest.mock('fs-extra');

describe('wasFileChangedExternally()', () => {
	const readFileMock = readFile as jest.Mock;
	let contents: Record<string, string>;

	beforeEach(() => {
		contents = {'test-file': 'original'};
		readFileMock.mockImplementation(async name => contents[name]);
	});

	afterEach(() => {
		stopTrackingFile('test-file');
		stopTrackingFile('renamed-file');
	});

	it('resolves to false if the file has not had fileWasTouched() called on it', async () => {
		expect(await wasFileChangedExternally('test-file')).toBe(false);
	});

	it("resolves to false if the file's contents have not changed since fileWasTouched() was called on it", async () => {
		await fileWasTouched('test-file');
		expect(await wasFileChangedExternally('test-file')).toBe(false);
	});

	it("resolves to true if the file's contents have changed since fileWasTouched() was called on it", async () => {
		await fileWasTouched('test-file');
		contents['test-file'] = 'changed';
		expect(await wasFileChangedExternally('test-file')).toBe(true);
	});

	it("compares with contents passed to fileWasTouched(), not what's in the file", async () => {
		// e.g. something else changed the file immediately after Twine wrote it.

		contents['test-file'] = 'changed';
		await fileWasTouched('test-file', 'original');
		expect(await wasFileChangedExternally('test-file')).toBe(true);
	});

	it('treats contents that cannot be encoded the same as what is written to disk', async () => {
		await fileWasTouched('test-file', 'bad \ud800 surrogate');
		contents['test-file'] = 'bad \ufffd surrogate';
		expect(await wasFileChangedExternally('test-file')).toBe(false);
	});

	it('returns false if the file has had stopTrackingFile() called on it', async () => {
		await fileWasTouched('test-file');
		contents['test-file'] = 'changed';
		stopTrackingFile('test-file');
		expect(await wasFileChangedExternally('test-file')).toBe(false);
	});

	it('resolves to false if the file has been deleted', async () => {
		await fileWasTouched('test-file');
		readFileMock.mockRejectedValue(
			Object.assign(new Error(), {code: 'ENOENT'})
		);
		expect(await wasFileChangedExternally('test-file')).toBe(false);
	});

	it('rejects if reading the file fails', async () => {
		const mockError = new Error();

		await fileWasTouched('test-file');
		readFileMock.mockRejectedValue(mockError);
		await expect(wasFileChangedExternally('test-file')).rejects.toBe(mockError);
	});

	it('tracks files separately', async () => {
		contents['renamed-file'] = 'another';
		await fileWasTouched('test-file');
		await fileWasTouched('renamed-file');
		contents['renamed-file'] = 'changed';
		expect(await wasFileChangedExternally('test-file')).toBe(false);
		expect(await wasFileChangedExternally('renamed-file')).toBe(true);
	});

	it('uses the hash set by setTrackedHash()', async () => {
		await fileWasTouched('test-file');
		contents['test-file'] = 'changed';
		setTrackedHash('test-file', hashContents('changed'));
		expect(trackedHash('test-file')).toBe(hashContents('changed'));
		expect(await wasFileChangedExternally('test-file')).toBe(false);
	});

	it('still notices a change that was made before the file was renamed', async () => {
		await fileWasTouched('test-file');
		contents['renamed-file'] = 'changed';
		trackedFileWasRenamed('test-file', 'renamed-file');
		expect(trackedHash('test-file')).toBeUndefined();
		expect(await wasFileChangedExternally('renamed-file')).toBe(true);
		contents['renamed-file'] = 'original';
		expect(await wasFileChangedExternally('renamed-file')).toBe(false);
	});
});
