/** 公開経路の構成契約。通信・デプロイは実行しない。 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const folder=new URL('../.github/workflows/',import.meta.url);
const names=readdirSync(folder).filter(n=>/\.ya?ml$/.test(n)).sort();
assert.deepEqual(names,['firebase-hosting-deploy.yml','firebase-hosting-review.yml','test-work.yml']);
const read=name=>readFileSync(new URL(name,folder),'utf8');
const dev=read('test-work.yml');
const review=read('firebase-hosting-review.yml');
const main=read('firebase-hosting-deploy.yml');
const trigger=text=>{ const lines=text.split('\n'); const start=lines.indexOf('on:'); assert.ok(start>=0); const block=[]; for(let i=start+1;i<lines.length&&(!lines[i]||/^\s/.test(lines[i]));i++)block.push(lines[i]); return block.join('\n').trim(); };
assert.equal(trigger(dev).trim(),'push:\n    branches:\n      - develop\n  workflow_dispatch:');
assert.equal(trigger(review).trim(),'push:\n    branches:\n      - review/current');
assert.equal(trigger(main).trim(),'push:\n    branches:\n      - main');
for(const workflow of [dev,review,main]){
  assert.ok(workflow.includes("node-version: ['22', '24']"));
  assert.ok(workflow.includes('run: bash tests/run-regression.sh'));
}
assert.ok(dev.includes("if: github.ref == 'refs/heads/develop'"));
assert.doesNotMatch(dev,/FIREBASE_SERVICE_ACCOUNT|hosting:channel:deploy|deploy --only hosting|statuses: write/);
assert.match(review,/^  deploy-review:\n[\s\S]*?    needs: test\n    if: github.ref == 'refs\/heads\/review\/current'/m);
assert.ok(review.includes('git merge-base --is-ancestor "$GITHUB_SHA" origin/develop'));
assert.ok(review.includes('test "$(git rev-parse origin/review/current)" = "$GITHUB_SHA"'));
assert.ok(review.includes('hosting:channel:deploy review'));
assert.match(main,/^  deploy:\n    needs: test\n    if: github.ref == 'refs\/heads\/main'/m);
assert.ok(main.includes('test "$(git rev-parse origin/main)" = "$GITHUB_SHA"'));
assert.ok(main.includes('deploy --only hosting --project odako-chousa-system-pwa'));
console.log('Workflow contract: three entry points, shared CI and exact SHA checks PASS');
