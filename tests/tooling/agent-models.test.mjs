import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const agentsDir = path.join(repositoryRoot, 'src/agents');

// Política única do harness: todos os agentes usam o mesmo modelo base e a
// variante acompanha o teto de complexidade do papel. leafs (luther/auditor)
// não passam pela allow-list do Provisioner Core; o frontmatter é a fonte
// executável do modelo deles.
const EXPECTED_MODELS = {
  skipper: 'opencode-go/deepseek-v4.1-flash#max',
  rico: 'opencode-go/deepseek-v4.1-flash#high',
  recruta: 'opencode-go/deepseek-v4.1-flash#high',
  kowalski: 'opencode-go/deepseek-v4.1-flash#high',
  luther: 'opencode-go/deepseek-v4.1-flash#high',
  auditor: 'opencode-go/deepseek-v4.1-flash#low',
};

function frontmatter(content) {
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(match, 'perfil deve ter frontmatter delimitado por ---');
  return match[1];
}

function modelFromFrontmatter(content) {
  const match = frontmatter(content).match(/^model:\s*(\S+)\s*$/m);
  assert.ok(match, 'frontmatter deve declarar model');
  return match[1];
}

for (const [agent, expected] of Object.entries(EXPECTED_MODELS)) {
  test(`perfil ${agent} usa ${expected}`, async () => {
    const content = await readFile(path.join(agentsDir, `${agent}.md`), 'utf8');
    assert.equal(modelFromFrontmatter(content), expected);
  });
}
