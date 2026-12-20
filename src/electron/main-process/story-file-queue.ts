// Runs operations on story files one at a time, in the order they were
// requested. Otherwise, the watcher could look at a file while a save is partway
// through, and mistake it for a change made outside of Twine.

let lastTask: Promise<unknown> = Promise.resolve();

/**
 * Adds a task to the queue. The promise returned settles as the task does. A
 * task that fails doesn't prevent later ones from running.
 *
 * A task must never wait on another queued task, as neither would ever finish.
 */
export function queueStoryFileTask<T>(task: () => Promise<T> | T): Promise<T> {
	const result = lastTask.then(task);

	lastTask = result.catch(() => {});
	return result;
}

/**
 * Resolves when the queue is empty, including any tasks that are added while
 * waiting.
 */
export async function storyFileTasksFinished() {
	let waitingFor;

	while (waitingFor !== lastTask) {
		waitingFor = lastTask;
		await waitingFor;
	}
}
