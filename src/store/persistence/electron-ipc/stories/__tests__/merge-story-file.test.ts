import {fakePassage, fakeStory} from '../../../../../test-util';
import {publishStory} from '../../../../../util/publish';
import {Passage, Story} from '../../../../stories';
import {mergeStoryFile, parseStoryFile} from '../merge-story-file';
import {StoryConflict, StoryConflictSide} from '../merge-story';

const appInfo = {name: 'Twine', version: '1'};

// These use actual HTML, and change it in the way that an external program would.

describe('mergeStoryFile()', () => {
	let base: Story;
	let baseHtml: string;
	let twine: Story;

	function addPassage(name: string, props: Partial<Passage> = {}) {
		return fakePassage({
			id: `id-${name}`,
			left: 10,
			name,
			selected: false,
			story: 'story-id',
			tags: [],
			text: `${name} text`,
			top: 20,
			...props
		});
	}

	function passageHtml(pid: number, name: string, text: string, tags = '') {
		return `<tw-passagedata pid="${pid}" name="${name}" tags="${tags}" position="0,0" size="100,100">${text}</tw-passagedata>`;
	}

	function merge(
		fileHtml: string,
		resolve?: (conflict: StoryConflict) => StoryConflictSide | undefined
	) {
		return mergeStoryFile(
			{
				fileName: 'test.html',
				hash: '',
				html: baseHtml,
				passageIds: base.passages.map(({id}) => id)
			},
			twine,
			parseStoryFile(fileHtml, new Date(2000, 1, 1))!,
			resolve
		);
	}

	function update(id: string, props: Partial<Passage>) {
		twine = {
			...twine,
			passages: twine.passages.map(p => (p.id === id ? {...p, ...props} : p))
		};
	}

	function removeFromTwine(id: string) {
		twine = {...twine, passages: twine.passages.filter(p => p.id !== id)};
	}

	function removeFromHtml(html: string, name: string) {
		return html.replace(
			new RegExp(`<tw-passagedata pid="\\d+" name="${name}".*?</tw-passagedata>`),
			''
		);
	}

	function summary({passages}: Story) {
		return Object.fromEntries(passages.map(({id, name, text}) => [id, [name, text]]));
	}

	beforeEach(() => {
		jest.spyOn(console, 'log').mockReturnValue();
		jest.spyOn(console, 'warn').mockReturnValue();
		base = {
			...fakeStory(0),
			id: 'story-id',
			lastUpdate: new Date(1990, 1, 1),
			name: 'Test',
			passages: ['A', 'B', 'C', 'D'].map(name => addPassage(name)),
			script: 'base script',
			startPassage: 'id-A',
			stylesheet: 'base stylesheet',
			tagColors: {one: 'red'},
			tags: ['base-tag'],
			zoom: 1
		};
		baseHtml = publishStory(base, appInfo);
		twine = base;
	});

	it('changes nothing if neither side changed', () => {
		const result = merge(baseHtml);

		expect(result.story).toEqual(twine);
		expect(result.conflicts).toEqual([]);
		expect(result.differsFromFile).toBe(false);
		expect(result.differsFromTwine).toBe(false);
		expect(result.passageIds).toEqual(['id-A', 'id-B', 'id-C', 'id-D']);
	});

	describe('passage text, name and tags', () => {
		it('takes changes made only in the file', () => {
			const result = merge(
				baseHtml
					.replace('A text', 'A changed')
					.replace('name="B" tags=""', 'name="B" tags="x y"')
			);

			expect(result.story.passages).toEqual([
				{...base.passages[0], text: 'A changed'},
				{...base.passages[1], tags: ['x', 'y']},
				base.passages[2],
				base.passages[3]
			]);
			expect(result.conflicts).toEqual([]);
			expect(result.differsFromFile).toBe(false);
			expect(result.differsFromTwine).toBe(true);
			expect(result.story.lastUpdate).toEqual(new Date(2000, 1, 1));
		});

		it('keeps changes made only in Twine', () => {
			update('id-A', {text: 'A changed'});

			const result = merge(baseHtml);

			expect(result.story).toEqual(twine);
			expect(result.conflicts).toEqual([]);
			expect(result.differsFromFile).toBe(true);
			expect(result.differsFromTwine).toBe(false);
		});

		it('combines changes to different passages', () => {
			update('id-A', {text: 'A in Twine'});

			const result = merge(baseHtml.replace('B text', 'B in file'));

			expect(summary(result.story)).toEqual({
				'id-A': ['A', 'A in Twine'],
				'id-B': ['B', 'B in file'],
				'id-C': ['C', 'C text'],
				'id-D': ['D', 'D text']
			});
			expect(result.conflicts).toEqual([]);
			expect(result.differsFromFile).toBe(true);
			expect(result.differsFromTwine).toBe(true);
		});

		it('combines changes to different properties of the same passage', () => {
			update('id-A', {left: 500, tags: ['twine']});

			const result = merge(baseHtml.replace('A text', 'A in file'));

			expect(result.story.passages[0]).toEqual({
				...base.passages[0],
				left: 500,
				tags: ['twine'],
				text: 'A in file'
			});
			expect(result.conflicts).toEqual([]);
		});

		it("isn't a conflict if both sides made the same change", () => {
			update('id-A', {text: 'same'});

			const result = merge(baseHtml.replace('A text', 'same'));

			expect(result.conflicts).toEqual([]);
			expect(result.differsFromFile).toBe(false);
			expect(result.differsFromTwine).toBe(false);
		});

		it('is a conflict if both sides made different changes', () => {
			const fileHtml = baseHtml
				.replace('A text', 'A in file')
				.replace('B text', 'B in file');

			update('id-A', {text: 'A in Twine'});

			const unresolved = merge(fileHtml);

			expect(unresolved.conflicts).toEqual([
				{key: expect.any(String), name: 'A', type: 'passage'}
			]);

			const keepTwine = merge(fileHtml, () => 'twine').story;
			const useFile = merge(fileHtml, () => 'file').story;

			expect(keepTwine.passages[0].text).toBe('A in Twine');
			expect(keepTwine.passages[1].text).toBe('B in file');
			expect(useFile.passages[0].text).toBe('A in file');
			expect(useFile.passages[1].text).toBe('B in file');
		});

		it('asks once about a passage with several conflicting properties', () => {
			update('id-A', {name: 'A in Twine', text: 'A in Twine'});

			const fileHtml = baseHtml
				.replace('name="A"', 'name="A in file"')
				.replace('A text', 'A in file');

			expect(merge(fileHtml).conflicts.length).toBe(1);
			expect(summary(merge(fileHtml, () => 'file').story)['id-A']).toEqual([
				'A in file',
				'A in file'
			]);
		});

		it('gives a conflict the same key only if values are the same', () => {
			const fileHtml = baseHtml.replace('A text', 'A in file');

			update('id-A', {text: 'A in Twine'});

			const {key} = merge(fileHtml).conflicts[0];

			expect(merge(fileHtml).conflicts[0].key).toBe(key);
			expect(
				merge(fileHtml.replace('A in file', 'again')).conflicts[0].key
			).not.toBe(key);
			update('id-A', {text: 'another'});
			expect(merge(fileHtml).conflicts[0].key).not.toBe(key);
		});

		it("keeps properties that aren't in the file", () => {
			update('id-A', {highlighted: true, selected: true});
			twine = {...twine, selected: true, snapToGrid: !twine.snapToGrid};

			const {story} = merge(baseHtml.replace('A text', 'A in file'));

			expect(story.passages[0]).toEqual(
				expect.objectContaining({highlighted: true, selected: true})
			);
			expect(story.selected).toBe(true);
			expect(story.snapToGrid).toBe(twine.snapToGrid);
		});
	});

	describe('passage positions', () => {
		const moveInFile = () =>
			baseHtml.replace(/(name="A".*?position=)"[^"]+"/, '$1"70,80"');

		it('takes a move made only in the file', () =>
			expect(merge(moveInFile()).story.passages[0]).toEqual({
				...base.passages[0],
				left: 70,
				top: 80
			}));

		it("uses Twine's if both sides moved it, without asking", () => {
			update('id-A', {left: 999});

			const result = merge(moveInFile());

			expect(result.story.passages[0]).toEqual({...base.passages[0], left: 999});
			expect(result.conflicts).toEqual([]);
		});
	});

	describe('renames', () => {
		it('keeps the ID of a passage renamed in the file', () => {
			const result = merge(baseHtml.replace('name="B"', 'name="Renamed"'));

			expect(summary(result.story)['id-B']).toEqual(['Renamed', 'B text']);
			expect(result.story.passages.length).toBe(4);
		});

		it('keeps the ID if its text was changed too', () => {
			const result = merge(
				baseHtml
					.replace('name="B"', 'name="Renamed"')
					.replace('B text', 'changed')
			);

			expect(summary(result.story)['id-B']).toEqual(['Renamed', 'changed']);
		});

		it('applies a change in the file to a passage renamed in Twine', () => {
			update('id-B', {name: 'Renamed'});

			const result = merge(baseHtml.replace('B text', 'changed'));

			expect(summary(result.story)['id-B']).toEqual(['Renamed', 'changed']);
			expect(result.conflicts).toEqual([]);
		});

		it('matches by pid when there are gaps', () => {
			const result = merge(
				removeFromHtml(baseHtml, 'B').replace('name="D"', 'name="Renamed"')
			);

			expect(summary(result.story)).toEqual({
				'id-A': ['A', 'A text'],
				'id-C': ['C', 'C text'],
				'id-D': ['Renamed', 'D text']
			});
		});

		it('matches by name when passages are renumbered', () => {
			const result = merge(
				baseHtml
					.replace('pid="1"', 'pid="9"')
					.replace('pid="2"', 'pid="1"')
					.replace('pid="9"', 'pid="2"')
					.replace('A text', 'changed')
			);

			expect(summary(result.story)['id-A']).toEqual(['A', 'changed']);
			expect(summary(result.story)['id-B']).toEqual(['B', 'B text']);
			expect(result.passageIds.slice(0, 2)).toEqual(['id-A', 'id-B']);
		});
	});

	describe('added passages', () => {
		const addToFile = (html: string) =>
			baseHtml.replace('</tw-storydata>', html + '</tw-storydata>');

		it('adds a passage from the file with a new ID', () => {
			const result = merge(addToFile(passageHtml(5, 'E', 'E text')));
			const added = result.story.passages[4];

			expect(added).toEqual(
				expect.objectContaining({name: 'E', story: 'story-id', text: 'E text'})
			);
			expect(result.passageIds[4]).toBe(added.id);
			expect(result.differsFromFile).toBe(false);
		});

		it('keeps a passage added in Twine', () => {
			twine = {...twine, passages: [...twine.passages, addPassage('E')]};

			const result = merge(baseHtml);

			expect(result.story.passages.length).toBe(5);
			expect(result.differsFromFile).toBe(true);
		});

		it("keeps both and renames the file's if they have the same name", () => {
			twine = {...twine, passages: [...twine.passages, addPassage('E')]};

			const result = merge(addToFile(passageHtml(5, 'E', 'different')));

			expect(result.story.passages.slice(4).map(p => [p.name, p.text])).toEqual([
				['E', 'E text'],
				['E 1', 'different']
			]);
			expect(result.conflicts).toEqual([]);
			expect(result.differsFromFile).toBe(true);
		});

		it('keeps one if they are the same', () => {
			twine = {...twine, passages: [...twine.passages, addPassage('E')]};

			const result = merge(addToFile(passageHtml(5, 'E', 'E text')));

			expect(result.story.passages.length).toBe(5);
			expect(result.passageIds[4]).toBe('id-E');
		});

		it("renames the file's if it has the new name of a passage renamed in Twine", () => {
			update('id-B', {name: 'E'});

			const result = merge(addToFile(passageHtml(5, 'E', 'different')));

			expect(result.story.passages.map(({name}) => name)).toEqual([
				'A',
				'E',
				'C',
				'D',
				'E 1'
			]);
		});

		it('renames the second of two passages with the same name in the file', () => {
			const names = merge(
				addToFile(passageHtml(5, 'E', '1') + passageHtml(6, 'E', '2'))
			).story.passages.map(({name}) => name);

			expect(names).toEqual(['A', 'B', 'C', 'D', 'E', 'E 1']);
		});
	});

	describe('deleted passages', () => {
		it('deletes a passage missing from the file', () => {
			const result = merge(removeFromHtml(baseHtml, 'B'));

			expect(Object.keys(summary(result.story))).toEqual([
				'id-A',
				'id-C',
				'id-D'
			]);
			expect(result.differsFromFile).toBe(false);
		});

		it('deletes it even if it was moved in Twine', () => {
			update('id-B', {left: 999});

			const result = merge(removeFromHtml(baseHtml, 'B'));

			expect(result.story.passages.length).toBe(3);
			expect(result.conflicts).toEqual([]);
		});

		it("doesn't bring back a passage deleted in Twine", () => {
			removeFromTwine('id-B');

			const result = merge(baseHtml.replace('A text', 'changed'));

			expect(result.story.passages.length).toBe(3);
			expect(result.passageIds).toEqual(['id-A', 'id-B', 'id-C', 'id-D']);
			expect(result.differsFromFile).toBe(true);
			expect(result.conflicts).toEqual([]);
		});

		it('is a conflict if deleted in the file and edited in Twine', () => {
			const fileHtml = removeFromHtml(baseHtml, 'B');

			update('id-B', {text: 'edited'});
			expect(merge(fileHtml).conflicts).toEqual([
				{key: expect.any(String), name: 'B', type: 'passageDeletedInFile'}
			]);
			expect(summary(merge(fileHtml, () => 'twine').story)['id-B']).toEqual([
				'B',
				'edited'
			]);
			expect(merge(fileHtml, () => 'file').story.passages.length).toBe(3);
		});

		it('is a conflict if deleted in Twine and edited in the file', () => {
			const fileHtml = baseHtml.replace('B text', 'edited');

			removeFromTwine('id-B');
			expect(merge(fileHtml).conflicts).toEqual([
				{key: expect.any(String), name: 'B', type: 'passageDeletedInTwine'}
			]);
			expect(merge(fileHtml, () => 'twine').story.passages.length).toBe(3);
			expect(summary(merge(fileHtml, () => 'file').story)['id-B']).toEqual([
				'B',
				'edited'
			]);
		});

		it('is fine if both sides deleted it', () => {
			removeFromTwine('id-B');

			const result = merge(removeFromHtml(baseHtml, 'B'));

			expect(result.story.passages.length).toBe(3);
			expect(result.conflicts).toEqual([]);
			expect(result.differsFromFile).toBe(false);
		});
	});

	describe('the start passage', () => {
		it('is translated from the file', () => {
			const result = merge(
				baseHtml.replace('startnode="1"', 'startnode="3"')
			);

			expect(result.story.startPassage).toBe('id-C');
		});

		it('can be a passage added in the file', () => {
			const result = merge(
				baseHtml
					.replace('startnode="1"', 'startnode="7"')
					.replace('</tw-storydata>', passageHtml(7, 'E', '') + '</tw-storydata>')
			);

			expect(result.story.startPassage).toBe(result.story.passages[4].id);
		});

		it('is a conflict if set to different passages', () => {
			const fileHtml = baseHtml.replace('startnode="1"', 'startnode="3"');

			twine = {...twine, startPassage: 'id-B'};
			expect(merge(fileHtml).conflicts).toEqual([
				{key: expect.any(String), name: undefined, type: 'startPassage'}
			]);
			expect(merge(fileHtml, () => 'twine').story.startPassage).toBe('id-B');
			expect(merge(fileHtml, () => 'file').story.startPassage).toBe('id-C');
		});

		it("never refers to a passage that's been deleted", () => {
			twine = {...twine, startPassage: 'id-B'};
			expect(merge(removeFromHtml(baseHtml, 'B')).story.startPassage).toBe(
				'id-A'
			);
		});
	});

	describe.each([
		['script', 'base script', 'script'],
		['stylesheet', 'base stylesheet', 'stylesheet']
	])("the story's %s", (type, original, prop) => {
		const key = prop as 'script' | 'stylesheet';

		it('takes a change made only in the file', () =>
			expect(merge(baseHtml.replace(original, 'in file')).story[key]).toBe(
				'in file'
			));

		it('is a conflict if changed on both sides', () => {
			const fileHtml = baseHtml.replace(original, 'in file');

			twine = {...twine, [key]: 'in Twine'};
			expect(merge(fileHtml).conflicts).toEqual([
				{key: expect.any(String), name: undefined, type}
			]);
			expect(merge(fileHtml, () => 'twine').story[key]).toBe('in Twine');
			expect(merge(fileHtml, () => 'file').story[key]).toBe('in file');
		});
	});

	it('merges story tags, formats and zoom', () => {
		const fileHtml = baseHtml
			.replace('tags="base-tag"', 'tags="in-file"')
			.replace(/format="[^"]*"/, 'format="New"')
			.replace('zoom="1"', 'zoom="0.5"');
		const {conflicts, story} = merge(fileHtml);

		expect(conflicts).toEqual([]);
		expect(story).toEqual(
			expect.objectContaining({storyFormat: 'New', tags: ['in-file'], zoom: 0.5})
		);
		twine = {...twine, storyFormat: 'Other', tags: ['in-twine'], zoom: 0.3};
		expect(merge(fileHtml).conflicts.map(({type}) => type).sort()).toEqual([
			'storyFormat',
			'tags'
		]);
		expect(merge(fileHtml, () => 'file').story).toEqual(
			expect.objectContaining({storyFormat: 'New', tags: ['in-file'], zoom: 0.3})
		);
	});

	it('merges tag colors one tag at a time', () => {
		const fileHtml = baseHtml.replace(
			'<tw-tag name="one" color="red"></tw-tag>',
			'<tw-tag name="one" color="blue"></tw-tag><tw-tag name="two" color="green"></tw-tag>'
		);

		twine = {...twine, tagColors: {one: 'red', three: 'purple'}};

		const result = merge(fileHtml);

		expect(result.conflicts).toEqual([]);
		expect(result.story.tagColors).toEqual({
			one: 'blue',
			three: 'purple',
			two: 'green'
		});
		twine = {...twine, tagColors: {one: 'orange'}};
		expect(merge(fileHtml).conflicts).toEqual([
			{key: expect.any(String), name: 'one', type: 'tagColor'}
		]);
	});

	it("ignores a change to the story's name, and puts it back", () => {
		const result = merge(baseHtml.replace('name="Test"', 'name="Changed"'));

		expect(result.story.name).toBe('Test');
		expect(result.differsFromFile).toBe(true);
		expect(result.differsFromTwine).toBe(false);
	});

	it("doesn't change its arguments", () => {
		const before = JSON.stringify(twine);

		merge(baseHtml.replace('A text', 'changed'));
		expect(JSON.stringify(twine)).toBe(before);
	});
});
