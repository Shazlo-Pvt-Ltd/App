// The Maestro flows look inside a view ("childOf"). On Android a view that has only a testID and
// colours is drawn beside its children, not around them, so the flow finds nothing in it.
// collapsable={false} keeps them inside.
const { readdirSync, readFileSync } = require('fs');
const { join } = require('path');

const files = (dir, ending) =>
  readdirSync(dir, { recursive: true }).filter(name => ending.test(name)).map(name => readFileSync(join(dir, name), 'utf8'));

const flows = files(join(__dirname, '../.maestro'), /\.yaml$/);
const parents = new Set(flows.flatMap(flow => [...flow.matchAll(/childOf:\s+id: (\S+)/g)].map(match => match[1])));
const source = files(join(__dirname, '../src'), /\.(jsx?|tsx?)$/).join('\n');

test('the flows look inside some views', () => expect(parents.size).toBeGreaterThan(0));

test.each([...parents])('%s keeps its children inside it on Android', id => {
  const tags = source.match(new RegExp(`<View[^>]*testID="${id}"[^>]*>`, 'g'));
  expect(tags).toHaveLength(1);
  expect(tags[0]).toContain('collapsable={false}');
});
