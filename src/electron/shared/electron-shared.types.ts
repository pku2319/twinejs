import {Story} from '../../store/stories/stories.types';

/**
 * A story file whose contents were changed by something other than Twine.
 */
export interface StoryFileChange {
	fileName: string;
	hash: string;
	html: string;
	mtime: Date;
}

/**
 * A story file as it was when Twine loaded it.
 */
export interface StoryFile {
	fileName: string;
	hash: string;
	htmlSource: string;
	mtime: Date;
}

/**
 * What Twine wrote to a story file.
 */
export interface SavedStoryFile {
	fileName: string;
	/**
	 * Generation that was passed when asking to save the story.
	 */
	generation: number;
	hash: string;
	html: string;
}

/**
 * Tells the main process that a file's contents have been merged into a story.
 */
export interface StoryFileSync {
	fileName: string;
	/**
	 * The story's generation after merging. Saves requested with a lower one are
	 * out of date, and won't be written.
	 */
	generation: number;
	hash: string;
	storyId: string;
}

/**
 * Something which was changed both in Twine and in a story file. This
 * corresponds to keys under `electron.storyConflict.message` in localizations.
 */
export type StoryConflictType =
	| 'passage'
	| 'passageDeletedInFile'
	| 'passageDeletedInTwine'
	| 'script'
	| 'startPassage'
	| 'storyFormat'
	| 'stylesheet'
	| 'tagColor'
	| 'tags';

export interface StoryConflictQuestion {
	fileName: string;
	/**
	 * Name of the passage or tag the conflict is about, if there is one.
	 */
	name?: string;
	type: StoryConflictType;
}

export interface StoryConflictAnswer {
	/**
	 * Should this answer be used for other conflicts in the same file?
	 */
	applyToAll: boolean;
	side: 'file' | 'twine';
}

export interface TwineElectronWindow extends Window {
	twineElectron?: {
		askStoryConflict(
			question: StoryConflictQuestion
		): Promise<StoryConflictAnswer>;
		backupStoryConflict(
			fileName: string,
			twineHtml: string,
			fileHtml: string
		): Promise<void>;
		deleteStory(story: Story): void;
		loadPrefs(): Promise<any>;
		loadStories(): Promise<any>;
		loadStoryFormats(): Promise<any>;
		onceStoryRenamed(callback: () => void): void;
		onStoryDeleted(callback: (story: Story) => void): () => void;
		onStoryFileChanged(callback: (change: StoryFileChange) => void): () => void;
		onStoryHtmlSaved(
			callback: (story: Story, file: SavedStoryFile) => void
		): () => void;
		onStoryRenamed(
			callback: (oldStory: Story, newStory: Story) => void
		): () => void;
		openHtmlWithScratchFile(data: string, filename: string): void;
		renameStory(oldStory: Story, newStory: Story): void;
		saveStoryHtml(story: Story, data: string, generation: number): void;
		saveJson(filename: string, data: any): void;
		storyFileSynced(sync: StoryFileSync): void;
		storyFileUnreadable(fileName: string, hash: string): void;
		watchStoryFiles(): void;
	};
}
