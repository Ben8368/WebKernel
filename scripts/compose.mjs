import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const source = resolve(process.env.WEBOS_WORKSPACE || resolve(project, '../WebOS'));
const { compose } = await import(pathToFileURL(resolve(source, 'scripts/compose.mjs')).href);
const output = resolve(project, '.product');
await rm(output, { force: true, recursive: true });
await compose(output, 1, !process.argv.includes('--production'), { appDirectory: 1, instances: 1 });
console.log(`已组装 WebOS，Kernel API 1，来源 ${source}`);
