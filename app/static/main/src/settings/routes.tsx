// Settings, plugged into the shell.
import type { RouteDef } from '../shell/routes';
import { SettingsScreen } from './SettingsScreen';

export const routes: RouteDef[] = [{ path: '/settings', render: () => <SettingsScreen /> }];
