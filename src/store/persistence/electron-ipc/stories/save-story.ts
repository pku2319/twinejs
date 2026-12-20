import {TwineElectronWindow} from '../../../../electron/shared';
import {Story} from '../../../stories';
import {publishStory, publishStoryWithFormat} from '../../../../util/publish';
import {
	formatWithNameAndVersion,
	StoryFormatsState
} from '../../../story-formats';
import {getAppInfo} from '../../../../util/app-info';
import {fetchStoryFormatProperties} from '../../../../util/story-format/fetch-properties';
import {storyGeneration} from './story-baselines';

/**
 * Creates the HTML to save for a story, ideally in published form. If its format
 * can't be loaded, this contains story data only.
 */
export async function storyFileHtml(story: Story, formats: StoryFormatsState) {
	try {
		const format = formatWithNameAndVersion(
			formats,
			story.storyFormat,
			story.storyFormatVersion
		);
		const {source} =
			format.loadState === 'loaded'
				? format.properties
				: await fetchStoryFormatProperties(format.url);

		return publishStoryWithFormat(story, source, getAppInfo(), {
			startOptional: true
		});
	} catch (error) {
		console.warn(
			`Could not save full story (${
				(error as Error).message
			}). Trying to save story data only.`
		);
		return publishStory(story, getAppInfo(), {startOptional: true});
	}
}

/**
 * Sends an IPC message to save a story to disk, ideally in published form.
 */
export async function saveStory(story: Story, formats: StoryFormatsState) {
	const {twineElectron} = window as TwineElectronWindow;

	if (!twineElectron) {
		throw new Error('Electron bridge is not present on window.');
	}

	// This has to be read before doing anything asynchronous. If the story's file
	// is merged into it while we're waiting, this copy of it is out of date.

	const generation = storyGeneration(story.id);

	twineElectron.saveStoryHtml(
		story,
		await storyFileHtml(story, formats),
		generation
	);
}
