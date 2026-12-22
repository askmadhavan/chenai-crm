// Vercel Function entry (bundled by scripts/build-vercel.mjs into .vercel/output/functions/api.func).
// vercel-env must be the first import: it sets the environment that db.ts and demo.ts read at load time.
import './vercel-env.ts';
import { app } from './app.ts';

export default app;
