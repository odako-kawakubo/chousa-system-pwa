/** 引き継ぎ書が再び膨らみ、AIが毎回大量に読む状態へ戻ることを防ぐ。 */
import { statSync } from 'node:fs';

const LIMIT = 20 * 1024;
const { size } = statSync(new URL('../docs/CURRENT_HANDOFF.md', import.meta.url));
if (size > LIMIT) {
  console.error(`docs/CURRENT_HANDOFF.md が ${size} バイトあり、上限の ${LIMIT} バイトを超えています。\n`
    + '終わった作業を消すか docs/history/ へ移し、現在地だけにしてください（DEVELOPMENT_RULES 7.5）。上限は上げないでください。');
  process.exit(1);
}
console.log(`Handoff size: ${size} / ${LIMIT} bytes PASS`);
