import { lazy } from 'react';
export { inspect, logout, listStudents, fetchCard } from './api';
export { Access, Invite } from './ui/Access';
export { ChangePassword } from './ui/ChangePassword';
export const Profile = lazy(() => import('./ui/Profile').then(({ Profile }) => ({ default: Profile })));
export { StudentPage, Students } from './ui/Students';
export { Accounts, useAccounts } from './ui/Accounts';
