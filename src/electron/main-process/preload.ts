// Exposes a limited set of Electron modules to a renderer process. Because the
// renderer processes load remote content (e.g. story formats), they must be
// isolated.
//
// For now, we cannot use context isolation here because of jsonp. For jsonp
// loading to work, it expects a global property to be set--but because it
// crosses a context boundary, that global is in the wrong place. For now, we
// place a privileged jsonp function into renderer context.

import {contextBridge, ipcRenderer} from 'electron';
import type {
	SavedStoryFile,
	StoryConflictQuestion,
	StoryFileChange,
	StoryFileSync
} from '../shared';
import {Story} from '../../store/stories/stories.types';

/**
 * Listens to an event from the main process. This returns a function to stop
 * listening.
 */
function listen(channel: string, callback: (...args: any[]) => void) {
	const listener = (event: unknown, ...args: any[]) => callback(...args);

	ipcRenderer.on(channel, listener);
	return () => {
		ipcRenderer.removeListener(channel, listener);
	};
}

contextBridge.exposeInMainWorld('twineElectron', {
	askStoryConflict(question: StoryConflictQuestion) {
		return ipcRenderer.invoke('ask-story-conflict', question);
	},
	backupStoryConflict(fileName: string, twineHtml: string, fileHtml: string) {
		return ipcRenderer.invoke(
			'backup-story-conflict',
			fileName,
			twineHtml,
			fileHtml
		);
	},
	deleteStory(story: Story) {
		ipcRenderer.send('delete-story', story);
	},
	loadPrefs() {
		return ipcRenderer.invoke('load-prefs');
	},
	loadStories() {
		return ipcRenderer.invoke('load-stories');
	},
	loadStoryFormats() {
		return ipcRenderer.invoke('load-story-formats');
	},
	onceStoryRenamed(callback: () => void): void {
		ipcRenderer.once('story-renamed', callback);
	},
	onStoryDeleted(callback: (story: Story) => void) {
		return listen('story-deleted', callback);
	},
	onStoryFileChanged(callback: (change: StoryFileChange) => void) {
		return listen('story-file-changed', callback);
	},
	onStoryHtmlSaved(callback: (story: Story, file: SavedStoryFile) => void) {
		return listen('story-html-saved', callback);
	},
	onStoryRenamed(callback: (oldStory: Story, newStory: Story) => void) {
		return listen('story-renamed', callback);
	},
	openHtmlWithScratchFile(data: string, filename: string) {
		ipcRenderer.send('open-html-with-scratch-file', data, filename);
	},
	renameStory(oldStory: Story, newStory: Story) {
		ipcRenderer.send('rename-story', oldStory, newStory);
	},
	saveJson(filename: string, data: any) {
		ipcRenderer.send('save-json', filename, data);
	},
	saveStoryHtml(story: Story, data: string, generation: number) {
		ipcRenderer.send('save-story-html', story, data, generation);
	},
	storyFileSynced(sync: StoryFileSync) {
		ipcRenderer.send('story-file-synced', sync);
	},
	storyFileUnreadable(fileName: string, hash: string) {
		ipcRenderer.send('story-file-unreadable', fileName, hash);
	},
	watchStoryFiles() {
		ipcRenderer.send('watch-story-files');
	}
});
