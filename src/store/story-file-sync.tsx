import * as React from 'react';
import {TwineElectronWindow} from '../electron/shared';
import {syncStoryFiles} from './persistence/electron-ipc/stories/sync-story-files';
import {StoriesState, useStoriesContext} from './stories';
import {useStoryFormatsContext} from './story-formats';
import {useStoriesRepair} from './use-stories-repair';

/**
 * Updates stories in state when their files are changed by something other than
 * Twine. This does nothing in browsers, where stories aren't saved to files. It
 * should only be mounted once stories have been loaded.
 */
export const StoryFileSync: React.FC = () => {
	const {dispatch} = useStoriesContext();
	const {formats} = useStoryFormatsContext();
	const repairStories = useStoriesRepair();

	// This is a ref so that we only start once, but always use current values.

	const store = React.useRef({dispatch, formats, repairStories});

	store.current = {dispatch, formats, repairStories};

	React.useEffect(() => {
		const {twineElectron} = window as TwineElectronWindow;

		if (!twineElectron) {
			return;
		}

		return syncStoryFiles(twineElectron, {
			dispatch: action => store.current.dispatch(action),
			formats: () => store.current.formats,
			repairStories: () => store.current.repairStories(),
			stories() {
				let result: StoriesState = [];

				store.current.dispatch((_, getState) => {
					result = getState();
				});
				return result;
			}
		});
	}, []);

	return null;
};
