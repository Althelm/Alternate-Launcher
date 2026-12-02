// Единый набор SVG-иконок для всех разделов.
import { ic } from './icons.js';
const ICONS = {
  grass: 'box', craft: 'flask', stone: 'clock', store: 'store', chest: 'package',
  globe: 'globe', server: 'server', diamond: 'star', pack: 'package', book: 'book',
  sword: 'swords', creeper: 'gamepad',
};
export function px(name, size = 16) { return ic(ICONS[name] || 'box', size); }
export function hasPx(name) { return Object.prototype.hasOwnProperty.call(ICONS, name); }
