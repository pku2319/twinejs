import {TwineElectronWindow} from '../../../../electron/shared';
import {Story} from '../../../stories/stories.types';
import {importStories} from '../../../../util/import';
import {setStoryBaseline} from './story-baselines';

export async function load(): Promise<Story[]> {
	const {twineElectron} = window as TwineElectronWindow;

	if (!twineElectron) {
		throw new Error('Electron bridge is not present on window.');
	}

	const stories = await twineElectron.loadStories();

	if (stories && Array.isArray(stories)) {
		return stories.reduce((result, file) => {
			const story = importStories(file.htmlSource, file.mtime);

			if (story[0]) {
				// Remember what's in the file, so that we can merge changes made to it
				// outside of Twine.

				setStoryBaseline(story[0].id, {
					fileName: file.fileName,
					hash: file.hash,
					html: file.htmlSource,
					passageIds: story[0].passages.map(({id}) => id)
				});
				return [...result, story[0]];
			}

			console.warn('Could not hydrate story: ', file.htmlSource);
			return result;
		}, [] as Story[]);
	} else {
		console.warn('No stories to hydrate in Electron bridge');
	}

	return [];
}
