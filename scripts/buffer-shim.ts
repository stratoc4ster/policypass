// The repo's code uses Node's Buffer; in the browser bundle it is the `buffer` package.
import { Buffer } from 'buffer';

(globalThis as { Buffer?: unknown }).Buffer ??= Buffer;
