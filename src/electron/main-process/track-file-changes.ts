import {createHash} from 'crypto';
import {readFile} from 'fs-extra';

// Tracks the contents each story file had when Twine and the file last matched.
// If a file's contents differ from this, then something other than Twine has
// changed it.
//
// This compares contents instead of modification times, because a modification
// time can't tell us who changed a file. Twine's own writes change it too.

const fileHashes: Record<string, string> = {};

/**
 * Returns a hash of a story file's contents.
 */
export function hashContents(contents: string) {
	return createHash('sha256').update(contents, 'utf8').digest('hex');
}

/**
 * Records that Twine and a file have the same contents, so that
 * wasFileChangedExternally() can track it. If contents aren't specified, the
 * file is read to find out what they are.
 */
export async function fileWasTouched(path: string, contents?: string) {
	fileHashes[path] = hashContents(contents ?? (await readFile(path, 'utf8')));
}

/**
 * Records the hash of the file contents Twine last matched.
 */
export function setTrackedHash(path: string, hash: string) {
	fileHashes[path] = hash;
}

/**
 * Returns the hash of the contents Twine last matched, or undefined if the file
 * isn't being tracked.
 */
export function trackedHash(path: string): string | undefined {
	return fileHashes[path];
}

/**
 * Tracks a file under a new path. What's tracked about its contents stays the
 * same, so that an external change made just before it was renamed is still
 * noticed afterward.
 */
export function trackedFileWasRenamed(oldPath: string, newPath: string) {
	const hash = fileHashes[oldPath];

	delete fileHashes[oldPath];

	if (hash) {
		fileHashes[newPath] = hash;
	}
}

/**
 * Stop tracking a file.
 */
export function stopTrackingFile(path: string) {
	delete fileHashes[path];
}

/**
 * Has a file been changed since fileWasTouched() was last called on it? A file
 * that's been deleted doesn't count as changed, as there is nothing in it to
 * lose.
 */
export async function wasFileChangedExternally(path: string): Promise<boolean> {
	if (!fileHashes[path]) {
		return false;
	}

	try {
		return hashContents(await readFile(path, 'utf8')) !== fileHashes[path];
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return false;
		}

		throw error;
	}
}
