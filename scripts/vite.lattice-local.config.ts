import { mergeConfig } from 'vite';
import base from '../vite.config';
import { latticeLocalConfig } from './lattice-local-config';

export default mergeConfig(base, latticeLocalConfig());
