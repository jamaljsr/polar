import { existsSync } from 'fs';
import { join } from 'path';
import { getAppInfo } from 'shared/appInfo';
import { NodeImplementationWithSimln } from 'shared/types';
import { Network } from 'types';
import { dockerConfigs } from './constants';

/**
 * XDG-compliant path where application data is stored
 */
export const xdgDataPath = join(getAppInfo().home, '.local', 'share', 'polar');

/**
 * root path where application data is stored
 */
export const dataPath = existsSync(xdgDataPath)
  ? xdgDataPath
  : join(getAppInfo().home, '.polar');

/**
 * legacy path where application data was stored in v0.1.0
 */
export const legacyDataPath = join(getAppInfo().userData, 'data');

/**
 * path where networks data is stored
 */
export const networksPath = join(dataPath, 'networks');

/**
 * returns a path to store data for an individual node
 */
export const nodePath = (
  network: Network,
  implementation: NodeImplementationWithSimln,
  name: string,
): string =>
  join(network.path, 'volumes', dockerConfigs[implementation].volumeDirName, name);
