import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, symlink, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';

test('writing lists published entries in source order without dates, renders math, and omits drafts', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'rodrigo-writing-'));
  try {
    for (const directory of ['scripts', 'content', 'assets', 'images', 'files']) await cp(directory, join(fixture, directory), { recursive: true });
    await cp('package.json', join(fixture, 'package.json'));
    await cp('googled30e596fcfa9f1b5.html', join(fixture, 'googled30e596fcfa9f1b5.html'));
    await symlink(resolve('node_modules'), join(fixture, 'node_modules'));
    await mkdir(join(fixture, 'content/writing'), { recursive: true });
    await writeFile(join(fixture, 'content/writing.json'), JSON.stringify([
      { slug: 'public-note', title: 'A public note', description: 'Test mathematical writing.', date: '2026-10-23', tags: ['Mathematics'], status: 'published' },
      { slug: 'private-draft', title: 'PRIVATE_DRAFT_MARKER', status: 'draft' },
      { slug: 'another-note', title: 'Another note', description: 'A more recent note.', date: '2026-10-24', status: 'published' }
    ]));
    await writeFile(join(fixture, 'content/writing/public-note.md'), 'An inline equation $x^2$ and a displayed equation:\n\n$$\nx^2 + y^2 = z^2\n$$\n\n```python\nprint("$not_math$")\n```\n');
    await writeFile(join(fixture, 'content/writing/private-draft.md'), 'PRIVATE_DRAFT_MARKER');
    await writeFile(join(fixture, 'content/writing/another-note.md'), 'A second public article.');
    execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: fixture, stdio: 'pipe' });
    execFileSync(process.execPath, ['scripts/check.mjs'], { cwd: fixture, stdio: 'pipe' });
    assert.equal(await readFile(join(fixture, 'dist/googled30e596fcfa9f1b5.html'), 'utf8'), await readFile('googled30e596fcfa9f1b5.html', 'utf8'));
    const homepage = await readFile(join(fixture, 'dist/index.html'), 'utf8');
    const structured = JSON.parse(homepage.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
    assert.equal(structured['@type'], 'ProfilePage');
    assert.equal(structured.mainEntity.name, 'Rodrigo Andrade');
    assert.match(homepage, /<title>Rodrigo Andrade \| Robotics &amp; Engineering<\/title>/);
    const list = await readFile(join(fixture, 'dist/writing/index.html'), 'utf8');
    const article = await readFile(join(fixture, 'dist/writing/public-note/index.html'), 'utf8');
    const sitemap = await readFile(join(fixture, 'dist/sitemap.xml'), 'utf8');
    assert.match(list, /A public note[\s\S]*Another note/);
    for (const output of [list, article]) assert.doesNotMatch(output, /<time\b|2026-10-2[34]/);
    assert.match(article, /class="katex"/);
    assert.match(article, /class="katex-display"/);
    assert.match(article, /\$not_math\$/);
    assert.match(sitemap, /\/writing\/public-note\//);
    for (const output of [list, article, sitemap]) assert.doesNotMatch(output, /PRIVATE_DRAFT_MARKER|private-draft/);
    await assert.rejects(readFile(join(fixture, 'dist/writing/private-draft/index.html')));
    await assert.rejects(readFile(join(fixture, 'dist/content/writing/private-draft.md')));

    await writeFile(join(fixture, 'content/writing.json'), JSON.stringify([{ slug: '../outside', status: 'published' }]));
    assert.throws(() => execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: fixture, stdio: 'pipe' }));
    await writeFile(join(fixture, 'content/writing.json'), JSON.stringify([{ slug: 'invalid-status', status: 'publised' }]));
    assert.throws(() => execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: fixture, stdio: 'pipe' }));
  } finally { await rm(fixture, { recursive: true, force: true }); }
});
