import { BatteryCharging, Globe2, LayoutDashboard, LifeBuoy, RadioTower, Settings2, Waves } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  description: string;
  icon: LucideIcon;
  group: 'Operations' | 'Response' | 'System';
}

export const NAV_ITEMS: NavItem[] = [
  {
    to: '/',
    label: 'Mission Control',
    shortLabel: 'Mission Control',
    description: 'Live operational overview',
    icon: LayoutDashboard,
    group: 'Operations',
  },
  {
    to: '/tracking',
    label: 'Maritime Tracking',
    shortLabel: 'Tracking',
    description: '3D globe and vessel tracking',
    icon: Globe2,
    group: 'Operations',
  },
  {
    to: '/signal',
    label: 'Satellite Signal Monitor',
    shortLabel: 'Signal Monitor',
    description: 'Beacon signals and RF reception',
    icon: RadioTower,
    group: 'Operations',
  },
  {
    to: '/drift',
    label: 'Drift Prediction',
    shortLabel: 'Drift Prediction',
    description: 'Ocean drift and search area forecast',
    icon: Waves,
    group: 'Operations',
  },
  {
    to: '/rescue',
    label: 'Rescue Operations',
    shortLabel: 'Rescue Operations',
    description: 'Missions, assets and coordination',
    icon: LifeBuoy,
    group: 'Response',
  },
  {
    to: '/power',
    label: 'Power Analytics',
    shortLabel: 'Power Analytics',
    description: 'Estimated beacon power budget',
    icon: BatteryCharging,
    group: 'Response',
  },
  {
    to: '/settings',
    label: 'System Settings',
    shortLabel: 'System Settings',
    description: 'Beacon, receiver, simulation and API options',
    icon: Settings2,
    group: 'System',
  },
];

export const NAV_GROUPS: NavItem['group'][] = ['Operations', 'Response', 'System'];

export function findNavItem(pathname: string): NavItem | undefined {
  if (pathname === '/') return NAV_ITEMS[0];
  return NAV_ITEMS.find((item) => item.to !== '/' && pathname.startsWith(item.to));
}
