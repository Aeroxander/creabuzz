// pq-loop-clock.mjs: loaded with `node --import` into the agent's program by scripts/pq-loop.mjs, and for no other
// purpose. The loop moves anvil's clock forward (evm_increaseTime) to let the pot's allowance build up, a grant end and a
// recovery wait pass; a real computer's clock is not moved like that, and the program refuses a network whose clock is
// more than five minutes from its own (that is one of its own safety checks, and the loop shows it working). So that the
// program can be run against the moved clock, this adds the loop's own offset (in milliseconds, from the environment) to
// `Date.now`, the one clock the program reads. It changes nothing else: no rule, no key, no check of the program.
const offset = Number(process.env.PQ_LOOP_CLOCK_OFFSET_MS ?? "0");
if (!Number.isSafeInteger(offset))
  throw new Error("PQ_LOOP_CLOCK_OFFSET_MS must be a whole number");
const real = Date.now.bind(Date);
Date.now = () => real() + offset;
