import {queueStoryFileTask, storyFileTasksFinished} from '../story-file-queue';

describe('story file queue', () => {
	it('runs tasks one at a time, in order', async () => {
		const log: string[] = [];
		let finishFirst = () => {};

		queueStoryFileTask(async () => {
			log.push('first started');
			await new Promise<void>(resolve => (finishFirst = resolve));
			log.push('first finished');
		});

		const second = queueStoryFileTask(() => log.push('second'));

		await Promise.resolve();
		await Promise.resolve();
		expect(log).toEqual(['first started']);
		finishFirst();
		await second;
		expect(log).toEqual(['first started', 'first finished', 'second']);
	});

	it('continues after a task fails', async () => {
		const error = new Error();
		const failed = queueStoryFileTask(() => Promise.reject(error));
		const next = queueStoryFileTask(() => 'result');

		await expect(failed).rejects.toBe(error);
		expect(await next).toBe('result');
	});

	it('waits for tasks that were added while waiting', async () => {
		const added = jest.fn();

		queueStoryFileTask(() => {
			queueStoryFileTask(added);
		});
		await storyFileTasksFinished();
		expect(added).toHaveBeenCalledTimes(1);
	});
});
