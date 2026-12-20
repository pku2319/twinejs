import {BrowserWindow, dialog} from 'electron';
import {askStoryConflict} from '../story-conflict';

describe('askStoryConflict()', () => {
	const fromWebContentsMock = jest.fn();
	const showMessageBoxMock = dialog.showMessageBox as jest.Mock;
	const sender = {} as any;

	beforeEach(() => {
		(BrowserWindow as any).fromWebContents = fromWebContentsMock;
		fromWebContentsMock.mockReturnValue('mock-window');
		showMessageBoxMock.mockResolvedValue({checkboxChecked: false, response: 1});
	});

	it('shows a dialog attached to the window that asked', async () => {
		await askStoryConflict(sender, {fileName: 'a.html', type: 'script'});
		expect(fromWebContentsMock).toHaveBeenCalledWith(sender);
		expect(showMessageBoxMock.mock.calls).toEqual([
			[
				'mock-window',
				expect.objectContaining({
					buttons: [
						'electron.storyConflict.useFile',
						'electron.storyConflict.keepTwine'
					],
					cancelId: 1,
					message: 'electron.storyConflict.message.script'
				})
			]
		]);
	});

	it.each([
		[0, false, {applyToAll: false, side: 'file'}],
		[1, true, {applyToAll: true, side: 'twine'}]
	])(
		'when button %s is chosen and the checkbox is %s, resolves to %j',
		async (response, checkboxChecked, expected) => {
			showMessageBoxMock.mockResolvedValue({checkboxChecked, response});
			expect(
				await askStoryConflict(sender, {fileName: 'a.html', type: 'script'})
			).toEqual(expected);
		}
	);
});
