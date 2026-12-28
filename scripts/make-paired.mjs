// Temporary: the new engine, which then also waits 300 ms and keeps what it knew before that wait.
import { readFileSync, writeFileSync } from 'node:fs';
const [, , file] = process.argv;
const code = readFileSync(file, 'utf8');
const from = 'await flushCoverage(context);';
if (code.split(from).length !== 2) throw new Error('flushCoverage call not found once');
writeFileSync(file, code.replace(from, `${from}
        writeJson(paths.coverage.replace(/coverage$/, 'early'), ref.testId, recorder.toRecord({ ...ref, status: testInfo.status }));
        await Promise.all(context.pages().map((p) => p.waitForTimeout(300).catch(() => {})));`));
