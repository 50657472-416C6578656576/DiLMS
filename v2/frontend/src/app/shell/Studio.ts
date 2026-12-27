import { createContext, useContext } from 'react';
import type { Session } from '../../shared/api/queries';

export const Studio = createContext<Pick<Session, 'name' | 'mascot'>>({ name: 'DiLMS', mascot: false });
export function useStudio() {
  return useContext(Studio);
}
