import { ipcRenderer } from 'electron';
import ipcChannels from './ipcChannels';

export interface AppInfo {
  home: string;
  userData: string;
  locale: string;
  dockerEnv: Record<string, string | undefined>;
}

let appInfo: AppInfo;

// Paths and translations are needed during module initialization, before React mounts.
export const getAppInfo = (): AppInfo => {
  if (!appInfo) appInfo = ipcRenderer.sendSync(ipcChannels.appInfo);
  return appInfo;
};
