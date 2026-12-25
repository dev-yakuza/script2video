// A stand-in for videogen/run.py: reads the job, "generates" for SECONDS, writes the clip.
// SIGTERM: records it, takes a second to clean up (as run.py unwinds), exits 130.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const marks = process.env.MARKS;
const mark = (m) => appendFileSync(marks, `${m}\n`);
const say = (e) => process.stdout.write(`${JSON.stringify(e)}\n`);
process.on('SIGTERM', () => {
  mark(`term ${job.out}`);
  setTimeout(() => {
    say({ event: 'error', kind: 'stopped', message: 'stopped' });
    process.exit(130);
  }, 1000);
});
process.on('SIGHUP', () => mark('child got SIGHUP')); // must not happen: it is in its own group
say({ event: 'start', out: job.out });
// progress on stderr, as the runner's bars, all the time (after a hangup too)
const bar = setInterval(() => process.stderr.write(`\rstep ${Date.now()}`), 200);
bar.unref();
mark(`start ${job.out}`);
setTimeout(
  () => {
    writeFileSync(job.out, `clip ${job.out}`);
    say({ event: 'done', out: job.out, seconds: 1 });
    mark(`done ${job.out}`);
    process.exit(0);
  },
  Number(process.env.SECONDS_EACH ?? '3') * 1000,
);
