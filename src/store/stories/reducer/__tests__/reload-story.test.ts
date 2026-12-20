import {fakeStory} from '../../../../test-util';
import {reducer} from '..';

describe('Story reducer reloadStory action handler', () => {
	it('replaces the story with the same ID', () => {
		const state = [fakeStory(), fakeStory(), fakeStory()];
		const story = {...fakeStory(), id: state[1].id};

		expect(reducer(state, {type: 'reloadStory', story})).toEqual([
			state[0],
			story,
			state[2]
		]);
	});

	it("adds the story if there isn't one with the same ID", () => {
		const state = [fakeStory()];
		const story = fakeStory();

		expect(reducer(state, {type: 'reloadStory', story})).toEqual([
			state[0],
			story
		]);
	});
});
