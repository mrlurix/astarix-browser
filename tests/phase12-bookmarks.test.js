const test = require('node:test');
const assert = require('node:assert/strict');
const bm = require('../lib/bookmarks');

test('bookmark update validates URL and prevents duplicates', () => {
  const list = bm.normalizeBookmarks([
    { url: 'https://a.com', title: 'A', folderPath: ['Bookmarks bar'] },
    { url: 'https://b.com', title: 'B', folderPath: ['Bookmarks bar'] },
  ]);
  const dup = bm.updateBookmark(list, 'https://a.com', { url: 'https://b.com' });
  assert.equal(dup.error, 'A bookmark with this URL already exists');
  const bad = bm.updateBookmark(list, 'https://a.com', { url: 'javascript:alert(1)' });
  assert.equal(bad.error, 'Invalid bookmark');
  const ok = bm.updateBookmark(list, 'https://a.com', { title: 'A2', url: 'https://a2.com', folderPath: ['Work'] });
  assert.equal(ok.ok, true);
  assert.equal(ok.bookmarks[0].url, 'https://a2.com/');
  assert.deepEqual(ok.bookmarks[0].folderPath, ['Work']);
});

test('bookmark move/reorder/folder operations preserve data', () => {
  const list = bm.normalizeBookmarks([
    { url: 'https://one.com', title: 'One', folderPath: ['Bookmarks bar'] },
    { url: 'https://two.com', title: 'Two', folderPath: ['Work'] },
    { url: 'https://three.com', title: 'Three', folderPath: ['Work'] },
  ]);
  const moved = bm.moveBookmark(list, 'https://one.com', ['Work']);
  assert.equal(moved.ok, true);
  assert.deepEqual(moved.bookmarks.find(b => b.url === 'https://one.com/').folderPath, ['Work']);

  const reordered = bm.reorderBookmarks(moved.bookmarks, 'https://three.com/', 'https://one.com/', 'before');
  assert.equal(reordered.ok, true);
  const workUrls = reordered.bookmarks.filter(b => b.folderPath.join('/') === 'Work').map(b => b.url);
  assert.deepEqual(workUrls, ['https://two.com/', 'https://three.com/', 'https://one.com/']);

  const renamed = bm.renameFolder(reordered.bookmarks, ['Work'], 'Projects');
  assert.equal(renamed.ok, true);
  assert.ok(renamed.bookmarks.every(b => b.folderPath[0] !== 'Work'));

  const deleted = bm.deleteFolder(renamed.bookmarks, ['Projects'], 'move-to-parent');
  assert.equal(deleted.ok, true);
  assert.ok(deleted.bookmarks.every(b => b.folderPath.join('/') === 'Bookmarks bar'));
});

test('bookmark folder delete can remove bookmarks safely when requested', () => {
  const list = bm.normalizeBookmarks([
    { url: 'https://keep.com', title: 'Keep', folderPath: ['Bookmarks bar'] },
    { url: 'https://drop.com', title: 'Drop', folderPath: ['Temp'] },
  ]);
  const result = bm.deleteFolder(list, ['Temp'], 'delete-bookmarks');
  assert.equal(result.ok, true);
  assert.equal(result.bookmarks.length, 1);
  assert.equal(result.bookmarks[0].url, 'https://keep.com/');
});
