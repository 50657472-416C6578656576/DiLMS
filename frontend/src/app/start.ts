import { prepareSession } from '../shared/api/initialSession';

await prepareSession();
await import('./main');
