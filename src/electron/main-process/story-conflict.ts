import {BrowserWindow, dialog} from 'electron';
import type {WebContents} from 'electron';
import {i18n} from './locales';
import {StoryConflictAnswer, StoryConflictQuestion} from '../shared';

/**
 * Asks the user which version to use of something that was changed both in Twine
 * and in a story file. The dialog is attached to the window that asked, so that
 * the story can't be edited while it's open.
 */
export async function askStoryConflict(
	sender: WebContents,
	{fileName, name, type}: StoryConflictQuestion
): Promise<StoryConflictAnswer> {
	const options = {
		buttons: [
			i18n.t('electron.storyConflict.useFile'),
			i18n.t('electron.storyConflict.keepTwine')
		],
		// Pressing Escape keeps what the user can already see in Twine.
		cancelId: 1,
		checkboxLabel: i18n.t('electron.storyConflict.applyToAll'),
		defaultId: 1,
		detail: i18n.t('electron.storyConflict.detail'),
		message: i18n.t(`electron.storyConflict.message.${type}`, {fileName, name}),
		type: 'question' as const
	};
	const window = BrowserWindow.fromWebContents(sender);
	const {checkboxChecked, response} = window
		? await dialog.showMessageBox(window, options)
		: await dialog.showMessageBox(options);

	return {applyToAll: checkboxChecked, side: response === 0 ? 'file' : 'twine'};
}
