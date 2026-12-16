// The first run, plugged into the shell.
import type { RouteDef } from '../shell/routes';
import { StartScreen } from './StartScreen';

export const routes: RouteDef[] = [{ path: '/start', render: () => <StartScreen /> }];
