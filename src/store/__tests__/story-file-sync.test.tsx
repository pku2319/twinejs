import * as React from 'react';
import {act, render} from '@testing-library/react';
import {StoryFileChange, storyFileName} from '../../electron/shared';
import {
	fakeLoadedStoryFormat,
	fakePassage,
	fakePrefs,
	fakeStory
} from '../../test-util';
import {publishStory} from '../../util/publish';
import {saveMiddleware} from '../persistence/electron-ipc/stories';
import {
	deleteStoryBaseline,
	setStoryBaseline,
	storyBaseline,
	storyGeneration
} from '../persistence/electron-ipc/stories/story-baselines';
import {registerPendingTextFlush} from '../pending-text';
import {PrefsContext} from '../prefs';
import {Story, StoriesContext, StoriesState} from '../stories';
import {reducer} from '../stories/reducer';
import {StoryFileSync} from '../story-file-sync';
import {StoryFormatsContext} from '../story-formats';
import {onStoryReloaded} from '../story-reloaded';

// This connects the component to an actual reducer and save middleware, so that
// only the main process is mocked.

describe('<StoryFileSync>', () => {
	const format = fakeLoadedStoryFormat();
	const html = (story: Story) => publishStory(story, {name: '', version: ''});
	let bridge: Record<string, jest.Mock>;
	let emit: Record<string, (...args: any[]) => void>;
	let state: StoriesState;
	let story: Story;
	let unmount: () => void;

	function dispatch(action: any) {
		if (typeof action === 'function') {
			return action(dispatch, () => state);
		}

		state = reducer(state, action);
		saveMiddleware(state, action, [format]);
	}

	function change(props: Partial<StoryFileChange>): StoryFileChange {
		return {
			fileName: 'test.html',
			hash: props.html ?? '',
			html: '',
			mtime: new Date(),
			...props
		};
	}

	async function changeFile(props: Partial<StoryFileChange>) {
		await act(async () => {
			emit.onStoryFileChanged(change(props));
			await settle();
		});
	}

	const settle = () => new Promise(resolve => setTimeout(resolve, 5));

	const texts = () => state[0].passages.map(({text}) => text);

	beforeEach(() => {
		jest.spyOn(console, 'log').mockReturnValue();
		jest.spyOn(console, 'warn').mockReturnValue();
		emit = {};
		bridge = {
			askStoryConflict: jest.fn(),
			backupStoryConflict: jest.fn().mockResolvedValue(undefined),
			deleteStory: jest.fn(),
			saveStoryHtml: jest.fn(),
			storyFileSynced: jest.fn(),
			storyFileUnreadable: jest.fn(),
			watchStoryFiles: jest.fn()
		};

		for (const name of [
			'onStoryDeleted',
			'onStoryFileChanged',
			'onStoryHtmlSaved',
			'onStoryRenamed'
		]) {
			bridge[name] = jest.fn(callback => {
				emit[name] = callback;
				return () => delete emit[name];
			});
		}

		(window as any).twineElectron = bridge;
		story = {
			...fakeStory(0),
			name: 'test',
			storyFormat: format.name,
			storyFormatVersion: format.version
		};
		story.passages = ['A', 'B'].map(name =>
			fakePassage({name, selected: false, story: story.id, text: `${name} text`})
		);
		story.startPassage = story.passages[0].id;
		state = [];
		dispatch({type: 'init', state: [story]});
		setStoryBaseline(story.id, {
			fileName: 'test.html',
			hash: html(story),
			html: html(story),
			passageIds: story.passages.map(({id}) => id)
		});
		({unmount} = render(
			<PrefsContext.Provider
				value={{
					dispatch: jest.fn(),
					prefs: fakePrefs({storyFormat: format})
				}}
			>
				<StoryFormatsContext.Provider
					value={{dispatch: jest.fn(), formats: [format]}}
				>
					<StoriesContext.Provider value={{dispatch, stories: state}}>
						<StoryFileSync />
					</StoriesContext.Provider>
				</StoryFormatsContext.Provider>
			</PrefsContext.Provider>
		));
	});

	afterEach(() => {
		unmount();
		delete (window as any).twineElectron;

		// Baselines last as long as the app does.

		deleteStoryBaseline(story.id);
	});

	it('asks to be told about changes once it can handle them', () => {
		expect(bridge.watchStoryFiles).toHaveBeenCalledTimes(1);
		expect(
			bridge.onStoryFileChanged.mock.invocationCallOrder[0]
		).toBeLessThan(bridge.watchStoryFiles.mock.invocationCallOrder[0]);
	});

	it('stops listening when unmounted', () => {
		unmount();
		expect(emit).toEqual({});
	});

	it('updates the story, records that it matches, and does not save', async () => {
		const onReload = jest.fn();
		const stop = onStoryReloaded(onReload);
		const changed = html(story).replace('A text', 'A in file');

		await changeFile({html: changed});
		stop();
		expect(texts()).toEqual(['A in file', 'B text']);
		expect(state[0].passages.map(({id}) => id)).toEqual(
			story.passages.map(({id}) => id)
		);
		expect(bridge.storyFileSynced.mock.calls).toEqual([
			[
				{
					fileName: 'test.html',
					generation: storyGeneration(story.id),
					hash: changed,
					storyId: story.id
				}
			]
		]);
		expect(storyBaseline(story.id)?.html).toBe(changed);
		expect(onReload.mock.calls).toEqual([[story.id]]);
		expect(bridge.saveStoryHtml).not.toHaveBeenCalled();
	});

	it('merges text still being typed, then saves with the new generation', async () => {
		const stop = registerPendingTextFlush(() => {
			if (state[0].passages[1].text !== 'typed') {
				dispatch({
					type: 'updatePassage',
					passageId: story.passages[1].id,
					props: {text: 'typed'},
					storyId: story.id
				});
			}
		});

		await changeFile({html: html(story).replace('A text', 'A in file')});
		stop();
		expect(texts()).toEqual(['A in file', 'typed']);

		// The save caused by what was typed is out of date, so it needs to have a
		// lower generation.

		const generation = storyGeneration(story.id);
		const saves = bridge.saveStoryHtml.mock.calls.map(
			([saved, , savedGeneration]) => [
				saved.passages[0].text,
				savedGeneration
			]
		);

		expect(saves).toHaveLength(2);
		expect(saves).toContainEqual(['A text', generation - 1]);
		expect(saves).toContainEqual(['A in file', generation]);
	});

	describe('when there are conflicts', () => {
		let changed: string;

		beforeEach(() => {
			changed = html(story)
				.replace('A text', 'A in file')
				.replace('B text', 'B in file');

			for (const {id, name} of story.passages) {
				dispatch({
					type: 'updatePassage',
					passageId: id,
					props: {text: `${name} in Twine`},
					storyId: story.id
				});
			}
		});

		it('asks about each, and backs up both versions before changing anything', async () => {
			bridge.askStoryConflict
				.mockResolvedValueOnce({applyToAll: false, side: 'file'})
				.mockResolvedValueOnce({applyToAll: false, side: 'twine'});
			bridge.backupStoryConflict.mockImplementation(async () => {
				expect(texts()).toEqual(['A in Twine', 'B in Twine']);
			});
			await changeFile({html: changed});
			expect(bridge.askStoryConflict.mock.calls).toEqual([
				[{fileName: 'test.html', name: 'A', type: 'passage'}],
				[{fileName: 'test.html', name: 'B', type: 'passage'}]
			]);
			expect(bridge.backupStoryConflict.mock.calls).toEqual([
				['test.html', expect.stringContaining('A in Twine'), changed]
			]);
			expect(texts()).toEqual(['A in file', 'B in Twine']);
		});

		it('asks once if the user wants the same answer for all', async () => {
			bridge.askStoryConflict.mockResolvedValue({
				applyToAll: true,
				side: 'file'
			});
			await changeFile({html: changed});
			expect(bridge.askStoryConflict).toHaveBeenCalledTimes(1);
			expect(texts()).toEqual(['A in file', 'B in file']);
		});

		it('changes nothing if backing up fails', async () => {
			jest.spyOn(console, 'error').mockReturnValue();
			bridge.askStoryConflict.mockResolvedValue({
				applyToAll: true,
				side: 'file'
			});
			bridge.backupStoryConflict.mockRejectedValue(new Error());
			await changeFile({html: changed});
			expect(texts()).toEqual(['A in Twine', 'B in Twine']);
			expect(bridge.storyFileSynced).not.toHaveBeenCalled();
		});

		describe('and something happens while asking', () => {
			let answer: (value: any) => void;

			beforeEach(async () => {
				bridge.askStoryConflict.mockReturnValueOnce(
					new Promise(resolve => (answer = resolve))
				);
				await changeFile({html: changed});
			});

			async function finishAnswer(value: any) {
				await act(async () => {
					answer(value);
					await settle();
				});
			}

			it('uses the newest version of the file, without asking the same thing', async () => {
				bridge.askStoryConflict.mockResolvedValueOnce({
					applyToAll: false,
					side: 'file'
				});

				const newest = changed.replace('B in file', 'B again');

				await changeFile({html: newest});
				await finishAnswer({applyToAll: false, side: 'file'});
				expect(bridge.askStoryConflict).toHaveBeenCalledTimes(2);
				expect(texts()).toEqual(['A in file', 'B again']);
				expect(bridge.storyFileSynced).toHaveBeenCalledTimes(1);
				expect(storyBaseline(story.id)?.html).toBe(newest);
			});

			it('asks again if what it asked about changed', async () => {
				bridge.askStoryConflict.mockResolvedValue({
					applyToAll: true,
					side: 'twine'
				});
				await changeFile({html: changed.replace('A in file', 'A again')});
				await finishAnswer({applyToAll: false, side: 'file'});
				expect(bridge.askStoryConflict).toHaveBeenCalledTimes(2);
				expect(texts()).toEqual(['A in Twine', 'B in Twine']);
			});

			it('drops the change if the story was saved since', async () => {
				emit.onStoryHtmlSaved(state[0], {
					fileName: 'test.html',
					generation: storyGeneration(story.id),
					hash: 'saved',
					html: html(state[0])
				});
				await finishAnswer({applyToAll: true, side: 'file'});
				expect(texts()).toEqual(['A in Twine', 'B in Twine']);
				expect(bridge.storyFileSynced).not.toHaveBeenCalled();
			});

			it('drops the change if the story was deleted', async () => {
				dispatch({type: 'deleteStory', storyId: story.id});
				emit.onStoryDeleted(story);
				await finishAnswer({applyToAll: true, side: 'file'});
				expect(state).toEqual([]);
			});

			it('uses the new file name if the story was renamed', async () => {
				const renamed = {...story, name: 'renamed'};

				bridge.onceStoryRenamed = jest.fn();
				bridge.renameStory = jest.fn();
				dispatch({
					type: 'updateStory',
					props: {name: 'renamed'},
					storyId: story.id
				});
				emit.onStoryRenamed(story, renamed);
				await finishAnswer({applyToAll: true, side: 'file'});
				expect(state[0].name).toBe('renamed');
				expect(texts()).toEqual(['A in file', 'B in file']);
				expect(bridge.storyFileSynced.mock.calls[0][0].fileName).toBe(
					storyFileName(renamed)
				);
			});
		});
	});

	it('ignores being told about the same change twice', async () => {
		const changed = html(story).replace('A text', 'A in file');

		await changeFile({html: changed});
		await changeFile({html: changed});
		expect(bridge.storyFileSynced).toHaveBeenCalledTimes(1);
	});

	it('ignores saves that were requested before merging', async () => {
		const changed = html(story).replace('A text', 'A in file');
		const generation = storyGeneration(story.id);

		await changeFile({html: changed});
		emit.onStoryHtmlSaved(story, {
			fileName: 'test.html',
			generation,
			hash: 'old',
			html: 'old'
		});
		expect(storyBaseline(story.id)?.html).toBe(changed);
	});

	it('reports a file that has no story in it', async () => {
		await changeFile({hash: 'bad-hash', html: 'bad'});
		expect(bridge.storyFileUnreadable.mock.calls).toEqual([
			['test.html', 'bad-hash']
		]);
		expect(texts()).toEqual(['A text', 'B text']);
	});

	it('adds a story from a new file', async () => {
		const added = {...fakeStory(), name: 'new'};

		added.storyFormat = format.name;
		added.storyFormatVersion = format.version;
		await changeFile({fileName: 'new.html', html: html(added)});
		expect(state.map(({name}) => name)).toEqual(['test', 'new']);
		expect(storyBaseline(state[1].id)?.fileName).toBe('new.html');
		expect(bridge.saveStoryHtml).not.toHaveBeenCalled();
	});

	it('ignores a new file containing a story with the same name as another', async () => {
		await changeFile({fileName: 'copy.html', html: html(story)});
		expect(state.length).toBe(1);
		expect(bridge.storyFileSynced).not.toHaveBeenCalled();
	});
});
