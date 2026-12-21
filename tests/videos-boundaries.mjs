import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {unlink} from 'node:fs/promises';
const file=`.video-boundary-${randomUUID()}.mjs`;
try{await build({entryPoints:['src/server/videos.ts'],bundle:true,platform:'node',format:'esm',external:['@clawnify/db'],outfile:file,logLevel:'silent'});const {filterAndRank}=await import(pathToFileURL(`${process.cwd()}/${file}`).href);const now=Date.parse('2026-12-18T00:00:00Z');for(const d of [7,30,90]){const item=x=>({published_at:new Date(now-x*86400000).toISOString(),views:1});assert.equal(filterAndRank([item(d)],`${d}d`,now).length,1);assert.equal(filterAndRank([item(d+0.00001)],`${d}d`,now).length,0)}console.log('Fixed-clock 7/30/90 day boundaries passed')}finally{await unlink(file).catch(()=>{})}
