import {readFile, stat} from 'fs-extra';
import {basename} from 'path';
import {StoryFileChange} from '../shared';
import {hashContents} from './track-file-changes';

export type ReadStoryFileResult =
	| {status: 'complete'; change: StoryFileChange}
	| {status: 'incomplete'}
	| {status: 'missing'};

/**
 * Does HTML appear to contain all of a story? Story data is near the end of a
 * file, so this will be false if a program is only partway through writing it.
 */
export function hasCompleteStoryData(html: string) {
	const end = html.lastIndexOf('</tw-storydata>');

	return end !== -1 && end > html.lastIndexOf('<tw-storydata');
}

/**
 * Reads a story file that another program might be in the middle of writing.
 */
export async function readStoryFile(
	path: string
): Promise<ReadStoryFileResult> {
	try {
		const before = await stat(path);

		if (before.isDirectory()) {
			return {status: 'missing'};
		}

		const html = await readFile(path, 'utf8');
		const after = await stat(path);

		if (
			before.mtimeMs !== after.mtimeMs ||
			before.size !== after.size ||
			!hasCompleteStoryData(html)
		) {
			return {status: 'incomplete'};
		}

		return {
			status: 'complete',
			change: {
				fileName: basename(path),
				hash: hashContents(html),
				html,
				mtime: after.mtime
			}
		};
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return {status: 'missing'};
		}

		throw error;
	}
}

/**
 * Reads a story file, waiting briefly for it to be complete if needed.
 */
export async function waitForStoryFile(
	path: string,
	{attempts = 10, delay = 300} = {}
): Promise<ReadStoryFileResult> {
	let result = await readStoryFile(path);

	for (let i = 1; i < attempts && result.status === 'incomplete'; i++) {
		await new Promise(resolve => setTimeout(resolve, delay));
		result = await readStoryFile(path);
	}

	return result;
}
