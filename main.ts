// Pump.fun 6H Paper Sprint (Dec 15) entry.
// The grader runs `node /bot/main.ts`; strategy lives in strategy.ts and the
// wire shim is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
