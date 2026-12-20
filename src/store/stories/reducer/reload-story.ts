import {StoriesState, Story} from '../stories.types';

export function reloadStory(state: StoriesState, story: Story): StoriesState {
	if (state.some(({id}) => id === story.id)) {
		return state.map(other => (other.id === story.id ? story : other));
	}

	return [...state, story];
}
