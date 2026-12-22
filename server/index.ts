// Long-running server (local / VM / container): HTTP listener + background scheduler.
import { app } from './app.ts';
import { startScheduler } from './services/scheduler.ts';

const PORT = Number(process.env.PORT || 4000);
if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => console.log(`Earendil CRM API listening on http://localhost:${PORT}`));
  startScheduler();
}

export { app };
