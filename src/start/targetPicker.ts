import type { PathPickerAdapter } from 'lattice-ui';

export const targetPicker: PathPickerAdapter = {
  async pickPath() {
    const selected = await window.desktop.pickFolder('target');
    return selected ? { status: 'selected', paths: [selected] } : { status: 'cancelled', paths: [] };
  },
};
